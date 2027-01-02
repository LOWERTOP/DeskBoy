// 密码本：独立加密文件 vault.dat（pet.ini 同目录，不进明文 stash/、不进 pet.ini）。
// 主密码经 PBKDF2-HMAC-SHA256（600k 轮）派生密钥，ChaCha20 加密 + HMAC-SHA256 认证
// （encrypt-then-MAC）。忘主密码无法找回——无后门，界面明示。
//
// 自动锁定 0 = 免密进入（stash20）：vault.dat 仍加密存储不降级明文；免密靠独立
// 凭据文件 vault-auto.key 保存派生密钥（不是主密码），进密码区/重启时自动解锁。
// Windows 用 DPAPI（CryptProtectData，绑定当前登录账户 + 应用 entropy）保护；
// 非 Windows 无 DPAPI，降级为随机本机密钥文件 vault-auto.secret（0600）包裹
// （ChaCha20+HMAC）——整目录被拷走即可打开，保护弱于 DPAPI，界面已明示风险。
// 改回 >0 分钟即清除凭据文件，恢复输主密码。
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

pub const ITERS: u32 = 600_000;
const MAX_VAULT_BYTES: u64 = 32 * 1024 * 1024;
static VAULT_TXN: Mutex<()> = Mutex::new(());
pub fn transaction() -> std::sync::MutexGuard<'static, ()> {
    VAULT_TXN.lock().unwrap_or_else(|e| e.into_inner())
}
pub fn read_bounded(path: &Path) -> Result<String, String> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut text = String::new();
    file.take(MAX_VAULT_BYTES + 1).read_to_string(&mut text).map_err(|e| e.to_string())?;
    if text.len() as u64 > MAX_VAULT_BYTES { return Err("密码本文件过大".into()); }
    Ok(text)
}
fn validate_file(f: &VaultFile) -> Result<(), String> {
    // v1 shipped with a fixed KDF. Reject unsupported parameters instead of silently
    // re-saving with a different header and a key derived from the old parameters.
    if f.v != 1 || f.iters != ITERS { return Err("密码本版本或 KDF 参数不支持".into()); }
    if f.salt.len() != 32 || f.nonce.len() != 24 || f.tag.len() != 64
        || f.ct.len() as u64 > MAX_VAULT_BYTES || f.ct.len() % 2 != 0 {
        return Err("密码本参数无效".into());
    }
    Ok(())
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct VaultEntry {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub account: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub ts: i64,
}

#[derive(Serialize, Deserialize)]
struct VaultFile {
    v: u32,
    iters: u32,
    salt: String,  // hex 16B
    nonce: String, // hex 12B
    ct: String,    // hex
    tag: String,   // hex HMAC(salt|nonce|ct)
}

pub struct VaultState {
    pub key: Option<[u8; 32]>,
    pub entries: Vec<VaultEntry>,
    pub last_active_ms: i64,
    pub fails: u32,
    pub lockout_until_ms: i64,
}

pub fn state() -> &'static Mutex<VaultState> {
    static S: OnceLock<Mutex<VaultState>> = OnceLock::new();
    S.get_or_init(|| {
        Mutex::new(VaultState {
            key: None,
            entries: Vec::new(),
            last_active_ms: 0,
            fails: 0,
            lockout_until_ms: 0,
        })
    })
}

pub fn vault_path(cfg_path: &Path) -> PathBuf {
    cfg_path
        .parent()
        .map(|d| d.join("vault.dat"))
        .unwrap_or_else(|| PathBuf::from("vault.dat"))
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn random_bytes(n: usize) -> Vec<u8> {
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
        let mut buf = vec![0u8; n];
        let st = unsafe { BCryptGenRandom(None, &mut buf, BCRYPT_USE_SYSTEM_PREFERRED_RNG) };
        if st.is_ok() {
            return buf;
        }
    }
    #[cfg(not(windows))]
    {
        use std::io::Read;
        let mut buf = vec![0u8; n];
        if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
            if f.read_exact(&mut buf).is_ok() {
                return buf;
            }
        }
    }
    // 兜底（理论上到不了）：时间+pid+地址哈希链
    let mut out = Vec::new();
    let mut seed = format!("{}-{}-{:p}", now_ms(), std::process::id(), &out);
    while out.len() < n {
        let mut h = Sha256::new();
        h.update(seed.as_bytes());
        let d = h.finalize();
        out.extend_from_slice(&d);
        seed = hex::encode(d);
    }
    out.truncate(n);
    out
}

fn hmac_sha256(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        let mut h = Sha256::new();
        h.update(key);
        k[..32].copy_from_slice(&h.finalize());
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let mut h = Sha256::new();
    h.update(&ipad);
    for p in parts {
        h.update(p);
    }
    let inner = h.finalize();
    let mut h2 = Sha256::new();
    h2.update(&opad);
    h2.update(inner);
    h2.finalize().into()
}

pub fn derive_key(password: &str, salt: &[u8], iters: u32) -> [u8; 32] {
    // PBKDF2-HMAC-SHA256，单块 32B
    let mut msg = salt.to_vec();
    msg.extend_from_slice(&1u32.to_be_bytes());
    let mut u = hmac_sha256(password.as_bytes(), &[&msg]);
    let mut out = u;
    for _ in 1..iters.max(1) {
        u = hmac_sha256(password.as_bytes(), &[&u]);
        for i in 0..32 {
            out[i] ^= u[i];
        }
    }
    out
}

fn chacha20_block(key: &[u8; 32], nonce: &[u8; 12], counter: u32) -> [u8; 64] {
    let consts: [u32; 4] = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];
    let mut st = [0u32; 16];
    st[..4].copy_from_slice(&consts);
    for i in 0..8 {
        st[4 + i] = u32::from_le_bytes(key[i * 4..i * 4 + 4].try_into().unwrap());
    }
    st[12] = counter;
    for i in 0..3 {
        st[13 + i] = u32::from_le_bytes(nonce[i * 4..i * 4 + 4].try_into().unwrap());
    }
    let orig = st;
    fn qr(st: &mut [u32; 16], a: usize, b: usize, c: usize, d: usize) {
        st[a] = st[a].wrapping_add(st[b]);
        st[d] = (st[d] ^ st[a]).rotate_left(16);
        st[c] = st[c].wrapping_add(st[d]);
        st[b] = (st[b] ^ st[c]).rotate_left(12);
        st[a] = st[a].wrapping_add(st[b]);
        st[d] = (st[d] ^ st[a]).rotate_left(8);
        st[c] = st[c].wrapping_add(st[d]);
        st[b] = (st[b] ^ st[c]).rotate_left(7);
    }
    for _ in 0..10 {
        qr(&mut st, 0, 4, 8, 12);
        qr(&mut st, 1, 5, 9, 13);
        qr(&mut st, 2, 6, 10, 14);
        qr(&mut st, 3, 7, 11, 15);
        qr(&mut st, 0, 5, 10, 15);
        qr(&mut st, 1, 6, 11, 12);
        qr(&mut st, 2, 7, 8, 13);
        qr(&mut st, 3, 4, 9, 14);
    }
    let mut out = [0u8; 64];
    for i in 0..16 {
        out[i * 4..i * 4 + 4].copy_from_slice(&st[i].wrapping_add(orig[i]).to_le_bytes());
    }
    out
}

fn chacha20_xor(key: &[u8; 32], nonce: &[u8; 12], data: &mut [u8]) {
    for (i, chunk) in data.chunks_mut(64).enumerate() {
        let ks = chacha20_block(key, nonce, i as u32);
        for (j, b) in chunk.iter_mut().enumerate() {
            *b ^= ks[j];
        }
    }
}

pub fn encrypt_entries(
    key: &[u8; 32],
    salt: &[u8],
    entries: &[VaultEntry],
) -> Result<String, String> {
    let plain = serde_json::to_vec(entries).map_err(|e| e.to_string())?;
    let nonce_v = random_bytes(12);
    let nonce: [u8; 12] = nonce_v.clone().try_into().unwrap();
    let mut ct = plain;
    chacha20_xor(key, &nonce, &mut ct);
    let tag = hmac_sha256(key, &[salt, &nonce, &ct]);
    let f = VaultFile {
        v: 1,
        iters: ITERS,
        salt: hex::encode(salt),
        nonce: hex::encode(nonce),
        ct: hex::encode(&ct),
        tag: hex::encode(tag),
    };
    serde_json::to_string(&f).map_err(|e| e.to_string())
}

/// 用派生密钥直接解密（免密自动解锁走这条；tag 不符即拒绝，不回明文）
pub fn decrypt_with_key(key: &[u8; 32], text: &str) -> Result<(Vec<u8>, Vec<VaultEntry>), String> {
    let f: VaultFile = serde_json::from_str(text).map_err(|_| "密码本文件损坏或不是备份文件".to_string())?;
    validate_file(&f)?;
    let salt = hex::decode(&f.salt).map_err(|_| "文件损坏".to_string())?;
    let nonce_v = hex::decode(&f.nonce).map_err(|_| "文件损坏".to_string())?;
    let nonce: [u8; 12] = nonce_v.try_into().map_err(|_| "文件损坏".to_string())?;
    let mut ct = hex::decode(&f.ct).map_err(|_| "文件损坏".to_string())?;
    let tag = hex::decode(&f.tag).map_err(|_| "文件损坏".to_string())?;
    let expect = hmac_sha256(key, &[&salt, &nonce, &ct]);
    if expect.as_slice() != tag.as_slice() {
        return Err("主密码不对".into());
    }
    chacha20_xor(key, &nonce, &mut ct);
    let entries: Vec<VaultEntry> =
        serde_json::from_slice(&ct).map_err(|_| "密码本内容损坏".to_string())?;
    Ok((salt, entries))
}

pub fn decrypt_file(password: &str, text: &str) -> Result<([u8; 32], Vec<u8>, Vec<VaultEntry>), String> {
    let f: VaultFile = serde_json::from_str(text).map_err(|_| "密码本文件损坏或不是备份文件".to_string())?;
    validate_file(&f)?;
    let salt = hex::decode(&f.salt).map_err(|_| "文件损坏".to_string())?;
    let key = derive_key(password, &salt, f.iters);
    let (salt, entries) = decrypt_with_key(&key, text)?;
    Ok((key, salt, entries))
}

pub fn save(cfg_path: &Path, key: &[u8; 32], salt: &[u8], entries: &[VaultEntry]) -> Result<(), String> {
    let text = encrypt_entries(key, salt, entries)?;
    write_private(&vault_path(cfg_path), text.as_bytes())
}

/// 当前盐：从文件读（改密/保存时用）；无文件返回 None
pub fn file_salt(cfg_path: &Path) -> Option<Vec<u8>> {
    let text = read_bounded(&vault_path(cfg_path)).ok()?;
    let f: VaultFile = serde_json::from_str(&text).ok()?;
    hex::decode(&f.salt).ok()
}

// ---------- 免密凭据（自动锁定 0）：派生密钥的本机保护存储 ----------

#[derive(Serialize, Deserialize)]
struct AutoKeyFile {
    v: u32,
    kind: String, // "dpapi"（Windows）/ "local-wrap"（非 Windows 降级）
    salt: String, // hex，绑定当前 vault.dat 的盐；改密/导入后盐变即判失效
    blob: String, // hex，保护后的派生密钥，永不裸放明文密钥
}

pub fn auto_key_path(cfg_path: &Path) -> PathBuf {
    cfg_path
        .parent()
        .map(|d| d.join("vault-auto.key"))
        .unwrap_or_else(|| PathBuf::from("vault-auto.key"))
}

#[cfg(not(windows))]
fn auto_secret_path(cfg_path: &Path) -> PathBuf {
    cfg_path
        .parent()
        .map(|d| d.join("vault-auto.secret"))
        .unwrap_or_else(|| PathBuf::from("vault-auto.secret"))
}

pub fn auto_key_exists(cfg_path: &Path) -> bool {
    auto_key_path(cfg_path).exists()
}

pub fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(0);
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
    let tmp = path.with_extension(format!("tmp.{}.{}", std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)));
    let result = (|| -> Result<(), String> {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)] {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&tmp).map_err(|e| e.to_string())?;
        file.write_all(bytes).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        std::fs::rename(&tmp, path).map_err(|e| e.to_string())
    })();
    if result.is_err() { let _ = std::fs::remove_file(&tmp); }
    result
}

/// Windows：DPAPI 绑定当前登录账户加密（UI_FORBIDDEN 不弹窗，带应用 entropy，
/// 其它程序即使同账户也须知道 entropy 才能解；拷到别的机器/账户解不开）。
#[cfg(windows)]
fn protect_key(_cfg_path: &Path, key: &[u8; 32]) -> Result<(&'static str, Vec<u8>), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::LocalFree;
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    let entropy: &[u8] = b"dazhuang-vault-auto-v1";
    let desc: Vec<u16> = "dazhuang-vault-auto".encode_utf16().chain(std::iter::once(0)).collect();
    let input = CRYPT_INTEGER_BLOB { cbData: key.len() as u32, pbData: key.as_ptr() as *mut u8 };
    let ent = CRYPT_INTEGER_BLOB { cbData: entropy.len() as u32, pbData: entropy.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &input,
            PCWSTR(desc.as_ptr()),
            Some(&ent),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
        .map_err(|e| format!("免密凭据保存失败（DPAPI）：{e}"))?;
        let blob = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(windows::Win32::Foundation::HLOCAL(out.pbData as *mut core::ffi::c_void));
        Ok(("dpapi", blob))
    }
}

#[cfg(windows)]
fn unprotect_key(kind: &str, _cfg_path: &Path, blob: &[u8]) -> Result<[u8; 32], String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    if kind != "dpapi" {
        return Err("免密凭据类型不支持".into());
    }
    let entropy: &[u8] = b"dazhuang-vault-auto-v1";
    let input = CRYPT_INTEGER_BLOB { cbData: blob.len() as u32, pbData: blob.as_ptr() as *mut u8 };
    let ent = CRYPT_INTEGER_BLOB { cbData: entropy.len() as u32, pbData: entropy.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &input,
            None,
            Some(&ent),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
        .map_err(|e| format!("免密凭据解不开（DPAPI）：{e}"))?;
        let plain = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(HLOCAL(out.pbData as *mut core::ffi::c_void));
        plain.try_into().map_err(|_| "免密凭据损坏".to_string())
    }
}

/// 非 Windows 降级：随机本机密钥（独立文件 0600）派生包裹密钥，
/// ChaCha20 加密 + HMAC 认证。只拷 vault.dat+凭据解不开；整目录拷走可打开，
/// 强度弱于 DPAPI——这是没有系统密钥环接入时的最小方案，界面已明示风险。
#[cfg(not(windows))]
fn wrap_key_bytes(secret: &[u8], key: &[u8; 32]) -> Vec<u8> {
    let mut h = Sha256::new();
    h.update(secret);
    h.update(b"dazhuang-vault-auto-v1");
    let wrap: [u8; 32] = h.finalize().into();
    let nonce_v = random_bytes(12);
    let nonce: [u8; 12] = nonce_v.clone().try_into().unwrap();
    let mut ct = *key;
    chacha20_xor(&wrap, &nonce, &mut ct);
    let tag = hmac_sha256(&wrap, &[&nonce, &ct]);
    let mut blob = nonce_v;
    blob.extend_from_slice(&tag);
    blob.extend_from_slice(&ct);
    blob
}

#[cfg(not(windows))]
fn unwrap_key_bytes(secret: &[u8], blob: &[u8]) -> Result<[u8; 32], String> {
    if blob.len() != 12 + 32 + 32 {
        return Err("免密凭据损坏".into());
    }
    let mut h = Sha256::new();
    h.update(secret);
    h.update(b"dazhuang-vault-auto-v1");
    let wrap: [u8; 32] = h.finalize().into();
    let nonce: [u8; 12] = blob[..12].try_into().unwrap();
    let (tag, ct) = blob[12..].split_at(32);
    if hmac_sha256(&wrap, &[&nonce, ct]).as_slice() != tag {
        return Err("免密凭据损坏".into());
    }
    let mut key: [u8; 32] = ct.try_into().unwrap();
    chacha20_xor(&wrap, &nonce, &mut key);
    Ok(key)
}

#[cfg(not(windows))]
fn protect_key(cfg_path: &Path, key: &[u8; 32]) -> Result<(&'static str, Vec<u8>), String> {
    let secret_path = auto_secret_path(cfg_path);
    let secret = match std::fs::read(&secret_path) {
        Ok(s) if s.len() == 32 => s,
        _ => {
            let s = random_bytes(32);
            write_private(&secret_path, &s)?;
            s
        }
    };
    Ok(("local-wrap", wrap_key_bytes(&secret, key)))
}

#[cfg(not(windows))]
fn unprotect_key(kind: &str, cfg_path: &Path, blob: &[u8]) -> Result<[u8; 32], String> {
    if kind != "local-wrap" {
        return Err("免密凭据类型不支持".into());
    }
    let secret = std::fs::read(auto_secret_path(cfg_path))
        .map_err(|_| "免密凭据不完整".to_string())?;
    unwrap_key_bytes(&secret, blob)
}

/// 保存免密凭据（调用方必须已验证主密码或处于已解锁状态）
pub fn save_auto_key(cfg_path: &Path, key: &[u8; 32], salt: &[u8]) -> Result<(), String> {
    let (kind, blob) = protect_key(cfg_path, key)?;
    let f = AutoKeyFile {
        v: 1,
        kind: kind.to_string(),
        salt: hex::encode(salt),
        blob: hex::encode(&blob),
    };
    let text = serde_json::to_string(&f).map_err(|e| e.to_string())?;
    write_private(&auto_key_path(cfg_path), text.as_bytes())
}

/// 读取免密凭据；无文件/损坏/解不开返回 None（调用方回落输主密码，不报错打扰）
pub fn load_auto_key(cfg_path: &Path) -> Option<([u8; 32], Vec<u8>)> {
    let text = std::fs::read_to_string(auto_key_path(cfg_path)).ok()?;
    let f: AutoKeyFile = serde_json::from_str(&text).ok()?;
    if f.v != 1 {
        return None;
    }
    let salt = hex::decode(&f.salt).ok()?;
    let blob = hex::decode(&f.blob).ok()?;
    let key = unprotect_key(&f.kind, cfg_path, &blob).ok()?;
    Some((key, salt))
}

/// 清除免密凭据（改回 >0 分钟、凭据失效时）；连降级密钥文件一并删
pub fn clear_auto_key(cfg_path: &Path) {
    let _ = std::fs::remove_file(auto_key_path(cfg_path));
    #[cfg(not(windows))]
    let _ = std::fs::remove_file(auto_secret_path(cfg_path));
}

#[cfg(test)]
mod tests {
    use super::*;
    fn entry() -> Vec<VaultEntry> {
        vec![VaultEntry { id: "v1".into(), name: "邮箱".into(), account: "a@b.c".into(), password: "s3cret!密码".into(), note: "n".into(), ts: 1 }]
    }
    #[test]
    fn reject_unbounded_or_incompatible_kdf() {
        let text = serde_json::json!({"v":1,"iters":4294967295u64,
            "salt":"00".repeat(16),"nonce":"00".repeat(12),
            "ct":"00","tag":"00".repeat(32)}).to_string();
        assert!(decrypt_file("dummy", &text).err().unwrap().contains("KDF"));
        let mut parsed: serde_json::Value = serde_json::from_str(&text).unwrap();
        parsed["iters"] = serde_json::json!(ITERS);
        parsed["salt"] = serde_json::json!("00");
        assert!(decrypt_file("dummy", &parsed.to_string()).err().unwrap().contains("参数"));
    }
    #[test]
    fn roundtrip_and_wrong_password() {
        let salt = random_bytes(16);
        let key = derive_key("master-pw", &salt, 1000);
        // encrypt_entries 用正式 ITERS 写文件头，解密按文件头轮数派生——
        // 这里直接验底层往返：同 key 解密、错 key tag 不符
        let text = encrypt_entries(&key, &salt, &entry()).unwrap();
        assert!(!text.contains("s3cret"), "密文不得含明文密码");
        // 文件头 iters=600k，须用同轮数派生的 key 才能解：重派生验证
        let key2 = derive_key("master-pw", &salt, ITERS);
        let text2 = encrypt_entries(&key2, &salt, &entry()).unwrap();
        let (_k, _s, got) = decrypt_file("master-pw", &text2).unwrap();
        assert_eq!(got[0].password, "s3cret!密码");
        assert!(decrypt_file("wrong-pw", &text2).is_err(), "错主密码必须拒绝");
    }
    #[test]
    fn auto_key_roundtrip_and_stale_salt() {
        // 免密凭据往返：存派生密钥→读回一致；文件里不得裸放明文密钥 hex
        let dir = std::env::temp_dir().join(format!("dazhuang-vault-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let cfg = dir.join("pet.ini");
        let salt = random_bytes(16);
        let key = derive_key("master-pw", &salt, ITERS);
        save_auto_key(&cfg, &key, &salt).unwrap();
        let raw = std::fs::read_to_string(auto_key_path(&cfg)).unwrap();
        assert!(!raw.contains(&hex::encode(key)), "凭据文件不得裸放派生密钥");
        let (got_key, got_salt) = load_auto_key(&cfg).expect("凭据应可读回");
        assert_eq!(got_key, key);
        assert_eq!(got_salt, salt);
        // 凭据密钥可直接解 vault；错密钥 tag 拒绝（改密后旧凭据失效的底层保证）
        let text = encrypt_entries(&key, &salt, &entry()).unwrap();
        assert!(decrypt_with_key(&got_key, &text).is_ok());
        assert!(decrypt_with_key(&[7u8; 32], &text).is_err(), "错密钥必须拒绝");
        clear_auto_key(&cfg);
        assert!(load_auto_key(&cfg).is_none(), "清除后不得再免密");
        assert!(!auto_key_exists(&cfg));
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[cfg(not(windows))]
    #[test]
    fn local_wrap_wrong_secret_fails() {
        let key = [9u8; 32];
        let blob = wrap_key_bytes(&[1u8; 32], &key);
        assert_eq!(unwrap_key_bytes(&[1u8; 32], &blob).unwrap(), key);
        assert!(unwrap_key_bytes(&[2u8; 32], &blob).is_err(), "本机密钥不对必须拒绝");
    }
    #[test]
    fn chacha20_rfc8439_vector() {
        // RFC 8439 A.1 向量 1：全零 key/nonce/counter 首块
        let ks = chacha20_block(&[0u8; 32], &[0u8; 12], 0);
        assert_eq!(hex::encode(&ks[..16]), "76b8e0ada0f13d90405d6ae55386bd28");
    }
    #[test]
    fn change_password_old_fails() {
        let salt = random_bytes(16);
        let key = derive_key("old-pw-123", &salt, ITERS);
        let text = encrypt_entries(&key, &salt, &entry()).unwrap();
        let (_k, _s, entries) = decrypt_file("old-pw-123", &text).unwrap();
        let salt2 = random_bytes(16);
        let key2 = derive_key("new-pw-456", &salt2, ITERS);
        let text2 = encrypt_entries(&key2, &salt2, &entries).unwrap();
        assert!(decrypt_file("old-pw-123", &text2).is_err(), "改密后旧密码失效");
        assert!(decrypt_file("new-pw-456", &text2).is_ok());
    }
}

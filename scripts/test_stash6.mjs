// stash6 密码本静态断言（加密往返/错密码/改密旧失效由 vault.rs 单元测试实跑验证）
import fs from 'node:fs';
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const vault = fs.readFileSync('src-tauri/src/vault.rs', 'utf8');
const stash = fs.readFileSync('src-tauri/src/stash.rs', 'utf8');
const panel = fs.readFileSync('src/js/panel/page_stash.js', 'utf8');
const drawer = fs.readFileSync('src/js/stash.js', 'utf8');
const cfg = fs.readFileSync('src/js/config.js', 'utf8');
import { harness } from './test_harness.mjs';
const { ok, count } = harness();

ok(vault.includes('vault.dat') && !vault.includes('stash_dir'), '独立加密文件不进 stash/');
ok(vault.includes('600_000') && vault.includes('derive_key') && vault.includes('chacha20'), 'PBKDF2 600k + ChaCha20');
ok(lib.includes('fn vault_check_lock') && lib.includes('vault_lock_mins'), '超时自动锁');
ok(lib.includes('st.fails >= 5') && lib.includes('lockout_until_ms'), '错密码限次锁定');
ok(lib.includes('suppress_text(&text)'), '复制登记抑制防回流');
ok(stash.includes('is_suppressed(&text)') && stash.includes('source == "clipboard"'), '暂存入箱查抑制');
ok(lib.includes('vault_clip_secs') && lib.includes('cb.get_text()'), '到时清剪贴板且不误清新复制');
ok(lib.includes('pw_len') && !lib.includes('"password": e.password'), '列表只回掩码长度不回明文');
ok(lib.includes('vault_export') && lib.includes('vault_import') && lib.includes('dat.bak'), '导入导出加密备份+旧文件留 bak');
ok(panel.includes('忘记主密码无法找回') && drawer.includes('忘主密码无法找回'), '界面明示无法找回');
ok(panel.includes('密码本（独立加密区）') && drawer.includes("'vault', '密码'"), '暂存页加密区+抽屉密码页签');
ok(cfg.includes('vault_lock_mins: 5') && cfg.includes('vault_clip_secs: 20'), '配置键默认值');
console.log(`test_stash6 ok (${count()} assertions)`);

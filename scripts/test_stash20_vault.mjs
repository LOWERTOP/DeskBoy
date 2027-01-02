// stash20 密码本自动锁 0 = 免密进入（kaiwen 纠正 stash19「0=不自动锁」语义）：
// 进密码区/重启都不输主密码，靠本机凭据自动解锁；vault.dat 仍加密不降级明文。
// Windows 凭据用 DPAPI 绑定当前登录账户；非 Windows 降级本机密钥包裹。
// 加密往返/凭据往返由 vault.rs 单元测试实跑，这里做流程/守卫/文案静态断言。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const lib = rd('src-tauri/src/lib.rs'); const vault = rd('src-tauri/src/vault.rs');
const page = rd('src/js/panel/page_stash.js'); const drawer = rd('src/js/stash.js');
const bridge = rd('src/js/bridge.js'); const cfg = rd('src/js/config.js');
const seg = (src, from, to) => src.slice(src.indexOf(from), to ? src.indexOf(to, src.indexOf(from)) : undefined);

// 1 0 语义文案全链一致：免密进入，不再有「0=不自动锁」
for (const [name, src] of [['page', page], ['drawer', drawer], ['cfg', cfg], ['lib', lib], ['vault', vault]]) {
  ok(!src.includes('0 = 不自动锁') && !src.includes('0=不自动锁'), `${name} 无旧语义文案`);
}
ok(page.includes('填 0 = 免密进入'), 'UI 文案 0=免密进入');
ok(page.includes('进密码区和重启程序后都不用输主密码'), 'UI 明示重启也免密');
ok(page.includes('填大于 0 = 解锁后无操作这么多分钟自动锁'), 'UI 文案 >0 分钟自动锁');
ok(page.includes('别人拿到这台电脑的登录账户仍可能打开密码本'), 'UI 明示免密风险');
ok(page.includes('DPAPI 绑定当前登录账户'), 'UI 说明凭据保护方式');
ok(cfg.includes('0=免密进入'), 'config 注释 0=免密进入');
// 玩法说明同步（含手动锁口径与忘密无法找回）
const help = seg(page, '玩法说明');
ok(help.includes('填 0 是免密进入') && help.includes('锁定状态下开启要先输一次主密码验证'), '玩法说明免密+锁定态验证');
ok(help.includes('点「锁定」只是暂时关上、下次进仍自动打开'), '玩法说明手动锁口径');
ok(help.includes('改回大于 0 才恢复输主密码'), '玩法说明恢复输密码路径');

// 2 凭据存储：独立文件、DPAPI 优先、非 Windows 降级、永不裸放密钥/主密码
ok(vault.includes('vault-auto.key') && vault.includes('auto_key_path'), '凭据独立文件 vault-auto.key');
ok(vault.includes('CryptProtectData') && vault.includes('CryptUnprotectData'), 'Windows DPAPI 保护/解开');
ok(vault.includes('CRYPTPROTECT_UI_FORBIDDEN') && vault.includes('dazhuang-vault-auto-v1'), 'DPAPI 不弹窗+应用 entropy');
ok(vault.includes('local-wrap') && vault.includes('vault-auto.secret') && vault.includes('0o600'), '非 Windows 降级包裹+0600');
ok(vault.includes('save_auto_key') && vault.includes('load_auto_key') && vault.includes('clear_auto_key'), '凭据存/读/清齐全');
ok(!vault.includes('password:') || vault.includes('pub password'), '凭据不存主密码字段');
const autoFile = seg(vault, 'struct AutoKeyFile', '}');
ok(autoFile.includes('kind') && autoFile.includes('salt') && autoFile.includes('blob') && !autoFile.includes('password'),
  '凭据文件只有 kind/salt/blob，无主密码');
ok(vault.includes('decrypt_with_key') && vault.includes('expect.as_slice() != tag.as_slice()'),
  '免密解密仍验 HMAC tag，错密钥拒绝');
ok(vault.includes('auto_key_roundtrip_and_stale_salt'), 'vault.rs 凭据往返单元测试存在');

// 3 状态机序列：设 0 存凭据 / 锁定态先验证 / 改回 >0 清除
const setFn = seg(lib, 'async fn vault_set_lock_mins', '#[tauri::command]\nfn vault_lock');
ok(setFn.includes('vault::clear_auto_key(&cfg)'), '改回 >0 清除免密凭据');
ok(setFn.indexOf('vault::clear_auto_key(&cfg)') < setFn.indexOf('write_mins(&cfg)?;\n            vault_touch'),
  '改回 >0 先清凭据再写配置');
ok(setFn.includes('开启免密进入需先输一次主密码验证'), '锁定态设 0 必须输主密码，不能绕过');
ok(setFn.includes('vault_verify_password(&cfg, &pw)?'), '锁定态设 0 走限次验证');
ok(setFn.includes('if vault_check_lock(&cfg)'), '已解锁设 0 直接存凭据');
ok(setFn.indexOf('write_mins(&cfg)?;') < setFn.indexOf('vault::save_auto_key(&cfg, &key, &salt)?'),
  '设 0 先写配置再存凭据，防并发清残留误删');
ok(setFn.includes('创建密码本后') || setFn.includes('!vault::vault_path(&cfg).exists()'),
  '还没密码本设 0 只写配置，创建后生效');
ok(lib.includes('vault_set_lock_mins,'), '新命令已注册');
ok(bridge.includes("tryInvokeErr('vault_set_lock_mins'"), 'bridge 已接新命令');

// 4 自动解锁路径：0 时 check_lock 凭凭据解锁（含重启首进），失效凭据清除回落
const checkFn = seg(lib, 'fn vault_check_lock', 'fn vault_touch');
ok(checkFn.includes('mins == 0.0 && vault_try_auto_unlock(cfg)'), '0 时未解锁自动解锁');
ok(checkFn.includes('mins > 0.0 && vault::auto_key_exists(cfg)'), '>0 残留凭据清除防绕过');
ok(checkFn.includes('mins > 0.0 && vault::now_ms() - st.last_active_ms'), '>0 超时自动锁保留');
const autoFn = seg(lib, 'fn vault_try_auto_unlock', '/// 检查自动锁');
ok(autoFn.includes('if vault_lock_mins(cfg) != 0.0 { return false; }'), '自动解锁仅 0 时');
ok(autoFn.includes('vault::file_salt(cfg)') && autoFn.includes('vault::clear_auto_key(cfg)'),
  '盐不符（改密/导入）清失效凭据回落输密码');
ok(autoFn.includes('decrypt_with_key(&key, &text)'), '自动解锁用派生密钥解 vault.dat');
// 手动锁口径：只清内存，0 时下次 check_lock 仍自动开
const lockFn = seg(lib, 'fn vault_lock()', '#[tauri::command]\nfn vault_list');
ok(lockFn.includes('st.key = None') && !lockFn.includes('clear_auto_key'),
  '手动锁不清凭据（0 时下次仍免密，文案已明示）');
ok(page.includes('点「锁定」只是暂时关上，下次进仍自动打开'), 'UI 手动锁文案与行为一致');

// 5 已证明主密码的路径同步凭据：创建/解锁/改密/导入（旧版已设 0 自愈）
for (const fn of ['async fn vault_setup', 'async fn vault_unlock', 'async fn vault_change_password', 'async fn vault_import']) {
  const i = lib.indexOf(fn);
  ok(i > 0 && lib.slice(i, i + 1600).includes('vault_sync_auto_key'), `${fn} 同步免密凭据`);
}
const syncFn = seg(lib, 'fn vault_sync_auto_key', '#[tauri::command]\nfn vault_status');
ok(syncFn.includes('vault_lock_mins(cfg) == 0.0') && syncFn.includes('save_auto_key'),
  '仅 0 时同步凭据，>0 不留凭据');

// 6 安全不回归：限次、列表不回明文、复制不回流、全路径守卫
ok(lib.includes('st.fails >= 5') && lib.includes('lockout_until_ms'), '错密码限次保留');
ok(seg(lib, 'fn vault_verify_password', '#[tauri::command]\nasync fn vault_unlock').includes('st.fails += 1'),
  '设 0 验证失败同样计错限次');
ok(lib.includes('pw_len') && !lib.includes('"password": e.password'), '列表只回掩码长度不回明文');
ok(lib.includes('suppress_text(&text)'), '复制登记抑制防回流保留');
for (const fn of ['fn vault_list', 'fn vault_save_entry', 'fn vault_delete', 'async fn vault_copy']) {
  const i = lib.indexOf(fn);
  ok(i > 0 && lib.slice(i, i + 400).includes('vault_check_lock'), `${fn} 锁定守卫保留`);
}
ok(lib.includes('"passwordless"') && lib.includes('"lock_mins"'), 'status 回免密状态供 UI 文案');
ok(page.includes('st.passwordless') && page.includes('本机还没有免密凭据'),
  'UI 区分免密已开启/待首次验证');

// 7 UI 设 0 交互序列：已解锁直开、锁定弹窗验证、取消/失败回滚、改回提示
ok(page.includes("bridge.vaultSetLockMins(0, v.pw)"), '锁定态设 0 弹窗带主密码');
ok(page.includes('验证并开启免密'), '锁定态开启免密弹窗文案');
ok(page.includes('const revert = () => { lockMinsEl.value = prev; };'), '失败/取消回滚输入框');
ok(page.includes('已关闭免密进入，恢复输主密码'), '改回 >0 提示恢复输密码');
ok(page.includes('免密进入已开启：进密码区和重启都不用输主密码'), '设 0 成功提示');

console.log(`test_stash20_vault: ${count()} assertions passed`);

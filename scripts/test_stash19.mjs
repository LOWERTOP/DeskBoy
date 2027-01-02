// stash19：自动锁 0（当时语义 0=不自动锁，stash20 已改为 0=免密进入）
// 时右键开抽屉点密码误报锁定，
// 切图片再切回才看到条目。根因：抽屉 vaultItems=null 同时表示
// 未加载与已锁定，打开/切页期间的 render 把未校验状态渲染成
// 锁定提示；且刚建窗 vault_status invoke 未就绪被 bridge 吞成
// exists:false。修复：unknown 加载态 + 进入先清缓存校验 +
// exists:false 重试一次；锁定态缓存明文永不渲染。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const stash = rd('src/js/stash.js'); const lib = rd('src-tauri/src/lib.rs');
const page = rd('src/js/panel/page_stash.js');

// 1 自动锁 0 语义（stash20 纠正为免密进入，详见 test_stash20_vault）
ok(page.includes('填 0 = 免密进入'), 'UI 文案 0=免密进入');
ok(lib.includes('mins > 0.0 && vault::now_ms()'), 'Rust 仅 mins>0 才超时锁定');
ok(lib.includes('mins == 0.0 && vault_try_auto_unlock(cfg)'), 'Rust 0 时凭本机凭据自动解锁');

// 2 unknown 加载态，不把未校验渲染成锁定
ok(stash.includes("let vaultState = 'unknown'"), 'vaultState 三态');
ok(stash.includes("if (vaultState === 'unknown') return '<div class=\"empty\">加载中…</div>';"),
  'unknown 显示加载中而非输入密码');
ok(stash.includes("if (vaultState === 'locked' || vaultItems === null)"),
  '只有确认 locked 才显示解锁提示');

// 3 进入密码区先清缓存再校验：锁定/到期后切页回来不泄旧明文
const iRv = stash.indexOf('async function refreshVault()');
const iClear = stash.indexOf("vaultState = 'unknown'; vaultItems = null;", iRv);
const iStatus = stash.indexOf('bridge.vaultStatus()', iRv);
ok(iRv > 0 && iClear > iRv && iClear < iStatus, 'refreshVault 先清缓存置 unknown 再查状态');
ok(stash.includes("vaultState = 'locked'; vaultItems = null;"), '确认锁定清条目');
ok(stash.includes("vaultState = 'unlocked';"), '确认解锁才置 unlocked');

// 4 打开抽屉停在密码页时也校验；关闭清状态
ok(stash.includes("if (tab === 'vault') refreshVault(); });"), 'stash-open 密码页刷新校验');
ok(stash.includes("vaultState = 'unknown';\n    picked"), '关抽屉状态回 unknown');

// 5 刚建窗 invoke 未就绪重试
ok(stash.includes('await new Promise(r => setTimeout(r, 300));'), 'exists:false 重试一次');

// 6 Rust 全路径锁定守卫不回归：list/copy/save/delete 均查锁
for (const fn of ['fn vault_list', 'fn vault_save_entry', 'fn vault_delete', 'async fn vault_copy']) {
  const i = lib.indexOf(fn);
  ok(i > 0 && lib.slice(i, i + 400).includes('vault_check_lock'), `${fn} 锁定守卫`);
}
ok(lib.includes('st.fails >= 5'), '错密码限次保留');

console.log(`test_stash19: ${count()} assertions passed`);

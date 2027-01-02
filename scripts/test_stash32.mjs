// stash32：三路清理合并守卫——配置键登记、全屏状态/zorder 死表/
// bridge 死符号删除、存储位置 applyDir 触发保存。行为未变，只守单源形态。
import fs from 'node:fs';
import path from 'node:path';
import { PANEL_PET_FIELDS, unregisteredPetFields, snapshotPanelState, diffPanelPatch } from '../src/js/shared/save_merge.js';
import { UNREGISTERED_PET_FIELDS, DEFAULTS } from '../src/js/config.js';
import { harness, root } from './test_harness.mjs';
const { ok, read, count } = harness();

// 1 三配置键登记进 PANEL_PET_FIELDS（曾漏：面板改了不进 patch 不落盘）
for (const k of ['stash_direct_paste', 'findme_gap_ms', 'stash_dir']) {
  ok(PANEL_PET_FIELDS.includes(k), `${k} 在 PANEL_PET_FIELDS`);
}
ok(UNREGISTERED_PET_FIELDS.length === 0,
  `UNREGISTERED_PET_FIELDS 为空（实际 ${UNREGISTERED_PET_FIELDS.join(',')}）`);
ok(unregisteredPetFields(Object.keys(DEFAULTS.pet)).length === 0,
  'DEFAULTS.pet 全键已登记（PANEL_PET_FIELDS 或豁免表）');
// 行为：三键改动真进保存 patch
{
  const cfg = structuredClone(DEFAULTS);
  const base = snapshotPanelState(cfg, {});
  cfg.pet.stash_direct_paste = 0;
  cfg.pet.findme_gap_ms = 650;
  cfg.pet.stash_dir = 'D:\\stash';
  const patch = diffPanelPatch(base, cfg, {});
  ok(patch.pet.stash_direct_paste === 0 && patch.pet.findme_gap_ms === 650
    && patch.pet.stash_dir === 'D:\\stash', '三键改动进保存 patch');
}

// 2 zorder 死表符号不存在（stash31 单决策后整表删除）
const zlo = read('src-tauri/src/zorder_logic.rs');
const win = read('src-tauri/src/win.rs');
const lib = read('src-tauri/src/lib.rs');
for (const sym of ['fn z_decision', 'fn classify_above', 'fn summarize_above',
  'AboveKind', 'fullscreen_transient_hold', 'is_yield_below_candidate',
  'preview_above', 'RaiseBelowPreview']) {
  ok(!zlo.includes(sym) && !win.includes(sym), `zorder 死表符号 ${sym} 不存在`);
}

// 3 全屏状态符号不存在（同步判定单源，不再存标志/句柄）
for (const sym of ['FULLSCREEN_ACTIVE', 'FULLSCREEN_HWND', 'set_fullscreen']) {
  ok(!win.includes(sym) && !lib.includes(sym), `全屏状态符号 ${sym} 不存在`);
}

// 4 bridge isTouchRegionActive 已删（src 与安卓镜像都不残留）
{
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name))
      : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []);
  for (const dir of ['src/js', 'android/app/src/main/assets/pet/js']) {
    for (const f of walk(dir)) {
      ok(!read(f).includes('isTouchRegionActive'), `${f} 无 isTouchRegionActive`);
    }
  }
}

// 5 applyDir 触发 save（stash_dir 落 pet.ini，重启不回默认）
{
  const page = read('src/js/panel/page_stash.js');
  const applyDir = page.slice(page.indexOf('const applyDir'), page.indexOf('const dirApply'));
  ok(applyDir.includes('await bridge.stashSetDir(path)'), 'applyDir 先切换存储位置');
  ok(applyDir.indexOf('PS.cfg.pet.stash_dir') < applyDir.indexOf('save();'),
    'applyDir 写 stash_dir 后触发 save');
}

console.log(`test_stash32 ok (${count()} assertions)`);

// stash9：Ctrl/Shift 多选 + 拖出文件列表 + gif 拖入
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { applyStashSelect, selectAllStash, stashDragPayload, drawerBlurShouldClose } from '../src/js/shared/stash_logic.js';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const ids = ['a', 'b', 'c', 'd', 'e'];

// 1 多选状态机
let st = { selected: [], anchor: null };
st = applyStashSelect(st, ids, 1, { ctrl: true });
ok(st.selected.join() === 'b' && st.anchor === 1, 'Ctrl 点选单个');
st = applyStashSelect(st, ids, 3, { ctrl: true });
ok(st.selected.join() === 'b,d', 'Ctrl 追加');
st = applyStashSelect(st, ids, 1, { ctrl: true });
ok(st.selected.join() === 'd', 'Ctrl 再点取消');
st = applyStashSelect({ selected: [], anchor: 1 }, ids, 4, { shift: true });
ok(st.selected.join() === 'b,c,d,e', 'Shift 连选锚点到当前');
st = applyStashSelect({ selected: [], anchor: 3 }, ids, 0, { shift: true });
ok(st.selected.join() === 'a,b,c,d', 'Shift 反向连选');
st = applyStashSelect({ selected: ['a'], anchor: 2 }, ids, 4, { ctrl: true, shift: true });
ok(st.selected.join() === 'a,c,d,e', 'Ctrl+Shift 追加不清空');
st = applyStashSelect({ selected: ['a', 'b'], anchor: null }, ids, 2, { shift: true });
ok(st.selected.join() === 'c' && st.anchor === 2, '无锚点 Shift 退化单选');
ok(selectAllStash(ids).selected.join() === 'a,b,c,d,e', 'Ctrl+A 全选当前筛选');
ok(selectAllStash([]).selected.length === 0, '空筛选全选为空');

// 2 拖出清单构造
const items = [
  { id: 'a', kind: 'image' }, { id: 'b', kind: 'text' },
  { id: 'c', kind: 'image' }, { id: 'd', kind: 'text' },
];
let p = stashDragPayload(items, ['c', 'a', 'b'], 'a');
ok(p.ids.join() === 'a,b,c', '拖选中条目=全部选中且可见顺序');
ok(p.imageIds.join() === 'a,c' && p.textIds.join() === 'b', '图片/文字拆分');
p = stashDragPayload(items, ['a', 'c'], 'd');
ok(p.ids.join() === 'd', '拖未选条目=只拖它自己（单张直接拖）');
p = stashDragPayload(items, [], 'c');
ok(p.ids.join() === 'c' && p.imageIds.join() === 'c', '无选中单拖');
p = stashDragPayload(items, ['a'], 'a');
ok(p.ids.join() === 'a', '只选一条拖它');

// 3 失焦宽限：拖出期间不关，拖完恢复
ok(!drawerBlurShouldClose({ draggingOut: true, openedAgoMs: 99999 }), '拖出期间失焦不关');
ok(drawerBlurShouldClose({ draggingOut: false, openedAgoMs: 99999, dragEndedAgoMs: 99999 }), '拖完宽限过后失焦关');
ok(!drawerBlurShouldClose({ draggingOut: false, openedAgoMs: 99999, dragEndedAgoMs: 100 }), '刚拖完 500ms 宽限不关');

// 4 静态接线：命令/OLE/抽屉/面板/gif
const lib = rd('src-tauri/src/lib.rs'); const win = rd('src-tauri/src/win.rs');
const stashRs = rd('src-tauri/src/stash.rs'); const drawer = rd('src/js/stash.js');
const page = rd('src/js/panel/page_stash.js'); const bridge = rd('src/js/bridge.js');
const cargo = rd('src-tauri/Cargo.toml');
ok(lib.includes('async fn stash_drag_out') && lib.includes('stash_drag_out,'), '拖出命令注册');
ok(lib.includes('stash_drawer_dragging.store(true') && lib.includes('stash_drawer_drag_ended_ms.store'), '拖出期间防失焦+结束宽限');
ok(win.includes('DoDragDrop') && win.includes('CF_HDROP: u16 = 15') && win.includes('DropFiles'), 'Windows OLE CF_HDROP');
ok(win.includes('DROPEFFECT_COPY') && !win.includes('DROPEFFECT_MOVE'), '只复制不移动（不删条目）');
ok(stashRs.includes('pub fn drag_out_files') && stashRs.includes('dragout'), '文字拼临时 txt');
ok(stashRs.includes('"gif"') && cargo.includes('"gif"'), 'gif 拖入已加');
const stashDom = rd('src/js/shared/stash_dom.js');
ok(drawer.includes('bindStashDragOut') && drawer.includes('stashSelectClick') && drawer.includes('stashDragClickSuppressed'), '抽屉多选拖出+抑制误复制（stash_dom 单源）');
ok(page.includes('bindStashDragOut') && page.includes('stashSelectClick'), '面板暂存页多选拖出（stash_dom 单源）');
ok(stashDom.includes('applyStashSelect') && stashDom.includes('dragOutSuppressUntil'), 'stash_dom 内多选状态机+抑制过期');
ok(bridge.includes("invoke('stash_drag_out'"), 'bridge 拖出');
ok(drawer.includes("picked = { selected: [], anchor: null }"), 'Esc/关抽屉清选');
console.log(`test_stash9 ok (${count()} assertions)`);

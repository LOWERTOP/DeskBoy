// stash15 冒烟：webp 拖入 + 存储位置可设/迁移 + 清空按钮上移 + 密码本移到打开抽屉下。
// webp 解码（有损/无损/动画首帧/大写扩展名）已用 image crate 同版本样本实测；
// 真实拖放落点与改目录后入箱落点只能实机确认，本机验接线与顺序。
import { loadConfig, serializeConfig } from '../src/js/config.js';

import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();
const stashRs = read('src-tauri/src/stash.rs');
const lib = read('src-tauri/src/lib.rs');
const cargo = read('src-tauri/Cargo.toml');
const page = read('src/js/panel/page_stash.js');
const bridge = read('src/js/bridge.js');

// ── 1. webp 入箱 ──
ok(cargo.includes('features = ["png", "jpeg", "bmp", "gif", "webp"]'),
  'image crate 开 webp 解码 feature（此前没开，拖入必失败）');
ok(stashRs.includes('["png", "jpg", "jpeg", "bmp", "gif", "webp"]'),
  '拖入扩展名白名单含 webp');
ok(stashRs.includes('.to_lowercase()'), '扩展名先小写化，大写 .WEBP 同样入箱');
ok(stashRs.includes('支持 png/jpg/bmp/gif/webp'), '不支持格式的提示文案含 webp，不静默失败');
ok(page.includes('png/jpg/bmp/gif/webp') && page.includes('gif/webp 动画取首帧'),
  '玩法说明写明 webp 可拖入、动画取首帧');
// 入箱后统一存 PNG：缩略图/拖出/复制/直达粘贴与 png 同口径，无 webp 特判分支
ok(stashRs.includes('let file = format!("{stem}.png")'), 'webp 解码后统一存 PNG');

// ── 2. 存储位置 ──
ok(stashRs.includes('pub fn migrate_dir') && stashRs.includes('set_dir_override'),
  'Rust 迁移/切换存储位置');
ok(stashRs.includes('目标已有暂存数据') && stashRs.includes('原目录'),
  '目标已有数据切换过去、原目录保留不删');
ok(stashRs.includes('acquire_dir_lease(&dest)') && stashRs.includes('validate_index_names(&index)') && stashRs.includes('validate_index_files(&cur, &index)'), '切换前独占可写目录并核验索引');
ok(lib.includes('fn stash_set_dir') && lib.includes('fn stash_pick_dir')
  && lib.includes('stash_set_dir,') && lib.includes('stash_pick_dir,'),
  'stash_set_dir/stash_pick_dir 命令注册');
ok(lib.includes('config::ini_get(&text, "pet", "stash_dir")') && stashRs.includes('crate::config::write(cfg_path'),
  '启动时恢复存储位置、迁移事务写配置');
ok(bridge.includes("invoke('stash_set_dir'") && bridge.includes("tryInvoke('stash_pick_dir'"),
  'bridge 存储位置命令');
for (const id of ['stash-dir-input', 'stash-dir-pick', 'stash-dir-apply', 'stash-dir-default']) {
  ok(page.includes(`id="${id}"`), `存储位置 UI ${id}`);
  ok(page.split(`id="${id}"`).length === 2, `${id} 恰好一份`);
}
ok(!page.includes('kaiwen'), '代码不写死 kaiwen 用户名路径');
// config 往返：Windows 绝对路径（含反斜杠）原样存取；老配置无此键 = 默认
{
  const cfg = loadConfig('[pet]\nstash_dir = C:\\Users\\someone\\Desktop\\stash\n', []);
  ok(cfg.pet.stash_dir === 'C:\\Users\\someone\\Desktop\\stash', 'stash_dir 路径解析原样');
  const round = loadConfig(serializeConfig(cfg), []);
  ok(round.pet.stash_dir === cfg.pet.stash_dir, 'stash_dir 序列化往返不丢');
  const old = loadConfig('[pet]\n', []);
  ok(old.pet.stash_dir === '', '老配置无 stash_dir = 默认位置');
}

// ── 3/4. UI 顺序：打开抽屉 → 密码本 → 已暂存（清空按钮在列表上方）──
{
  const iOpen = page.indexOf('打开暂存抽屉');
  const iVault = page.indexOf('密码本（独立加密区）');
  const iItems = page.indexOf('已暂存');
  ok(iOpen > 0 && iVault > iOpen, '密码本在打开抽屉下面');
  ok(iItems > iVault, '已暂存区在密码本之后');
  const iClearU = page.indexOf('id="stash-clear-unpinned"');
  const iClearA = page.indexOf('id="stash-clear-all"');
  const iList = page.indexOf('id="stash-items"');
  ok(iClearU > iItems && iClearU < iList && iClearA < iList,
    '清空未置顶/全部清空在已暂存区上方、条目列表之前');
  ok(page.split('id="stash-clear-unpinned"').length === 2
    && page.split('id="stash-clear-all"').length === 2, '清空按钮各恰好一份（移动不是复制）');
  ok(page.split('密码本（独立加密区）').length === 2, '密码本区恰好一份');
  ok(page.includes("clearBtn('#stash-clear-unpinned', true") && page.includes("clearBtn('#stash-clear-all', false"),
    '清空确认弹窗保留');
  const iDir = page.indexOf('id="stash-dir-input"');
  ok(iDir > 0 && iDir < iOpen, '存储位置在暂存箱设置内、打开抽屉上方');
}

console.log(`test_stash15 ok (${count()} assertions)`);

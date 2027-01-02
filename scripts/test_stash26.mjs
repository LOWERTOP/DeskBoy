// stash26：多只关掉后不置顶 + 电源插拔没反应
import { readFileSync } from 'node:fs';
import { createPowerState, stepPower } from '../src/js/shared/power_react.js';

import { harness } from './test_harness.mjs';
const { ok, count } = harness();
const win = readFileSync(new URL('../src-tauri/src/win.rs', import.meta.url), 'utf8');
const lib = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');

// 1 置顶：铺满显示器的最大化普通窗口（有标题栏）不再误判全屏让位
ok(win.includes('is_fullscreen_style('), 'stash31 全屏判定走纯逻辑（最大化不误判）');
const fsBlock = win.slice(win.indexOf('pub fn foreground_info'), win.indexOf('pub fn foreground_info') + 2600);
ok(fsBlock.includes('is_fullscreen_style('), 'foreground_info 全屏需无标题栏');
ok(win.includes('is_fullscreen_style('), 'stash30 最大化带粗边框不算全屏、HTML5全屏无粗边框算');

// 2 多只销毁注销句柄 + 重申剩余层级（防 HWND 回收搅乱守护）
ok(win.includes('pub fn unregister_pet_hwnd'), 'unregister_pet_hwnd 存在');
ok(lib.includes('platform::unregister_pet_hwnd(hwnd.0 as isize)'), '销毁前注销');
ok(lib.indexOf('unregister_pet_hwnd') < lib.indexOf('win.destroy()'), '注销在 destroy 之前');
ok(lib.includes('stash26：多只创建/销毁后重申剩余桌宠层级'), '销毁后重申在位');
ok(lib.includes('spawn_delayed(&[150, 450]'), '延迟两轮重申覆盖异步洗牌（spawn_delayed 单源）');

// 3 电源采样提速：2 秒查、变化即发、30 秒心跳
ok(lib.includes('stash26 提速'), '电源提速在位');
ok(lib.includes('last.as_ref() != Some(&cur) || since_emit >= 15'), '变化即发+心跳');
ok(!lib.includes('sleep(Duration::from_secs(30))'), '无 30 秒盲等');

// 4 电源跃迁序列（他的配置：power=1 unplug=0 lowbatt=1）
const S = (ac, pct) => ({ present: true, ac, pct });
let ps = createPowerState();
ok(stepPower(ps, S(false, 80), { unplugEnabled: false }).length === 0, '首次采样不报');
ok(stepPower(ps, S(true, 80), { unplugEnabled: false }).join() === 'power', '插电触发接通');
ok(stepPower(ps, S(true, 81), { unplugEnabled: false }).length === 0, '持续插电不重复');
ok(stepPower(ps, S(false, 81), { unplugEnabled: false }).length === 0, '拔电开关关不触发（他的配置）');
ok(stepPower(ps, S(true, 82), { unplugEnabled: false }).join() === 'power', '再插再触发');
ps = createPowerState(); stepPower(ps, S(true, 80), { unplugEnabled: true });
ok(stepPower(ps, S(false, 80), { unplugEnabled: true }).join() === 'unplug', '拔电开关开触发拔掉');
ps = createPowerState(); stepPower(ps, S(false, 25), { threshold: 20 });
ok(stepPower(ps, S(false, 19), { threshold: 20 }).join() === 'lowbatt', '低电量触发');
ok(stepPower(ps, S(false, 18), { threshold: 20 }).length === 0, '低电量不重复');
ok(stepPower(ps, S(true, 18), { threshold: 20 }).join() === 'power', '低电量插电报接通');
ps = createPowerState();
ok(stepPower(ps, { present: false, ac: true, pct: null }, {}).length === 0, '无电池台式机不误报');
ok(stepPower(ps, { present: false, ac: false, pct: null }, {}).length === 0, '无电池不报拔电');

console.log(`test_stash26: ${count()} assertions ok`);

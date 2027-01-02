// stash20 第3项：系统信息窗网络发送/接收一直是 0。
// 根因：旧采样用 GetIfTable/MIB_IFROW，却误把 dwOperStatus==1 当 connected；
// 该枚举 1=Unreachable、4=Connected、5=Operational（LAN 默认），真实网卡被
// 全过滤、汇总恒 (0,0)，差分恒 0。修复：GetIfTable2/MIB_IF_ROW2（OperStatus
// 1=Up、64 位计数器、flags 区分硬件/虚拟/过滤），汇总所有活动物理网卡；
// 首帧/重开窗无基线显示计算中；基线过期（关窗/休眠）只重建不摊薄。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import {
  isCountedInterface, selectCountedInterfaces, sumInterfaceOctets,
  netRate, formatRate, formatNetRate,
} from '../src/js/shared/hover_info.js';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const win = rd('src-tauri/src/win.rs');
const sysJs = rd('src/js/sysinfo.js');

// 1 网卡过滤：活动物理网卡计入，虚拟/回环/断开/过滤接口排除
const wifi = { operStatus: 1, type: 71, hardware: true, filter: false, inOctets: 1000, outOctets: 500 };
const eth = { operStatus: 1, type: 6, hardware: true, filter: false, inOctets: 2000, outOctets: 700 };
const tun = { operStatus: 1, type: 53, hardware: false, filter: false, inOctets: 9999, outOctets: 9999 }; // Clash TUN/VPN
const loop = { operStatus: 1, type: 24, hardware: false, filter: false, inOctets: 8888, outOctets: 8888 };
const down = { operStatus: 2, type: 6, hardware: true, filter: false, inOctets: 7777, outOctets: 7777 };
const filt = { operStatus: 1, type: 6, hardware: true, filter: true, inOctets: 6666, outOctets: 6666 };
ok(isCountedInterface(wifi) && isCountedInterface(eth), '活动物理网卡（WiFi/有线）计入');
ok(!isCountedInterface(tun), '虚拟/隧道接口不计（防与物理网卡重复计数）');
ok(!isCountedInterface(loop), '回环不计');
ok(!isCountedInterface(down), '断开（OperStatus!=Up）不计');
ok(!isCountedInterface(filt), '过滤接口不计');
ok(!isCountedInterface(null) && !isCountedInterface({}), '空行不计不抛错');
{
  const sel = selectCountedInterfaces([wifi, eth, tun, loop, down, filt]);
  ok(sel.length === 2 && sel.includes(wifi) && sel.includes(eth), '多网卡只汇总活动物理网卡');
  const sum = sumInterfaceOctets([wifi, eth, tun, loop, down, filt]);
  ok(sum.inn === 3000 && sum.out === 1200, '汇总累计字节不含虚拟/回环/断开');
}
{
  // 无硬件网卡合格（虚拟化环境）：退回活动非回环非过滤，避免恒 0
  const vmNic = { operStatus: 1, type: 6, hardware: false, filter: false, inOctets: 42, outOctets: 7 };
  const sum = sumInterfaceOctets([vmNic, loop, down, filt]);
  ok(sum && sum.inn === 42 && sum.out === 7, '无硬件网卡时 fallback 汇总活动接口');
  ok(sumInterfaceOctets([loop, down]) === null, '无合格网卡返回 null 而非 0');
  ok(sumInterfaceOctets([]) === null && sumInterfaceOctets(null) === null, '空表 null');
}

// 2 差分计算：有下载必须跳数，无流量 0 正常，异常间隔/回退无速率
ok(netRate(1000, 1000 + 1024 * 1024, 1) === 1024 * 1024, '1 秒下载 1MiB 速率正确');
ok(netRate(1000, 1000 + 512 * 1024, 0.5) === 1024 * 1024, '按真实 dt 差分（0.5s）');
ok(netRate(1000, 1000, 1) === 0, '无流量速率 0（正常）');
ok(netRate(1000, 500, 1) === null, '计数器回退（网卡重置）无速率、重建基线');
ok(netRate(1000, 2000, 0.1) === null, '间隔过密不差分');
ok(netRate(1000, 2000, 60) === null, '关窗/休眠后基线过期不摊薄');
ok(netRate(1000, 2000, 5) === 200, 'dt=5 边界仍差分');
ok(netRate(null, 2000, 1) === null || netRate(undefined, 2000, 1) === null, '无基线无速率');

// 3 单位换算与首帧文案：小速率不截断成 0，首帧计算中而非 0
ok(formatRate(0) === '0 B/s', '真 0 显示 0 B/s');
ok(formatRate(512) === '512 B/s', '小速率显示 B/s 不截断');
ok(formatRate(1536) === '1.5 KB/s', 'KB 换算');
ok(formatRate(1024 * 1024 * 12.5) === '12.5 MB/s', 'MB 换算');
ok(formatNetRate(null, 1) === '计算中…' && formatNetRate(null, 2) === '计算中…', '首帧/重开窗无基线显示计算中');
ok(formatNetRate(null, 3) === '--', '连续无数据才 --');
ok(formatNetRate(2048, 9) === '2.0 KB/s', '有速率正常显示');

// 4 Rust 采样链：GetIfTable2 + 布局守卫 + 口径/基线规则与 JS 一致
ok(win.includes('fn GetIfTable2') && win.includes('fn FreeMibTable'), '改用 GetIfTable2 并释放表');
ok(!win.includes('fn GetIfTable('), '旧 GetIfTable 已移除（恒 0 根因）');
ok(win.includes('size_of::<MibIfRow2>() == 1352'), 'MIB_IF_ROW2 尺寸守卫');
ok(win.includes('offset_of!(MibIfRow2, in_octets) == 1208')
  && win.includes('offset_of!(MibIfRow2, out_octets) == 1280')
  && win.includes('offset_of!(MibIfRow2, oper_status) == 1156'), '关键字段偏移守卫');
ok(win.includes('r.oper_status != 1') && win.includes('r.if_type == 24'), 'Up 才计、回环排除');
ok(win.includes('r.flags & 0b0000_0001') && win.includes('r.flags & 0b0000_0010'),
  'HardwareInterface/FilterInterface 位判定');
ok(win.includes('for fallback in [false, true]'), '无硬件网卡 fallback 两遍汇总');
ok(win.includes('if counted == 0 { None }'), '无合格网卡 None 不冒充 0');
ok(!win.includes('net_octets().unwrap_or((0, 0))'), '采样失败不写 0 基线造尖峰');
ok(win.includes('dt > 0.2 && dt <= 5.0'), '差分间隔规则与 netRate 一致');
ok(win.includes('"net_down": net_down, "net_up": net_up'), '前端字段名 net_down/net_up 对齐');

// 5 前端：仅显示期间 1 秒采样、关停、无重叠、首帧计算中
ok(sysJs.includes('setInterval(sample, 1000)') && sysJs.includes('clearInterval(timer)'),
  '沿用 1 秒采样节奏，关窗停采样（无常驻轮询）');
ok(sysJs.includes("bridge.on('sysinfo-closed', stop)"), '关窗事件停采样');
ok(sysJs.includes('if (sampling) return;'), '采样防重叠乱序写基线');
ok(sysJs.includes('formatNetRate(d.net_down, netNullStreak)')
  && sysJs.includes('formatNetRate(d.net_up, netNullStreak)'), '网络行首帧计算中');
ok(sysJs.includes('netNullStreak = 0;'), '重开窗重置无基线计数');

console.log(`test_stash20_net: ${count()} assertions passed`);

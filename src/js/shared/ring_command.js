// 圆环「系统命令」扇区：白名单预设枚举 + 自定义可执行文件路径（纯函数，可单测）
// 安全边界：只传枚举 id 或单个 exe 路径给 Rust，绝不传 shell 字符串/参数拼接；
// Rust 侧按枚举分发固定实现，自定义路径再校验一遍（双层）。
export const RING_COMMAND_PRESETS = [
  { id: 'lock', label: '锁屏' },
  { id: 'display_off', label: '关闭显示器' },
  { id: 'mute', label: '静音切换' },
  { id: 'empty_recycle', label: '清空回收站' },
  { id: 'ssms', label: '打开 SSMS' },
  { id: 'event_viewer', label: '打开事件查看器' },
  { id: 'custom', label: '自定义程序' },
];
const PRESET_IDS = new Set(RING_COMMAND_PRESETS.map(p => p.id));

export function isRingCommandPreset(id) {
  return PRESET_IDS.has(String(id == null ? '' : id));
}
export function ringCommandLabel(id) {
  const p = RING_COMMAND_PRESETS.find(x => x.id === id);
  return p ? p.label : '系统命令';
}
// 自定义路径校验：仅 .exe/.com 绝对或相对路径，拒绝 shell 元字符/脚本扩展名/控制字符。
// 路径可含空格与括号（Program Files (x86)），Command::new 不经 shell，空格安全。
const SHELL_META = /[&|;`$><^%"'\r\n\0]/;
export function validateCustomCommandPath(path) {
  const p = String(path == null ? '' : path).trim();
  if (!p) return { ok: false, error: '路径为空' };
  if (p.length > 1024) return { ok: false, error: '路径过长' };
  if (SHELL_META.test(p)) return { ok: false, error: '路径含不允许的字符' };
  if (/^(https?|file):/i.test(p)) return { ok: false, error: '只允许本地可执行文件' };
  if (p.startsWith('\\\\') || p.startsWith('//')) return { ok: false, error: '不支持网络共享路径' };
  if (!/\.(exe|com)$/i.test(p)) return { ok: false, error: '只允许 .exe / .com 程序（不支持脚本）' };
  return { ok: true, path: p };
}
// 校验一条 command 扇区配置，返回规范化 { cmd, path } 或 null
export function normalizeRingCommand(cmd, path) {
  const id = String(cmd == null ? '' : cmd).trim();
  if (!isRingCommandPreset(id)) return null;
  if (id === 'custom') {
    const v = validateCustomCommandPath(path);
    return v.ok ? { cmd: id, path: v.path } : null;
  }
  return { cmd: id, path: '' };
}

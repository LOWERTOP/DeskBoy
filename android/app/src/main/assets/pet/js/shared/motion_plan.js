// 只把与分辨率无关的循环轨迹写入角色包。运行时再按屏幕像素生成局部图块。
// 周期只决定取样位置，修改速度不需要重新计算变形。
export const LOOP_STEPS = 60;
export const LEG_SWING_STEPS = 48;

export function motionPhase(step, steps) {
  return Math.min(step, (steps + steps / 2 - step) % steps);
}

const curves = new Map();

export function motionCurve(mode) {
  if (curves.has(mode)) return curves.get(mode);
  const values = [];
  for (let i = 0; i < LOOP_STEPS; i++) {
    const s = Math.sin(i * 2 * Math.PI / LOOP_STEPS);
    const active = 0.5 + 0.5 * Math.sin(s * Math.PI);
    if (mode === 'scratch') {
      values.push([0.85 * active * Math.sin(s * Math.PI * 10),
        0.65 * active * (Math.cos(s * Math.PI * 10) - 1)]);
    } else {
      values.push(s);
    }
  }
  curves.set(mode, values);
  return values;
}

// 多套皮肤和多帧动作共用一份采样表，避免在每个选区重复存储。
export function bakeMotionPlan(manifest) {
  const modes = new Set();
  function collect(cfg) {
    if (!cfg || cfg.enabled === false) return;
    if (Array.isArray(cfg.list)) { cfg.list.forEach(collect); return; }
    if (Array.isArray(cfg.regions) && cfg.regions.length) { cfg.regions.forEach(collect); return; }
    if (['sway', 'nod', 'rotate', 'breath'].includes(cfg.mode)) modes.add('wave');
    if (cfg.mode === 'scratch') modes.add('scratch');
  }
  for (const action of manifest.actions) {
    collect(action.effects?.microMotion);
    for (const ov of Object.values(action.skinOverrides || {})) collect(ov?.microMotion);
  }
  delete manifest.motionPlan;
  if (modes.size) {
    const plan = { version: 1 };
    for (const mode of modes) plan[mode] = motionCurve(mode);
    manifest.motionPlan = plan;
  }
}

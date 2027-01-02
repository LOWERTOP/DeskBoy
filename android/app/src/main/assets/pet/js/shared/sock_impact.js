// 飞袜命中特效共享绘制（Canvas 2D）：sock.js 离线烘焙与 Windows 原生分层窗 WebP 帧表共用同一套渲染公式，
// 保证原生分层窗零 WebView2 进程下星爆、闪光、双冲击波、四角星粒子与「啪!」弹字 100% 与原版逐像素一致。

export const SOCK_BOX = 180; // 命中特效大窗:星爆/冲击波/弹字需足够画布(与 Rust SOCK_BOX、tauri.conf 同步)
export const FX_COLORS = ['#ffd93b', '#ff8a3b', '#ff4d6d', '#4dc9ff', '#8aff5a', '#ffffff'];

export function easeOut(t) {
  return 1 - Math.pow(1 - t, 3);
}

export function impactBucket(scale) {
  const k = Math.min(0.8, Math.max(0.425, (scale || 0.4) * 1.2));
  return Math.round(k * 20) / 20;
}

// 夸张命中特效:闪光 + 漫画爆裂 + 双冲击波 + 星爆粒子 + 「啪!」弹字
export function renderImpactLayerTo(targetCtx, t, k) {
  const cx = SOCK_BOX / 2, cy = SOCK_BOX / 2;
  // 1) 中心闪光(前 18%)
  if (t < 0.18) {
    const ft = t / 0.18;
    const r = (30 + 120 * easeOut(ft)) * k;
    const g = targetCtx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(255,255,240,${(0.95 * (1 - ft)).toFixed(3)})`);
    g.addColorStop(0.5, `rgba(255,210,80,${(0.55 * (1 - ft)).toFixed(3)})`);
    g.addColorStop(1, 'rgba(255,160,40,0)');
    targetCtx.fillStyle = g;
    targetCtx.beginPath(); targetCtx.arc(cx, cy, r, 0, Math.PI * 2); targetCtx.fill();
  }
  // 2) 漫画爆裂尖角(弹入后淡出)
  const burstT = Math.min(1, t / 0.22);
  const burstR = (40 + 95 * easeOut(burstT)) * k;
  const burstA = t < 0.45 ? 0.95 : Math.max(0, 0.95 * (1 - (t - 0.45) / 0.35));
  if (burstA > 0.01) {
    targetCtx.save();
    targetCtx.translate(cx, cy);
    targetCtx.rotate(-0.12 + 0.25 * easeOut(burstT));
    targetCtx.beginPath();
    const spikes = 14;
    for (let i = 0; i < spikes * 2; i++) {
      const ang = (i / (spikes * 2)) * Math.PI * 2;
      const rr = i % 2 === 0 ? burstR : burstR * 0.38;
      const x = Math.cos(ang) * rr, y = Math.sin(ang) * rr;
      if (i === 0) targetCtx.moveTo(x, y); else targetCtx.lineTo(x, y);
    }
    targetCtx.closePath();
    targetCtx.fillStyle = `rgba(255,201,40,${burstA.toFixed(3)})`;
    targetCtx.fill();
    targetCtx.lineWidth = 5 * k;
    targetCtx.strokeStyle = `rgba(230,90,20,${burstA.toFixed(3)})`;
    targetCtx.stroke();
    targetCtx.restore();
  }
  // 3) 双冲击波圆环
  for (let ring = 0; ring < 2; ring++) {
    const rt = (t - ring * 0.14) / 0.75;
    if (rt <= 0 || rt >= 1) continue;
    targetCtx.beginPath();
    targetCtx.arc(cx, cy, (18 + 150 * easeOut(rt)) * k, 0, Math.PI * 2);
    targetCtx.lineWidth = Math.max(1, (9 - 8 * rt) * k);
    targetCtx.strokeStyle = `rgba(255,${ring ? 150 : 220},60,${(0.85 * (1 - rt)).toFixed(3)})`;
    targetCtx.stroke();
  }
  // 5) 星爆粒子:24 颗四角星 + 彩纸屑,重力下坠
  const fade = Math.pow(1 - t, 1.2);
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2 + (i % 3) * 0.13;
    const dist = (24 + (95 + (i % 5) * 18) * easeOut(t)) * k;
    const x = cx + Math.cos(ang) * dist;
    const y = cy + Math.sin(ang) * dist + 55 * t * t * k;
    const s = Math.max(1.5, (11 - 7 * t) * k * (0.7 + (i % 4) * 0.18));
    targetCtx.save();
    targetCtx.translate(x, y);
    targetCtx.rotate(ang + t * 5);
    targetCtx.globalAlpha = fade;
    targetCtx.fillStyle = FX_COLORS[i % FX_COLORS.length];
    targetCtx.beginPath();
    targetCtx.moveTo(0, -s); targetCtx.lineTo(s * 0.32, 0); targetCtx.lineTo(0, s); targetCtx.lineTo(-s * 0.32, 0);
    targetCtx.closePath(); targetCtx.fill();
    targetCtx.beginPath();
    targetCtx.moveTo(-s, 0); targetCtx.lineTo(0, s * 0.32); targetCtx.lineTo(s, 0); targetCtx.lineTo(0, -s * 0.32);
    targetCtx.closePath(); targetCtx.fill();
    targetCtx.restore();
  }
  // 6) 「啪!」弹字:过冲放大后上浮淡出
  const popT = Math.min(1, t / 0.28);
  const pop = popT < 0.7 ? easeOut(popT / 0.7) * 1.35 : 1.35 - 0.35 * easeOut((popT - 0.7) / 0.3);
  const textA = t < 0.65 ? 1 : Math.max(0, 1 - (t - 0.65) / 0.35);
  if (textA > 0.01) {
    const fontPx = Math.round(54 * k);
    const halfW = fontPx * 0.95 * pop + 6 * k;
    const halfH = fontPx * 0.65 * pop + 6 * k;
    const tx = Math.min(Math.max(halfW, cx + 62 * k), Math.max(halfW, SOCK_BOX - halfW));
    const ty = Math.min(Math.max(halfH, cy - 68 * k - 26 * t * k), Math.max(halfH, SOCK_BOX - halfH));
    targetCtx.save();
    targetCtx.translate(tx, ty);
    targetCtx.rotate(-0.18);
    targetCtx.scale(pop, pop);
    targetCtx.globalAlpha = textA;
    targetCtx.font = `900 ${fontPx}px "Microsoft YaHei","PingFang SC",sans-serif`;
    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';
    targetCtx.lineWidth = 10 * k;
    targetCtx.strokeStyle = '#c22e00';
    targetCtx.strokeText('啪!', 0, 0);
    targetCtx.fillStyle = '#fff3b0';
    targetCtx.fillText('啪!', 0, 0);
    targetCtx.restore();
  }
}

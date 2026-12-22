// 渲染引擎特效与 HUD 覆盖层模块（犯困 Z / 传送门 / 晕眩 / 汗滴 / 打字气泡 / 音符 / 提醒牌 / OSD）

import { clamp, ease } from '../shared/math.js';
import { FONT_STACK, BUBBLE_LIFE, FX_DUR, SIGN_PHRASES, SIGN_PHRASE_DUR } from './constants.js';
import { resolveFxConfig } from '../shared/frame_layout.js';
import { drawBoardTextMarquee } from '../shared/micro_fx.js';

class EffectsMixin {
  _wrapText(ctx, text, maxw) {
    const out = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const ch of para) {
        const trial = line + ch;
        if (ctx.measureText(trial).width > maxw && line) {
          out.push(line);
          line = ch;
        } else line = trial;
      }
      out.push(line);
    }
    return out;
  }


  // ---------- 犯困 Z ----------
  _drawZzz(ctx, now, cfg) {
    const rc = resolveFxConfig({ zzz: cfg }, 'zzz');
    if (!rc || rc.enabled === false) return;
    const origin = rc.origin;
    const [mx, my] = this._mapNormPt(this.act, origin[0], origin[1]);
    const bx = this.W * mx;
    const by = this.headroom + this.petH * my;
    const k = Math.max(0.6 * (this.dpr || 1), this.effectScale() * 1.5 * rc.scale);
    const period = 2.6 / rc.speed;
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const p = ((now / period) + i / 3) % 1;
      const alpha = p < 0.15 ? p / 0.15 : (p > 0.7 ? (1 - p) / 0.3 : 1);
      if (alpha <= 0.01) continue;
      const px = Math.round((12 + 22 * p + 6 * Math.sin(p * 6.0 + i)) * k);
      const size = Math.round((13 + 15 * p) * k * rc.fontScale);
      ctx.globalAlpha = clamp(alpha * 0.92, 0, 1);
      ctx.font = `800 ${size}px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const margin = size * 0.6 + 2;
      const x = rc.hasCustomOrigin ? (bx + px) : clamp(bx + px, margin, Math.max(margin, this.W - margin));
      const y = rc.hasCustomOrigin ? (by - p * 34 * k) : clamp(by - p * 34 * k, margin, Math.max(margin, this.H - margin));
      ctx.lineWidth = Math.max(2, size * 0.18);
      ctx.strokeStyle = 'rgba(38,48,66,0.9)';
      ctx.strokeText('Z', x, y);
      ctx.fillStyle = 'rgb(190,225,255)';
      ctx.fillText('Z', x, y);
    }
    ctx.restore();
  }

  // ---------- 传送门 ----------
  _drawPortal(ctx, now) {
    const p = this.portal;
    if (!p) return;
    const t = (now - p.t0) / p.dur;
    if (t >= 1 || t < 0) { this.portal = null; return; }
    const rawK = p.dir === 'in' ? t : 1 - t; // 0=完全收拢 1=完全展开
    const k = rawK * rawK * (3 - 2 * rawK);
    const cx = this.W * 0.5;
    const cy = this.headroom + this.petH * 0.48;
    // 确保时空之门明显大于当前角色尺寸（略留画布安全边距避免裁切）
    const baseRx = Math.max(24, this.W * 0.62);
    const baseRy = Math.max(28, this.petH * 0.60);
    const maxRx = Math.max(24, Math.min(baseRx, this.W * 0.5 + (this.spinPadL || 0) - 2));
    const maxRy = Math.max(28, Math.min(baseRy, (this.petH + this.headroom) * 0.5 - 2));
    const rx = Math.max(12, Math.max(this.W * 0.49, maxRx)) * (0.22 + 0.78 * k);
    const ry = Math.max(16, Math.max(this.petH * 0.52, maxRy)) * (0.22 + 0.78 * k);
    ctx.save();
    ctx.globalAlpha = clamp(1 - Math.abs(k - 0.5) * 0.9, 0.35, 1);
    const g = ctx.createRadialGradient(cx, cy, Math.max(1, rx * 0.12), cx, cy, Math.max(4, Math.max(rx, ry) * 1.08));
    g.addColorStop(0, 'rgba(186,238,255,0.92)');
    g.addColorStop(0.45, 'rgba(56,189,248,0.62)');
    g.addColorStop(0.75, 'rgba(79,70,229,0.34)');
    g.addColorStop(1, 'rgba(30,41,110,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    // 外层光环与旋转能量弧
    const es = this.effectScale();
    ctx.lineWidth = Math.max(2.5, 4 * es);
    ctx.strokeStyle = 'rgba(200,244,255,0.92)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.94, ry * 0.94, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = Math.max(1.8, 2.8 * es);
    ctx.strokeStyle = 'rgba(125,211,252,0.88)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.78, ry * 0.84, now * 3.4, 0, Math.PI * 1.35);
    ctx.stroke();
    ctx.restore();
  }


  _keyRate(now) {
    this.keyTimes = this.keyTimes.filter(t => now - t < 1.0);
    return this.keyTimes.length;
  }

  _drawDizzy(ctx, now, intensity, cfg) {
    const rc = resolveFxConfig({ dizzy: cfg }, 'dizzy');
    if (!rc || rc.enabled === false) return;
    const es = this.effectScale();
    const k = es * 1.35 * rc.scale;
    const origin = rc.origin;
    let [mx, my] = rc.hasCustomOrigin
      ? this._mapNormPt(this.act, origin[0], origin[1])
      : origin;
    // 防 rawOff/768px 代理偏移把头晕星星推离角色：约束在当前动作真实绘制头部范围内
    const tr = this.poseTransform.get(this.act);
    if (!rc.hasCustomOrigin && tr && Number.isFinite(tr.iw) && tr.iw > 0 && Number.isFinite(tr.ih) && tr.ih > 0
      && Number.isFinite(tr.s) && tr.s > 0 && Number.isFinite(tr.dx) && Number.isFinite(tr.dy)) {
      const cw = Math.max(1, this.CW);
      const ch = Math.max(1, this.CH);
      const sx0 = tr.dx / cw;
      const sx1 = (tr.dx + tr.iw * tr.s) / cw;
      const sy0 = tr.dy / ch;
      const sy1 = (tr.dy + tr.ih * tr.s) / ch;
      const sw = Math.max(0.05, sx1 - sx0);
      const sh = Math.max(0.05, sy1 - sy0);
      const outOfHead = !Number.isFinite(mx) || !Number.isFinite(my)
        || mx < sx0 + 0.15 * sw || mx > sx1 - 0.15 * sw
        || my < sy0 || my > sy0 + 0.35 * sh;
      if (outOfHead) {
        mx = sx0 + sw * 0.5;
        my = sy0 + sh * 0.12;
      }
    }
    const cx = this.W * mx;
    const cy = Math.max(8 * k, this.headroom + this.petH * my);
    const orbit = Math.max(10 * (this.dpr || 1), 44 * es * rc.scale);
    const speed = 2.6 * rc.speed;
    const minY = -(this.spinPadT || 0) + 2;
    const maxY = this.H + (this.spinPadB || 0) - 2;
    ctx.save();
    // 与角色单摆共用同一旋转圆心 (gx, headroom + gy)，摆动/倒立旋转时星星紧随头顶
    if (this.dragging && Math.abs(this.dragAngle || 0) > 0.001) {
      const [gx, gy] = this.grabPointStage();
      ctx.translate(gx, this.headroom + gy);
      ctx.rotate(this.dragAngle);
      ctx.translate(-gx, -(this.headroom + gy));
    }
    for (let i = 0; i < 3; i++) {
      const a = now * speed + (i * Math.PI * 2) / 3;
      const x = cx + Math.cos(a) * orbit;
      const y = rc.hasCustomOrigin ? (cy + Math.sin(a) * orbit * 0.30) : clamp(cy + Math.sin(a) * orbit * 0.30, minY, maxY);
      const twinkle = 0.7 + 0.3 * Math.sin(a * 2.3 + i);
      ctx.globalAlpha = clamp(intensity * twinkle, 0, 1);
      ctx.fillStyle = 'rgb(255,214,88)';
      this._starPath(ctx, x, y, (3.4 + 1.2 * Math.sin(a * 3)) * k * rc.fontScale);
    }
    ctx.restore();
  }

  _drawSweat(ctx, now, cfg) {
    const s = this.sweat;
    const k = Math.max(0.35 * (this.dpr || 1), this.effectScale() * 1.25);
    const interval = 0.62 - 0.48 * s;
    if (s > 0.02 && now - this.lastSweatSpawn >= interval) {
      this.lastSweatSpawn = now;
      const side = Math.random() < 0.5 ? -1 : 1;
      const base = (cfg && Array.isArray(cfg.origin)) ? cfg.origin : [0.5, 0.24];
      const [mx, my] = this._mapNormPt(this.act,
        base[0] + side * (0.14 + Math.random() * 0.08), base[1] + Math.random() * 0.10);
      const x = this.W * mx;
      const y = this.headroom + this.petH * my;
      this.sweatDrops.push({
        x, y,
        vy: (22 + 30 * s + Math.random() * 12) * k,
        t0: now, life: 0.55 + Math.random() * 0.45,
        r: (2.6 + 1.4 * Math.random()) * k,
        k
      });
    }
    this.sweatDrops = this.sweatDrops.filter(d => now - d.t0 < d.life);
    for (const d of this.sweatDrops) {
      const t = now - d.t0;
      const p = t / d.life;
      const alpha = (p < 0.2 ? p / 0.2 : 1 - (p - 0.2) / 0.8) * (0.55 + 0.45 * s);
      if (alpha <= 0.01) continue;
      const x = d.x + Math.sin(t * 9 + d.t0) * 1.2 * (d.k || k);
      const y = d.y + d.vy * t;
      const r = d.r * (1 - 0.25 * p);
      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.beginPath();
      ctx.moveTo(x, y - r * 1.8);
      ctx.bezierCurveTo(x + r * 2.2, y - r * 0.4, x + r * 1.5, y + r * 1.4, x, y + r * 1.4);
      ctx.bezierCurveTo(x - r * 1.5, y + r * 1.4, x - r * 2.2, y - r * 0.4, x, y - r * 1.8);
      ctx.fillStyle = 'rgba(126,196,255,0.92)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x - r * 0.45, y + r * 0.1, r * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(240,250,255,0.85)';
      ctx.fill();
      ctx.restore();
    }
  }

  _drawBubbles(ctx, now) {
    if (!this.bubbles.length) return;
    const rc = this._fxCfg ? this._fxCfg('typingBubbles', this.resolveBinding('typing') || this.act) : resolveFxConfig(null, 'typingBubbles');
    if (rc && rc.enabled === false) { this.bubbles = []; return; }
    const life = BUBBLE_LIFE / (rc ? rc.speed : 1);
    const scaleMul = rc ? rc.scale : 1;
    const fontMul = rc ? rc.fontScale : 1;
    this.bubbles = this.bubbles.filter(b => now - b.t0 < life);
    const size = Math.max(16 * (this.dpr || 1), 46 * this.effectScale() * scaleMul);
    for (const b of this.bubbles) {
      const p = (now - b.t0) / life;
      const alpha = Math.min(1, p / 0.12) * (1 - Math.pow(p, 1.6));
      const symbol = [...b.ch].every(c => c.charCodeAt(0) > 127);
      const px = Math.max(9, Math.round(size * (symbol ? 0.72 : 0.60) * fontMul));
      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = `600 ${px}px ${FONT_STACK}`;
      const tw = ctx.measureText(b.ch).width;
      const pad = Math.max(2, size * 0.20);
      const maxW = Math.max(20, this.W - 4);
      let fitPx = px;
      let fitTw = tw;
      if (tw + pad * 2 > maxW) {
        fitPx = Math.max(8, Math.floor(px * Math.max(8, maxW - pad * 2) / Math.max(1, tw)));
        ctx.font = `600 ${fitPx}px ${FONT_STACK}`;
        fitTw = ctx.measureText(b.ch).width;
      }
      const w = Math.min(maxW, Math.max(size, fitTw + pad * 2));
      const h = size;
      const rise = this.petH * 0.20 * p;
      const x = (rc && rc.hasCustomOrigin) ? (b.x + 2 * this.effectScale() * p - w / 2) : clamp(b.x + 2 * this.effectScale() * p - w / 2, 2, Math.max(2, this.W - w - 2));
      const y = (rc && rc.hasCustomOrigin) ? (b.y - rise - h / 2) : clamp(b.y - rise - h / 2, 2, Math.max(2, this.H - h - 2));
      ctx.fillStyle = 'rgba(252,253,255,0.94)';
      ctx.strokeStyle = 'rgba(64,78,104,1)';
      ctx.lineWidth = Math.max(1, h * 0.055);
      this._roundRect(ctx, x, y, w, h, h * 0.34);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(38,52,78,1)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.ch, x + w / 2, y + h / 2 + 1, Math.max(8, w - pad * 2));
      ctx.restore();
    }
  }

  _drawNotes(ctx, now) {
    if (!this.notes.length) return;
    const rc = this._fxCfg ? this._fxCfg('notes', this.resolveBinding('music') || this.act) : resolveFxConfig(null, 'notes');
    if (rc && rc.enabled === false) { this.notes = []; return; }
    const scaleMul = rc ? rc.scale : 1;
    const fontMul = rc ? rc.fontScale : 1;
    const speedMul = rc ? rc.speed : 1;
    this.notes = this.notes.filter(n => now - n.t0 < (n.life / speedMul));
    for (const n of this.notes) {
      const life = n.life / speedMul;
      const p = (now - n.t0) / life;
      const alpha = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
      const es = this.effectScale() * scaleMul;
      const px = Math.max(12 * (this.dpr || 1), 44 * es * fontMul * (1 + 0.15 * Math.sin(p * Math.PI * 3)));
      const margin = px * 0.6 + 2;
      const nx = (rc && rc.hasCustomOrigin) ? (n.x + Math.sin(p * Math.PI * 3.2) * 6 * es) : clamp(n.x + Math.sin(p * Math.PI * 3.2) * 6 * es, margin, Math.max(margin, this.W - margin));
      const ny = (rc && rc.hasCustomOrigin) ? (n.y - p * 46 * es) : clamp(n.y - p * 46 * es, margin, Math.max(margin, this.H - margin));
      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = `600 ${px}px ${FONT_STACK}`;
      ctx.fillStyle = n.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n.glyph, nx, ny);
      ctx.restore();
    }
  }

  _drawFx(ctx, now) {
    if (!this.fx.length) return;
    const dustCfg = this._fxCfg ? this._fxCfg('dust', this.act) : resolveFxConfig(null, 'dust');
    const dustDur = FX_DUR / (dustCfg ? dustCfg.speed : 1);
    const baseK = this.effectScale() * 1.5;
    this.fx = this.fx.filter(f => now - f.t0 < (f.kind === 'star' ? FX_DUR : dustDur));
    for (const f of this.fx) {
      const dur = f.kind === 'star' ? FX_DUR : dustDur;
      const t = clamp((now - f.t0) / dur, 0, 1);
      const fade = Math.pow(1 - t, 1.5);
      ctx.save();
      ctx.globalAlpha = fade;
      if (f.kind === 'star') {
        const k = baseK;
        ctx.fillStyle = 'rgb(255,226,120)';
        for (let i = 0; i < 6; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI) / 3;
          const rad = (5 + 28 * t) * k;
          this._starPath(ctx, f.x + Math.cos(ang) * rad, f.y + Math.sin(ang) * rad,
            (5 - 3 * t) * k);
        }
      } else if (dustCfg && dustCfg.enabled !== false) {
        const k = baseK * dustCfg.scale;
        const ox = dustCfg.offset[0] * this.effectScale();
        const oy = dustCfg.offset[1] * this.effectScale();
        ctx.fillStyle = 'rgb(206,209,215)';
        ctx.globalAlpha = fade * 0.92;
        for (let i = 0; i < 9; i++) {
          const side = i % 2 ? -1 : 1;
          const rad = (7 + 26 * t) * k * (0.55 + 0.65 * (i / 9));
          const cx = f.x + ox + side * rad;
          const cy = f.y + oy + 7 * k - 9 * t * k - (i % 3) * 2.5 * k;
          const rr = (4 + 5.5 * t) * k;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rr, rr, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  _starPath(ctx, cx, cy, s) {
    const a = 0.34 * s;
    ctx.beginPath();
    ctx.moveTo(cx, cy - s); ctx.lineTo(cx + a, cy);
    ctx.lineTo(cx, cy + s); ctx.lineTo(cx - a, cy);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - s, cy); ctx.lineTo(cx, cy + a);
    ctx.lineTo(cx + s, cy); ctx.lineTo(cx, cy - a);
    ctx.closePath(); ctx.fill();
  }

  _roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  _drawBoard(ctx, now) {
    const bCfg = this._fxCfg ? this._fxCfg('board') : null;
    if (bCfg && bCfg.enabled === false) return;
    let b = this.board;
    if (b && now - b.t0 > b.dur) { this.board = null; b = null; }
    if (!b) {
      // 举牌设为日常动作显示时：双手之间（头顶牌面区，与提醒触发同一渲染）
      // 轮换显示一句温馨话；提醒触发时 board 已有提醒文字，不走这里
      const boardAct = this.resolveBinding ? this.resolveBinding('remindBoard') : null;
      if (this.remind || (this.act !== 'sign' && this.act !== boardAct)
        || (this.charId !== 'dazhuang' && this.act === 'sign')) return;
      const phrases = (Array.isArray(this.signPhrases) && this.signPhrases.length) ? this.signPhrases : SIGN_PHRASES;
      const idx = Math.floor(Math.max(0, now - (this.actT0 || now)) / SIGN_PHRASE_DUR)
        % phrases.length;
      this._lastBoardIdx = idx;
      b = { text: phrases[idx], t0: now, dur: SIGN_PHRASE_DUR };
    }
    const fontMul = (bCfg && Number.isFinite(bCfg.fontScale)) ? bCfg.fontScale : 1;
    const widthMul = (bCfg && Number.isFinite(bCfg.widthScale)) ? bCfg.widthScale : 1;
    const offsetYWorld = (bCfg && Number.isFinite(bCfg.offsetY)) ? bCfg.offsetY : 0;
    const dprVal = this.dpr || 1;
    const baseCap = 26 * dprVal;
    const maxPx = fontMul === 1 ? baseCap : Math.max(baseCap, baseCap * fontMul);
    let px = Math.round(clamp(34 * this.effectScale() * fontMul, 10 * dprVal, maxPx));
    const minPx = Math.max(10, Math.round(px * 0.72));
    ctx.save();
    const headTop = this.headroom + Math.round(this.headTopY * (this.petH / this.CH));
    // 举牌帧双手高举过头：牌面下沿锚定大拇指上边缘、左右边对齐双手，
    // 牌子在手指前方、手指在牌子后面握持，而不是牌子悬在头顶。
    // 锚点为 sign 原帧坐标（394x525：左手心约 (65,52)、右手心约 (322,52)；
    // 左拇指上边缘 y≈38、右拇指尖 y≈33，两拇指不在同一水平线，
    // 取更高的右拇指 y=33 为锚点，下沿贴住右拇指上边缘（9 皮肤实测一致），
    // 经 poseTransform 映射到
    // 当前画布，随缩放/皮肤自动对齐；不做独立摇摆、不做手指抠图重绘。
    let grip = null;
    const tr = this.act === 'sign' ? this.poseTransform.get('sign') : null;
    if (tr) {
      const toX = gx => (tr.dx + gx * tr.s) / this.CW * this.W;
      const toY = gy => this.headroom + (tr.dy + gy * tr.s) / this.CH * this.petH;
      grip = { lx: toX(65), rx: toX(322), bottom: toY(33) };
    }
    const maxBoardW = Math.max(48, this.W - 8);
    const maxBoardH = Math.max(36, this.H - 8);
    const customY = (bCfg && bCfg.hasCustomOrigin) ? (this.headroom + bCfg.origin[1] * this.petH) : null;
    const anchorBottom = customY !== null ? customY : (grip ? grip.bottom : headTop);
    const boardH = Math.min(maxBoardH, (grip || customY !== null) ? Math.max(px * 1.55 + 16, anchorBottom - 4)
      : Math.max(headTop, Math.round(this.petH * 0.42)));
    let pad = 8, lh = 20, maxLines = 1, lines = [''], innerMaxW = 28;
    for (;;) {
      ctx.font = `600 ${px}px ${FONT_STACK}`;
      pad = Math.max(8, px * 0.72);
      lh = Math.round(px * 1.5);
      maxLines = Math.max(1, Math.floor((boardH - pad * 1.6) / lh));
      innerMaxW = Math.max(28, maxBoardW - pad * 2);
      const prefWrapW = grip
        ? Math.max(48, (grip.rx - grip.lx) * 1.25 * widthMul - pad * 2)
        : Math.min(300 * (this.dpr || 1) * widthMul, innerMaxW);
      const wrapW = Math.min(innerMaxW, prefWrapW);
      lines = this._wrapText(ctx, b.text, wrapW);
      if (lines.length <= maxLines || px <= minPx) break;
      px--;
    }
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(last + '…').width > innerMaxW) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = last + '…';
    }
    const tw = Math.max(...lines.map(l => ctx.measureText(l).width), 0);
    const baseW = grip
      ? Math.min(maxBoardW, (grip.rx - grip.lx) * 1.25 * widthMul)
      : Math.min(maxBoardW, 120 * widthMul * Math.max(this.dpr || 1, this.effectScale()));
    const bw = Math.min(maxBoardW, Math.max(baseW, tw + pad * 2));
    const bh = Math.min(maxBoardH, Math.round(lines.length * lh + pad * 1.6));
    const cx = (bCfg && bCfg.hasCustomOrigin) ? (bCfg.origin[0] * this.W) : (grip ? (grip.lx + grip.rx) / 2 : this.W / 2);
    const x = clamp(cx - bw / 2, 4, Math.max(4, this.W - bw - 4));
    const rawBottom = customY !== null ? customY : (grip ? grip.bottom : (headTop - 8));
    const y = clamp(rawBottom - bh + offsetYWorld * (this.petH / this.CH), 4, Math.max(4, this.H - bh - 4));
    ctx.fillStyle = 'rgba(253,254,255,0.98)';
    ctx.strokeStyle = 'rgba(70,84,110,1)';
    ctx.lineWidth = Math.max(1, px * 0.14);
    this._roundRect(ctx, x, y, bw, bh, Math.max(6, px * 0.7));
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgb(38,48,66)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ty = y + (bh - lines.length * lh) / 2 + lh / 2;
    const textMaxW = Math.max(16, bw - pad * 2);
    lines.forEach((line, i) => {
      drawBoardTextMarquee(ctx, line, x + bw / 2, ty + i * lh, textMaxW, lh, now, { speed: 42 * (this.dpr || 1) });
    });
    ctx.restore();
  }

  _drawOSD(ctx, now) {
    const o = this.osd;
    if (!o) return;
    if (now - o.t0 > o.dur) { this.osd = null; return; }
    const p = (now - o.t0) / o.dur;
    const alpha = p < 0.1 ? p / 0.1 : p > 0.75 ? (1 - p) / 0.25 : 1;
    let px = Math.round(clamp(30 * this.effectScale(), 12 * (this.dpr || 1), 22 * (this.dpr || 1)));
    const label = String(o.text == null ? '' : o.text);
    const maxW = Math.max(48, this.W - 12);
    const headTop = this.headroom + Math.round(this.headTopY * (this.petH / this.CH));
    const maxH = Math.max(36, headTop - 10);
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    if (o.kind === 'vol') {
      let padX = Math.max(10, Math.round(px * 0.75));
      ctx.font = `600 ${px}px ${FONT_STACK}`;
      while (px > 10 && ctx.measureText(label).width > maxW - padX * 2) {
        px--;
        padX = Math.max(10, Math.round(px * 0.75));
        ctx.font = `600 ${px}px ${FONT_STACK}`;
      }
      const tw = ctx.measureText(label).width;
      const barW = Math.max(40, this.W * 0.5);
      const w = Math.min(maxW, Math.max(tw + padX * 2, barW + padX * 2));
      const h = px * 3.2;
      const x = (this.W - w) / 2;
      const y = Math.max(4, headTop - h - 8);
      ctx.fillStyle = 'rgba(30,40,58,0.86)';
      this._roundRect(ctx, x, y, w, h, Math.min(h * 0.35, 16 * (this.dpr || 1)));
      ctx.fill();
      ctx.fillStyle = '#f2f6ff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + w / 2, y + h * 0.32, Math.max(16, w - padX * 2));
      const bx = x + padX, by = y + h * 0.62, bw = Math.max(16, w - padX * 2), bh = Math.max(4, px * 0.35);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      this._roundRect(ctx, bx, by, bw, bh, bh / 2);
      ctx.fill();
      ctx.fillStyle = '#8fd0ff';
      this._roundRect(ctx, bx, by, Math.max(bh, bw * clamp(o.pct / 100, 0, 1)), bh, bh / 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    let padX = 12, padY = 8, lh = 18, maxTextW = 28, lines = [label], maxLines = 1;
    for (;;) {
      ctx.font = `600 ${px}px ${FONT_STACK}`;
      padX = Math.max(10, Math.round(px * 0.75));
      padY = Math.max(6, Math.round(px * 0.45));
      lh = Math.round(px * 1.38);
      maxTextW = Math.max(28, maxW - padX * 2);
      lines = this._wrapText(ctx, label, maxTextW);
      maxLines = Math.max(1, Math.floor((maxH - padY * 2) / lh));
      if ((lines.length <= maxLines && lines.length * lh + padY * 2 <= maxH) || px <= 10) break;
      px--;
    }
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(last + '…').width > maxTextW) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = last + '…';
    }
    const tw = Math.max(...lines.map(l => ctx.measureText(l).width), 0);
    const w = Math.min(maxW, Math.max(tw + padX * 2, 48));
    const h = Math.round(lines.length * lh + padY * 2);
    const x = (this.W - w) / 2;
    const y = Math.max(4, headTop - h - 8);
    ctx.fillStyle = 'rgba(30,40,58,0.86)';
    this._roundRect(ctx, x, y, w, h, Math.min(h * 0.35, 16 * (this.dpr || 1)));
    ctx.fill();
    ctx.fillStyle = '#f2f6ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ty = y + (h - lines.length * lh) / 2 + lh / 2;
    const lineMaxW = Math.max(16, w - padX * 2);
    lines.forEach((line, i) => {
      ctx.fillText(line, x + w / 2, ty + i * lh, lineMaxW);
    });
    ctx.restore();
  }


}

export function attachEffects(EngineClass) {
  for (const name of Object.getOwnPropertyNames(EffectsMixin.prototype)) {
    if (name === 'constructor') continue;
    EngineClass.prototype[name] = EffectsMixin.prototype[name];
  }
}

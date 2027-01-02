// 在构建机 Chromium 中运行，调用与角色助手、桌宠相同的解码、眼框和变形代码。
import { BUILTIN_DAZHUANG, inferLegacyRefSize, normalizeManifest, resolveAssetUrls } from '/js/character.js';
import { loadMediaFrames } from '/js/anim_decoder.js';
import { autoBakeBlinkPatchesForSave } from '/js/calibrator/blink_bake.js';
import { Engine } from '/js/engine/engine.js';
import { DEFAULT_SIZE } from '/js/config.js';
import { normalizeRefCanvas, makeCanvas, releaseCanvas, sourceWidth, sourceHeight } from '/js/shared/math.js';
import { motionPhase, LOOP_STEPS } from '/js/shared/motion_plan.js';
import { drawMicroFxRegion, resolveFxTrigger, isMicroOverlayFxMode } from '/js/shared/micro_fx.js';
import { computeOpaqueBounds } from '/js/matting.js';
import { intersects } from '/js/engine/motion_bake.js';

async function media(spec, vid, act) {
  const frames = [];
  for (const [idx, frame] of act.frames.entries()) {
    const ov = act.skinOverrides?.[vid];
    const pose = idx ? ov?.frames?.[idx] : ov;
    const file = pose?.file || frame.file;
    const urls = resolveAssetUrls(spec, vid, file);
    const data = await loadMediaFrames(urls, file, { staticOnly: !!spec.builtin });
    for (const { source } of data.frames) {
      const ref = inferLegacyRefSize(file, sourceWidth(source), sourceHeight(source), frame, pose);
      frames.push({ relFile: file, source: normalizeRefCanvas(source, ref) });
    }
  }
  return frames;
}

async function bakeBlinks(spec, vid) {
  const files = new Map();
  for (const act of spec.actions) {
    const blink = act.skinOverrides?.[vid]?.blink;
    if (blink) delete blink.bakedPatches;
  }
  const stats = await autoBakeBlinkPatchesForSave({
    spec, variantIds: [vid], pendingRawBlobsMap: files, getActionMediaFn: media,
    resolveDiskRelPathFn: (_, __, file) => file,
    encodePatchCanvasFn: async c => ({ ext: 'webp', bytes: c.toDataURL().split(',')[1] })
  });
  if (stats.skipped) throw Error('Skipped blink frames: ' + JSON.stringify(stats));
  const blinks = {};
  for (const act of spec.actions) {
    const patches = act.skinOverrides?.[vid]?.blink?.bakedPatches;
    if (!patches) continue;
    blinks[act.id] = patches;
    for (const p of patches) {
      if (!p) continue;
      for (const g of p.groups || [p]) {
        const bytes = files.get(g.file);
        g.file = 'factory_' + g.file;
        await window.saveSheet(g.file, bytes);
      }
    }
  }
  return blinks;
}

// 只保留变化区。睁眼/中性帧复用原图，往返相同位置只写一次。
function warpSheet(e, frame, base, r, index, g) {
  const { aw: w, ah: h, ax0: x, ay0: y } = g;
  const sheet = makeCanvas(w * 6, h * 5);
  const ctx = sheet.getContext('2d');
  const period = Math.max(0.3, Number(r.period ?? base.period) || 3);
  let n = 0;
  for (let k = 1; k < LOOP_STEPS; k++) {
    if (motionPhase(k, LOOP_STEPS) !== k) continue;
    const tile = e._microMotionOne(k * period / LOOP_STEPS, base, frame, index < 0 ? null : r, index, true);
    const ox = (n % 6) * w, oy = Math.floor(n / 6) * h;
    if (tile) ctx.drawImage(tile, ox, oy);
    else if (r.mode === 'scratch') ctx.drawImage(e.stage, x, y, w, h, ox, oy, w, h);
    else throw Error('Empty motion tile: ' + e.act);
    n++;
  }
  if (n !== 30) throw Error('Unexpected phase count');
  return { sheet, x, y, w, h };
}

// 把整段循环始终透明的行、列裁掉。音符分散在头部两侧，按块紧排后
// 可复用相同的 60 格寻址，只额外记录各块相对原画布的位置。
function compactNotes(tile) {
  const { sheet, w, h, x, y } = tile;
  const mask = makeCanvas(w,h);
  const ctx = mask.getContext('2d');
  for (let k = 0; k < LOOP_STEPS; k++) {
    ctx.drawImage(sheet, k%6*w, Math.floor(k/6)*h, w,h, 0,0,w,h);
  }
  const pixels = ctx.getImageData(0,0,w,h).data;
  releaseCanvas(mask);
  const pieces = [];
  function split(left, top, right, bottom) {
    let x0 = right, x1 = left, y0 = bottom, y1 = top;
    const cols = [], rows = [];
    for (let j = top; j < bottom; j++) {
      for (let i = left; i < right; i++) {
        if (!pixels[(j*w+i)*4+3]) continue;
        cols[i] = rows[j] = true;
        x0 = Math.min(x0,i); x1 = Math.max(x1,i+1);
        y0 = Math.min(y0,j); y1 = Math.max(y1,j+1);
      }
    }
    if (x0 >= x1 || y0 >= y1) return;
    for (let i = x0; i < x1-1; i++) {
      if (!cols[i] && !cols[i+1]) {
        split(x0,y0,i,y1); split(i+2,y0,x1,y1); return;
      }
    }
    for (let j = y0; j < y1-1; j++) {
      if (!rows[j] && !rows[j+1]) {
        split(x0,y0,x1,j); split(x0,j+2,x1,y1); return;
      }
    }
    pieces.push([x0,y0,x1-x0,y1-y0]);
  }
  split(0,0,w,h);
  if (!pieces.length || pieces.length > 12) return tile;
  const width = pieces.reduce((n,p) => n+p[2],0);
  const height = Math.max(...pieces.map(p=>p[3]));
  if (width * height >= w * h) return tile;
  const packed = makeCanvas(width*6,height*10);
  const dst = packed.getContext('2d');
  for (let k = 0; k < LOOP_STEPS; k++) {
    const col = k%6, row = Math.floor(k/6);
    let offset = 0;
    for (const [dx,dy,pw,ph] of pieces) {
      dst.drawImage(sheet,col*w+dx,row*h+dy,pw,ph,col*width+offset,row*height,pw,ph);
      offset += pw;
    }
  }
  releaseCanvas(sheet);
  return { sheet:packed, x,y, w:width, h:height, pieces };
}

function overlaySheet(e, frame, r) {
  const { W, petH, H, headroom } = e;
  const box = e._mapImageNormBox(e.act, frame.idx, r.box, true);
  const rect = { x: box[0]*W, y: headroom+box[1]*petH, w: (box[2]-box[0])*W, h: (box[3]-box[1])*petH };
  const tmp = makeCanvas(W, H);
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  const period = Number(r.period) || 2.4;
  const draw = k => {
    ctx.clearRect(0, 0, W, H);
    drawMicroFxRegion(ctx, r, rect, k * period / LOOP_STEPS, { density: 1 });
  };
  let x = W, y = H, right = 0, bottom = 0;
  for (let k = 0; k < LOOP_STEPS; k++) {
    draw(k);
    const b = computeOpaqueBounds(ctx.getImageData(0, 0, W, H), 0);
    if (b.empty) continue;
    x = Math.min(x,b.minX); y = Math.min(y,b.minY);
    right = Math.max(right,b.maxX+1); bottom = Math.max(bottom,b.maxY+1);
  }
  if (right <= x || bottom <= y) { releaseCanvas(tmp); return null; }
  const w = right-x, h = bottom-y;
  const sheet = makeCanvas(w * 6,h * 10);
  const out = sheet.getContext('2d');
  for (let k = 0; k < LOOP_STEPS; k++) {
    draw(k);
    out.drawImage(tmp,x,y,w,h,k%6*w,Math.floor(k/6)*h,w,h);
  }
  releaseCanvas(tmp);
  return { sheet, x, y: y-headroom, w, h };
}

export async function generate({ vid, pack, density }) {
  const isBuiltin = pack === 'src/assets';
  const spec = isBuiltin ? BUILTIN_DAZHUANG : normalizeManifest(
    await (await fetch('/' + pack + '/character.json')).json(), { baseUrl: '/' + pack });
  const e = new Engine(document.createElement('canvas'));
  e.winScale = density;
  await e.load(spec, vid, { targetSize: DEFAULT_SIZE });
  clearTimeout(e._packTimer);
  if (e.loadReport.missingFrames.length) throw Error(JSON.stringify(e.loadReport));
  e.baking = true;
  e.bakePixelLimit = Infinity;
  const actions = {};
  for (const [id, frames] of e.actionFrames) {
    e.act = id;
    const meta = e.getActionMeta(id);
    for (const f of frames) {
      const cfg = e._effMicroCfg(meta, meta.effects?.microMotion, f.idx);
      if (!cfg || cfg.enabled === false || meta.effects?.legSwing) continue;
      const regions = cfg.regions?.length ? cfg.regions : [cfg];
      const previous = [];
      e.stageCtx.clearRect(0, 0, e.W, e.petH);
      e.stageCtx.drawImage(e._sc(id+'#'+f.idx, f.canvas), 0, 0);
      for (const [i,r] of regions.entries()) {
        if (!r || r.enabled === false || !Array.isArray(r.box)) continue;
        const region = cfg.regions?.length ? i : -1;
        let tile;
        const overlay = isMicroOverlayFxMode(r.mode);
        if (overlay) {
          if (r.mode === 'board' || r.mode === 'ghost' ||
             (resolveFxTrigger(r) !== 'always' && !(r.mode === 'zzz' && !r.trigger))) continue;
          tile = overlaySheet(e, f, r);
          if (tile && r.mode === 'notes') tile = compactNotes(tile);
        } else {
          const g = e._microGeometry({ ...cfg, ...r }, f.idx);
          if (!g) continue;
          const overlap = previous.some(b => intersects(g,b));
          previous.push(g);
          if (overlap || e._touchesBlush(g, meta.effects?.blush) || (r.mode === 'scratch' && resolveFxTrigger(r) !== 'always')) continue;
          tile = warpSheet(e, f, cfg, r, region, g);
        }
        if (!tile) continue;
        const { sheet, x,y,w,h } = tile;
        const file = await window.saveSheet('motion',sheet.toDataURL().split(',')[1]);
        (actions[id] ??= []).push({ file, frame: f.idx, region, mode: r.mode, x,y,w,h, overlay, pieces: tile.pieces });
        releaseCanvas(sheet);
        e._clearCache(e.microCache);
      }
    }
  }
  e._releaseCompiledFrames();
  const blinks = density === 1 ? await bakeBlinks(spec, vid) : {};
  return { width:e.W, height:e.petH, actions, blinks };
}

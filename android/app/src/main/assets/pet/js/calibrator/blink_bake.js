// 角色助手：无 DOM 副作用的局部闭眼贴片自动烘焙纯模块
// （支持增量签名缓存、多眼组独立贴片与旧贴片自动清理）
import { EYE_FIXED, EYE_FIXED_BY_SKIN } from '../config.js';
import {
  REFINED_BLINK_POSES,
  groupEyeBoxes,
  computeBlinkBakeSignature,
  bakeClosedPatchCanvas,
  bakeClosedGroupPatches
} from '../eyes.js';
import { sourceToCanvas } from '../matting.js';
import { normBoxes, releaseCanvas } from '../shared/math.js';

function safePatchStem(actId) {
  return String(actId || 'act').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function collectActionBlinkPatchFiles(blink) {
  const files = [];
  if (!blink || !Array.isArray(blink.bakedPatches)) return files;
  for (const entry of blink.bakedPatches) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.file === 'string' && entry.file.trim()) {
      files.push(entry.file.trim());
    }
    if (Array.isArray(entry.groups)) {
      for (const g of entry.groups) {
        if (g && typeof g.file === 'string' && g.file.trim()) {
          files.push(g.file.trim());
        }
      }
    }
  }
  return files;
}

export function resolveBlinkCfgForVariant(spec, act, variantId) {
  if (!act) return {};
  const ov = (act.skinOverrides && act.skinOverrides[variantId]) || null;
  if (ov && ov.blink && typeof ov.blink === 'object') {
    return { ...(act.blink || {}), ...ov.blink };
  }
  const firstVariantId = spec && Array.isArray(spec.variants) && spec.variants[0]
    ? spec.variants[0].id : null;
  const isLegacyShared = !!act.legacyVariantId
    || (!!act.userEdited && !Object.values(act.skinOverrides || {}).some(o => o && o.userEdited));
  const legacyVar = act.legacyVariantId || firstVariantId;
  if (spec && spec.builtin && spec.id === 'dazhuang' && isLegacyShared && variantId !== legacyVar) {
    const b = act.blink || {};
    return { mode: b.mode === 'frame' ? 'frame' : 'auto', frameKeys: b.frameKeys, closedFile: b.closedFile };
  }
  return act.blink || {};
}

export function resolveEyeBoxesForVariant(spec, act, variantId, idx, source, normBoxesFn = normBoxes) {
  if (!act) return null;
  const ov = (act.skinOverrides && act.skinOverrides[variantId]) || null;
  const ovBlink = ov && ov.blink && typeof ov.blink === 'object' ? ov.blink : null;
  if (ovBlink && (ovBlink.mode === 'off' || ovBlink.mode === 'none')) return null;

  const mapRef = boxes => (Array.isArray(boxes) && boxes.length
    ? { boxes: normBoxesFn(source, boxes), fixed: true }
    : null);

  if (ovBlink && ovBlink.userEdited) {
    if (Array.isArray(ovBlink.eyeFixedList)) {
      const b = ovBlink.eyeFixedList[idx] || null;
      return Array.isArray(b) && b.length ? { boxes: b, fixed: true } : null;
    }
    if (Array.isArray(ovBlink.eyeFixed)) {
      return ovBlink.eyeFixed.length ? { boxes: ovBlink.eyeFixed, fixed: true } : null;
    }
  } else if (ovBlink) {
    if (Array.isArray(ovBlink.eyeFixedList)) {
      const b = ovBlink.eyeFixedList[idx] || null;
      return mapRef(b);
    }
    if (Array.isArray(ovBlink.eyeFixed)) return mapRef(ovBlink.eyeFixed);
  }

  const firstVariantId = spec && Array.isArray(spec.variants) && spec.variants[0]
    ? spec.variants[0].id : null;
  const isLegacyShared = !!act.legacyVariantId
    || (!!act.userEdited && !Object.values(act.skinOverrides || {}).some(o => o && o.userEdited));
  const legacyApplies = !isLegacyShared || variantId === (act.legacyVariantId || firstVariantId);

  const fk = (act.blink && Array.isArray(act.blink.frameKeys)) ? act.blink.frameKeys[idx] : act.id;
  const table = (spec && spec.builtin && spec.id === 'dazhuang' && fk && EYE_FIXED_BY_SKIN[fk])
    ? EYE_FIXED_BY_SKIN[fk][variantId] : null;
  if (!legacyApplies) return mapRef(table || (fk ? EYE_FIXED[fk] : null) || null);
  if (table && !isLegacyShared) return mapRef(table);
  if (!act.blink || act.blink.mode === 'off' || act.blink.mode === 'none') return null;
  if (Array.isArray(act.blink.eyeFixedList) && act.blink.eyeFixedList[idx]) {
    return mapRef(act.blink.eyeFixedList[idx]);
  }
  if (Array.isArray(act.blink.eyeFixed) && act.blink.eyeFixed.length) {
    return mapRef(act.blink.eyeFixed);
  }

  const rawCoarse = Array.isArray(act.blink.eyeCoarseList)
    ? act.blink.eyeCoarseList[idx]
    : (idx === 0 ? act.blink.eyeCoarse : null);
  if (Array.isArray(rawCoarse) && rawCoarse.length) {
    return { boxes: normBoxesFn(source, rawCoarse), fixed: false };
  }
  return null;
}

function entryFilesOf(entry) {
  const out = [];
  if (!entry || typeof entry !== 'object') return out;
  if (typeof entry.file === 'string' && entry.file.trim()) out.push(entry.file.trim());
  if (Array.isArray(entry.groups)) {
    for (const g of entry.groups) {
      if (g && typeof g.file === 'string' && g.file.trim()) out.push(g.file.trim());
    }
  }
  return out;
}

/**
 * 触发保存或导出 ZIP 时自动为指定皮肤烘焙局部闭眼贴片（WebP）。
 * - 增量缓存：通过签名 sig 跳过未变动的动作帧，几乎零额外耗时；
 * - 变更失效：眼框/分组/素材图改动后自动重烘焙，并把废弃的旧贴片加入 pendingDeleteAssetsSet；
 * - 关闭清理：blink.mode 切换为 off/none/frame 时自动移除 bakedPatches 并清理旧贴片。
 */
export async function autoBakeBlinkPatchesForSave({
  spec,
  variantIds = null,
  getActionMediaFn,
  encodePatchCanvasFn,
  editedAssetsMap,
  pendingRawBlobsMap,
  pendingDeleteAssetsSet,
  resolveDiskRelPathFn,
  assetKeyFn = (vid, rel) => `${vid}::${rel}`,
  normBoxesFn = normBoxes,
  bakeSingleFn = bakeClosedPatchCanvas,
  bakeGroupsFn = bakeClosedGroupPatches
} = {}) {
  const stats = { baked: 0, reused: 0, cleared: 0, skipped: 0 };
  if (!spec || !Array.isArray(spec.actions)
    || typeof getActionMediaFn !== 'function'
    || typeof encodePatchCanvasFn !== 'function'
    || typeof resolveDiskRelPathFn !== 'function') {
    return stats;
  }
  const editedMap = editedAssetsMap || new Map();
  const pendingBlobs = pendingRawBlobsMap || new Map();
  const pendingDeletes = pendingDeleteAssetsSet || new Set();

  const targetVids = Array.isArray(variantIds) && variantIds.length
    ? variantIds
    : [(spec.variants && spec.variants[0] && spec.variants[0].id) || 'default'];

  const assetAlreadyAvailable = (vid, relFile) => {
    const diskRel = resolveDiskRelPathFn(spec, vid, relFile);
    if (pendingDeletes.has(diskRel)) return false;
    if (pendingBlobs.has(diskRel)) return true;
    if (spec.rawFileMap instanceof Map && (spec.rawFileMap.has(diskRel) || spec.rawFileMap.has(relFile))) return true;
    return !!(spec.installed || spec.builtin);
  };

  for (const vid of targetVids) {
    for (const act of spec.actions) {
      if (!act || !Array.isArray(act.frames) || !act.frames.length) continue;
      const ov = (act.skinOverrides && act.skinOverrides[vid]) || null;
      const prevBaked = (ov && ov.blink && Array.isArray(ov.blink.bakedPatches))
        ? ov.blink.bakedPatches
        : null;
      const prevFiles = new Set(collectActionBlinkPatchFiles(ov && ov.blink));

      const bl = resolveBlinkCfgForVariant(spec, act, vid);
      if (bl.mode !== 'auto') {
        if (prevBaked) {
          delete ov.blink.bakedPatches;
          stats.cleared++;
        }
        for (const f of prevFiles) {
          const dRel = resolveDiskRelPathFn(spec, vid, f);
          pendingBlobs.delete(dRel);
          pendingDeletes.add(dRel);
        }
        continue;
      }

      let media = null;
      try {
        media = await getActionMediaFn(spec, vid, act, false);
      } catch (_) {
        media = null;
      }
      if (!Array.isArray(media) || !media.length) {
        stats.skipped++;
        continue;
      }

      const ovBlink0 = ov && ov.blink;
      const perFrame = media.length > 1
        || (act.blink && Array.isArray(act.blink.eyeCoarseList))
        || (act.blink && Array.isArray(act.blink.eyeFixedList))
        || (ovBlink0 && Array.isArray(ovBlink0.eyeFixedList))
        || (act.blink && Array.isArray(act.blink.frameKeys) && media.length > 1);
      const idxs = perFrame ? media.map((_, i) => i) : [0];

      const nextBaked = new Array(media.length).fill(null);
      const nextFiles = new Set();

      for (const idx of idxs) {
        const mf = media[idx];
        if (!mf || !mf.source) continue;
        const srcCanvas = sourceToCanvas(mf.source);
        if (!srcCanvas || !(srcCanvas.width > 0) || !(srcCanvas.height > 0)) continue;
        const isClonedCanvas = srcCanvas !== mf.source;

        try {
          const iw = srcCanvas.width;
          const ih = srcCanvas.height;
          const boxInfo = resolveEyeBoxesForVariant(spec, act, vid, idx, mf.source, normBoxesFn);
          const key = perFrame ? `${act.id}#${idx}` : act.id;
          const refined = REFINED_BLINK_POSES.has(key);
          const edited = editedMap.get(assetKeyFn(vid, mf.relFile));
          const editedStamp = edited ? await editFingerprint(edited, srcCanvas) : 0;
          const sig = computeBlinkBakeSignature({
            frameFile: mf.relFile || '',
            iw,
            ih,
            boxes: boxInfo ? boxInfo.boxes : null,
            fixed: !!(boxInfo && boxInfo.fixed),
            refined,
            editedStamp
          });

          const prevEntry = prevBaked && prevBaked[idx];
          if (prevEntry && prevEntry.sig === sig) {
            const pFiles = entryFilesOf(prevEntry);
            if (pFiles.length && pFiles.every(f => assetAlreadyAvailable(vid, f))) {
              nextBaked[idx] = prevEntry;
              for (const f of pFiles) nextFiles.add(f);
              stats.reused++;
              continue;
            }
          }

          const groups = (boxInfo && boxInfo.fixed) ? groupEyeBoxes(boxInfo.boxes) : [];
          const stem = safePatchStem(act.id);

          if (groups.length >= 2) {
            const bakedGroups = bakeGroupsFn(srcCanvas, boxInfo.boxes, true, refined);
            if (Array.isArray(bakedGroups) && bakedGroups.length >= 2) {
              const groupEntries = [];
              for (const bg of bakedGroups) {
                try {
                  const encoded = await encodePatchCanvasFn(bg.canvas, 0.92);
                  if (encoded && encoded.bytes && encoded.bytes.length) {
                    const ext = encoded.ext || 'webp';
                    const file = `blink_patch_${stem}_${idx}_g${bg.group}.${ext}`;
                    const diskRel = resolveDiskRelPathFn(spec, vid, file);
                    pendingBlobs.set(diskRel, encoded.bytes);
                    pendingDeletes.delete(diskRel);
                    nextFiles.add(file);
                    groupEntries.push({
                      group: bg.group,
                      file,
                      x: bg.x,
                      y: bg.y,
                      w: bg.w,
                      h: bg.h
                    });
                  }
                } finally {
                  releaseCanvas(bg.canvas);
                }
              }
              if (groupEntries.length >= 2) {
                nextBaked[idx] = { sig, iw, ih, groups: groupEntries };
                stats.baked++;
              }
            }
          } else {
            const baked = bakeSingleFn(
              srcCanvas,
              boxInfo ? boxInfo.boxes : null,
              !!(boxInfo && boxInfo.fixed),
              refined
            );
            if (baked && baked.canvas) {
              try {
                const encoded = await encodePatchCanvasFn(baked.canvas, 0.92);
                if (encoded && encoded.bytes && encoded.bytes.length) {
                  const ext = encoded.ext || 'webp';
                  const file = `blink_patch_${stem}_${idx}.${ext}`;
                  const diskRel = resolveDiskRelPathFn(spec, vid, file);
                  pendingBlobs.set(diskRel, encoded.bytes);
                  pendingDeletes.delete(diskRel);
                  nextFiles.add(file);
                  nextBaked[idx] = {
                    sig,
                    iw,
                    ih,
                    file,
                    x: baked.x,
                    y: baked.y,
                    w: baked.w,
                    h: baked.h
                  };
                  stats.baked++;
                }
              } finally {
                releaseCanvas(baked.canvas);
              }
            }
          }
        } catch (_) {
          // 单帧烘焙失败时保留运行时自动合成兜底，不阻塞保存流程
          stats.skipped++;
        } finally {
          if (isClonedCanvas) releaseCanvas(srcCanvas);
        }
      }

      if (nextBaked.some(Boolean)) {
        if (!act.skinOverrides || typeof act.skinOverrides !== 'object') act.skinOverrides = {};
        if (!act.skinOverrides[vid] || typeof act.skinOverrides[vid] !== 'object') act.skinOverrides[vid] = {};
        if (!act.skinOverrides[vid].blink || typeof act.skinOverrides[vid].blink !== 'object') {
          act.skinOverrides[vid].blink = {};
        }
        act.skinOverrides[vid].blink.bakedPatches = nextBaked;
      } else if (ov && ov.blink && ov.blink.bakedPatches) {
        delete ov.blink.bakedPatches;
        stats.cleared++;
      }

      for (const oldFile of prevFiles) {
        if (!nextFiles.has(oldFile)) {
          const dRel = resolveDiskRelPathFn(spec, vid, oldFile);
          pendingBlobs.delete(dRel);
          pendingDeletes.add(dRel);
        }
      }
    }
  }

  return stats;
}

// 同尺寸同字节数也可能是不同的图。未编码的抠图直接对当前像素取摘要。
async function editFingerprint(edited, canvas) {
  if (edited.bakeStamp) return edited.bakeStamp;
  const bytes = edited.pngBytes?.length ? new Uint8Array(edited.pngBytes) : canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  if (!globalThis.crypto?.subtle) {
    // 非安全上下文只用于检测素材变化，仍让未修改的贴片命中缓存。
    let stamp = 2166136261;
    for (const b of bytes) stamp = Math.imul(stamp ^ b, 16777619);
    return 'local-' + (stamp >>> 0);
  }
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

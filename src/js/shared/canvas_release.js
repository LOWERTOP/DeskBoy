// 显式释放 canvas GPU 后备：仅断开 JS 引用要等 GC，Chromium 的 GPU 纹理
// 会滞留（换肤后任务管理器 GPU/内存不立即回落）。把 width/height 置 0
// 立即释放后备存储。同一 canvas 可能被多处引用（sprites 与 actionFrames
// 首帧是同一对象），用 Set 去重；调用方须保证不释放仍在用的 canvas。

export function releaseCanvas(c, seen = new Set()) {
  if (!c || typeof c !== 'object' || seen.has(c)) return 0;
  seen.add(c);
  const bytes = (Number(c.width) || 0) * (Number(c.height) || 0) * 4;
  try { c.width = 0; } catch (_) {}
  try { c.height = 0; } catch (_) {}
  return bytes;
}

// 释放一组 canvas，返回名义释放字节数（w*h*4，透明区物理占用更低）
export function releaseCanvases(list, seen = new Set()) {
  let total = 0;
  for (const c of list || []) total += releaseCanvas(c, seen);
  return total;
}

// 收集一个角色的全部编译帧 canvas（帧/闭眼帧/闭眼分组）
export function collectActionFrameCanvases(actionFrames) {
  const out = [];
  if (!actionFrames || typeof actionFrames.values !== 'function') return out;
  for (const frames of actionFrames.values()) {
    for (const f of frames || []) {
      if (!f) continue;
      out.push(f.canvas, f.closedCanvas);
      for (const g of f.closedGroups || []) out.push(g && g.canvas);
    }
  }
  return out.filter(Boolean);
}

// LRU 缓存条目自有 canvas 字段（scaleCache.c / microCache.tile），
// src 是精灵帧本身不属于缓存，绝不能在这里释放
export function releaseCacheEntry(entry, seen = new Set()) {
  if (!entry || typeof entry !== 'object') return 0;
  return releaseCanvases([entry.c, entry.tile, entry.canvas], seen);
}

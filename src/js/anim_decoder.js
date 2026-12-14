// 动图与静图统一加载器：支持 PNG / JPG / 静态 WebP 以及动态 GIF / WebP 多帧解码

const ANIM_EXT_MIME = {
  gif: 'image/gif',
  webp: 'image/webp',
  apng: 'image/apng'
};

function extOf(nameOrUrl) {
  const clean = String(nameOrUrl || '').split(/[?#]/)[0];
  const m = clean.match(/\.([a-zA-Z0-9]+)$/);
  return m ? m[1].toLowerCase() : '';
}

function makeFrameCanvas(src, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  const cx = c.getContext('2d');
  cx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

function loadImageElement(url) {
  return new Promise(resolve => {
    const img = new Image();
    try {
      const resolved = new URL(url, location.href);
      if (resolved.protocol !== 'file:' && resolved.origin !== location.origin) {
        img.crossOrigin = 'anonymous';
      }
    } catch (_) { /* 忽略非法 URL */ }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * 解码单个 Blob（用于浏览器内本地选文件 / 解压 ZIP）
 */
export async function decodeBlobMedia(blob, fileName = '') {
  const mime = (blob && blob.type && blob.type !== 'application/octet-stream')
    ? blob.type
    : (ANIM_EXT_MIME[extOf(fileName)] || '');
  if (mime && typeof ImageDecoder !== 'undefined' && (mime === 'image/gif' || mime === 'image/webp' || mime === 'image/apng')) {
    try {
      const supported = await ImageDecoder.isTypeSupported(mime);
      if (supported) {
        const buf = await blob.arrayBuffer();
        const decoder = new ImageDecoder({ data: buf, type: mime });
        await decoder.tracks.ready;
        const track = decoder.tracks.selectedTrack;
        const count = track ? track.frameCount : 0;
        if (count > 1) {
          const frames = [];
          let w = 0, h = 0;
          for (let i = 0; i < count; i++) {
            const res = await decoder.decode({ frameIndex: i });
            const vf = res.image;
            const fw = vf.displayWidth || vf.codedWidth;
            const fh = vf.displayHeight || vf.codedHeight;
            w = w || fw;
            h = h || fh;
            const canvas = makeFrameCanvas(vf, fw, fh);
            const dur = Math.max(0.02, (vf.duration || 100000) / 1e6);
            vf.close();
            frames.push({ source: canvas, dur });
          }
          decoder.close();
          if (frames.length) {
            return { animated: true, mime, width: w, height: h, frames };
          }
        } else {
          decoder.close();
        }
      }
    } catch (_) {
      // 回退到常规 Image 解码
    }
  }

  const objUrl = URL.createObjectURL(blob);
  const img = await loadImageElement(objUrl);
  if (!img) {
    URL.revokeObjectURL(objUrl);
    return null;
  }
  const canvas = makeFrameCanvas(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
  URL.revokeObjectURL(objUrl);
  return {
    animated: false,
    mime: mime || 'image/png',
    width: canvas.width,
    height: canvas.height,
    frames: [{ source: canvas, dur: null }]
  };
}

/**
 * 按候选 URL 列表依次尝试加载图片或动态 GIF/WebP。
 * 返回 { animated, width, height, url, frames: [{ source, dur }] } 或 null。
 */
export async function loadMediaFrames(urls, hintName = '', opts = {}) {
  const list = Array.isArray(urls) ? urls.filter(Boolean) : [urls].filter(Boolean);
  const staticOnly = !!(opts && opts.staticOnly);
  for (const url of list) {
    const ext = extOf(url) || extOf(hintName);
    const animMime = ANIM_EXT_MIME[ext];
    // 只有对 .gif / .webp / .apng 且支持 ImageDecoder（且非静态资源）时尝试 fetch 多帧解码
    if (!staticOnly && animMime && typeof ImageDecoder !== 'undefined' && !url.startsWith('file:')) {
      try {
        const resp = await fetch(url);
        if (resp.ok) {
          const blob = await resp.blob();
          const decoded = await decodeBlobMedia(blob, hintName || url);
          if (decoded) {
            return { ...decoded, url };
          }
        }
      } catch (_) {
        // fetch 或解码失败时继续尝试普通 Image 回退
      }
    }
    const img = await loadImageElement(url);
    if (img) {
      return {
        animated: false,
        mime: animMime || 'image/png',
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        url,
        frames: [{ source: img, dur: null }]
      };
    }
  }
  return null;
}

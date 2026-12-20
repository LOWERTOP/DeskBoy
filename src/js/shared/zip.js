// 浏览器零依赖 ZIP 解压工具（支持 STORE / DEFLATE，带路径遍历与容量安全上限）

export async function inflateRawBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前环境不支持 DecompressionStream，无法解压 DEFLATE ZIP');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function parseZipBlob(blob) {
  if (blob.size > 256 * 1024 * 1024) throw new Error('ZIP 文件过大（上限 256MB）');
  const buf = await blob.arrayBuffer();
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let eocd = -1;
  const minOff = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOff; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('无效的 ZIP 文件（未找到中央目录）');
  const totalEntries = view.getUint16(eocd + 10, true);
  if (totalEntries > 4096) throw new Error('ZIP 条目过多（上限 4096）');
  const cdOffset = view.getUint32(eocd + 16, true);
  const utf8Dec = new TextDecoder('utf-8');
  const entries = [];
  const seenPaths = new Set();
  let totalOut = 0;
  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const lfhOff = view.getUint32(ptr + 42, true);
    const rawSize = view.getUint32(ptr + 24, true);
    const name = utf8Dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen)).replace(/\\/g, '/');
    ptr += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || name.includes('..')) continue;
    const lowName = name.toLowerCase();
    if (seenPaths.has(lowName)) throw new Error('ZIP 含重复路径：' + name);
    seenPaths.add(lowName);
    if (rawSize > 64 * 1024 * 1024) throw new Error('ZIP 单文件过大：' + name);
    totalOut += rawSize;
    if (totalOut > 512 * 1024 * 1024) throw new Error('ZIP 解压总量过大（上限 512MB）');
    if (view.getUint32(lfhOff, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(lfhOff + 26, true);
    const lExtraLen = view.getUint16(lfhOff + 28, true);
    const dataStart = lfhOff + 30 + lNameLen + lExtraLen;
    const compData = bytes.subarray(dataStart, dataStart + compSize);
    let rawData;
    if (method === 0) rawData = compData;
    else if (method === 8) rawData = await inflateRawBytes(compData);
    else continue;
    entries.push({ path: name, data: rawData });
  }
  return entries;
}

export function unwrapTopFolder(paths) {
  if (paths.some(p => p.path === 'character.json')) return paths;
  const tops = new Set(paths.map(p => p.path.split('/')[0]).filter(Boolean));
  if (tops.size === 1) {
    const prefix = Array.from(tops)[0] + '/';
    if (paths.every(p => p.path.startsWith(prefix))) {
      return paths.map(p => ({ ...p, path: p.path.slice(prefix.length) }));
    }
  }
  return paths;
}

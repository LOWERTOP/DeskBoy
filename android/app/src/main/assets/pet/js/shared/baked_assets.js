// 兼容单眼组和多组角色包，空槽位没有贴片文件。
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

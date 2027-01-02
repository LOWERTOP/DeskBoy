// 导入失败友好提示（kaiwen 2026-12-31）：皮肤包/物件 zip 导入失败给
// 中文分类说明+怎么处理，不把原始报错代码弹给用户。纯函数供面板与测试共用。

const RULES = [
  [/character\.json|manifest|missing.*json|no such file|not found/i,
    '这个包里找不到 character.json，可能不是大壮皮肤包，或者打包时漏了文件。请确认选的是完整的皮肤包 zip 再试。'],
  [/too large|file size|exceed|quota|413|过大|超过/i,
    '文件太大了，超出了导入上限。请压缩图片或拆小一点再导入。'],
  [/version|incompatible|unsupported|版本/i,
    '这个包的版本和当前大壮不兼容。请更新大壮到最新版，或换一个对应版本的包再试。'],
  [/zip|archive|corrupt|invalid.*format|unexpected end|central directory|损坏/i,
    '文件像是损坏了，或者不是 zip 格式。请重新下载一遍，确认下载完整后再导入。'],
  [/permission|denied|access|权限/i,
    '没有权限读取这个文件。请把文件复制到桌面或下载文件夹里再导入。'],
  [/network|fetch|http|timeout|连接|网络/i,
    '网络没连上，下载导入包失败。请检查网络后重试。'],
  [/traversal|\.\.|path/i,
    '这个包里有不安全的文件路径，已拒绝导入。请换一个来源可靠的包。'],
];

/** 原始错误 -> 友好中文提示（分类匹配不到给通用说明，不透传原始报错）。 */
export function friendlyImportError(err, what = '皮肤包') {
  const raw = String((err && err.message) || err || '');
  for (const [re, msg] of RULES) if (re.test(raw)) return msg;
  return `${what}导入失败，文件可能不完整或格式不对。请确认选的是完整的 zip 包，重新下载后再试一次。`;
}

/** 物件 zip 条目分类码 -> 友好说明。 */
export function friendlyFeedZipError(code) {
  switch (code) {
    case 'traversal': return '包里有不安全的文件路径，已拒绝。请换一个来源可靠的物件包。';
    case 'too-large': return '有图片太大了（单张上限 4MB），请压缩后再导入。';
    case 'unknown-name': return '没认出约定文件名的图片。物件图请按 cake.png、bone.png、jelly.png、chips.png、chocolate.png、gum.png、lollipop.png 命名。';
    case 'not-zip': return '这不是 zip 文件，或者文件损坏了。请重新下载完整的物件包再试。';
    case 'zip-too-large': return '物件包太大了（上限 20MB），请压缩图片后再导入。';
    default: return '物件包导入失败，文件可能不完整。请重新下载后再试一次。';
  }
}

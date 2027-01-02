// 共享测试 harness（stash32）：ok/eq/read/rd + 断言计数，替代各 test_*.mjs 样板。
// 本文件不是测试，不进 package.json test 链。
// read/rd 路径口径与旧样板一致：'../x' 相对 scripts/，其余相对仓库根。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
export const root = path.join(scriptsDir, '..');

export function harness() {
  let n = 0;
  const read = p => fs.readFileSync(
    p.startsWith('../') || p.startsWith('./') ? path.join(scriptsDir, p) : path.join(root, p),
    'utf8').replace(/\r\n/g, '\n');
  return {
    ok: (c, m) => { assert.ok(c, m); n++; },
    okName: (name, c) => { assert.ok(c, name); n++; },
    eq: (a, b, m) => { assert.strictEqual(a, b, m); n++; },
    deepEq: (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; },
    read,
    rd: read,
    bump: (k = 1) => { n += k; },
    count: () => n,
  };
}

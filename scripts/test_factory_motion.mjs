import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { motionPhase } from '../src/js/shared/motion_plan.js';
import { collectCharacterAssetPaths } from '../src/js/shared/remote_import.js';
import { selectFactorySheets, warpCell, drawFactoryCell, releaseFactoryMotion } from '../src/js/engine/factory_motion.js';

globalThis.window = {};
const { BUILTIN_DAZHUANG } = await import('../src/js/character.js');
for (const steps of [30,60]) {
  const cells = new Set();
  for (let i = 0; i < steps; i++) {
    const idx = motionPhase(i,steps) * 60 / steps;
    const cell = warpCell(idx);
    if (!idx) assert.equal(cell,-1);
    else { assert.ok(cell >= 0 && cell < 30); cells.add(cell); }
  }
  assert.equal(cells.size,steps === 60 ? 30 : 14);
}

function readWebpSize(b) {
  assert.equal(b.toString('ascii', 0, 4), 'RIFF');
  assert.equal(b.toString('ascii', 8, 12), 'WEBP');
  const chunk = b.toString('ascii', 12, 16);
  if (chunk === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return [(bits & 16383) + 1, ((bits >>> 14) & 16383) + 1, chunk];
  }
  if (chunk === 'VP8X') {
    const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
    const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
    return [w, h, chunk];
  }
  if (chunk === 'VP8 ') {
    const w = b.readUInt16LE(26) & 0x3fff;
    const h = b.readUInt16LE(28) & 0x3fff;
    return [w, h, chunk];
  }
  throw new Error('Unexpected WebP chunk: ' + chunk);
}

function verifyPack(dir, builtin) {
  const manifest = JSON.parse(readFileSync(join(dir,'character.json'),'utf8'));
  const paths = new Set(collectCharacterAssetPaths(manifest));
  const modes = new Set();
  let total = 0;
  if (builtin) assert.equal(manifest.variants.length,9);
  for (const variant of manifest.variants) {
    const file = name => {
      const path = join(variant.dir,name).replaceAll('\\','/');
      assert.ok(paths.has(path), 'missing from remote download: ' + path);
      return readFileSync(join(dir,path));
    };
    let eyes = 0, actions = 0;
    for (const action of manifest.actions) {
      const ov = action.skinOverrides?.[variant.id];
      if (!ov) continue;
      if (builtin) {
        const js = BUILTIN_DAZHUANG.actions.find(a=>a.id===action.id).skinOverrides[variant.id];
        assert.deepEqual(js.motionSheets,ov.motionSheets);
        assert.deepEqual(js.blink?.bakedPatches,ov.blink?.bakedPatches);
      }
      for (const patch of ov.blink?.bakedPatches || []) {
        if (!patch) continue;
        for (const g of patch.groups || [patch]) {
          assert.ok(g.file.endsWith('.webp'), 'blink patch should be webp: ' + g.file);
          const b = file(g.file);
          const [bw, bh, bChunk] = readWebpSize(b);
          assert.equal(bChunk, 'VP8L');
          assert.deepEqual([bw, bh], [g.w, g.h]);
          eyes++;
        }
      }
      const sheets = ov.motionSheets;
      if (!sheets) continue;
      actions++;
      const first = sheets[0], last = sheets.at(-1);
      assert.ok(first.width < last.width);
      for (const d of [first,last]) {
        const selected = selectFactorySheets(sheets,d.width,d.height);
        assert.equal(selected.length, sheets.length/2);
        let bytes = 0;
        for (const s of selected) {
          const b = file(s.file);
          const hash = createHash('sha256').update(b).digest('hex').slice(0,20);
          assert.equal(s.file,'motion_'+hash+'.webp');
          const [w, h] = readWebpSize(b);
          assert.deepEqual([w,h],[s.w*6,s.h*(s.overlay?10:5)]);
          assert.ok(Math.max(w,h)<=4096);
          bytes += w*h*4;
          const calls = [];
          const ctx = {clearRect(){},drawImage(...args){calls.push(args)}};
          assert.ok(drawFactoryCell({W:d.width,petH:d.height,headroom:0},ctx,s,s.overlay?59:29));
          assert.equal(calls.length,s.pieces?.length || 1);
          for (const [,x,y,cw,ch] of calls) assert.ok(x>=0 && y>=0 && x+cw<=w && y+ch<=h);
          modes.add(s.mode);
          total++;
        }
        assert.ok(bytes<=25*1024*1024);
      }
      assert.deepEqual(selectFactorySheets(sheets,last.width+1,last.height+1),[]);
      assert.deepEqual(selectFactorySheets([{...first,file:'../bad.webp'}],first.width,first.height),[]);
    }
    assert.equal(eyes,builtin?15:7);
    assert.ok(actions>=(builtin?24:8));
  }
  for (const mode of builtin?['sway','nod','scratch','notes','zzz']:['breath','nod','sway','tears']) assert.ok(modes.has(mode));
  console.log(dir, total, 'motion sheet entries checked');
}
verifyPack('src/assets',true);
verifyPack('skins/party',false);
let released = 0;
const engine = {_factory:new Map([['a',{images:new Map([['file',{close(){released++}}]]),tiles:new Map()}]])};
releaseFactoryMotion(engine);
releaseFactoryMotion(engine);
assert.equal(released,1);
assert.equal(engine._factory.size,0);

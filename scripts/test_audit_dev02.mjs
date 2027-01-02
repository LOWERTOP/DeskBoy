// Actual frontend functions + mocked Canvas and single-slot native IPC, not a Windows GUI test.
import assert from 'node:assert/strict';
let cachedKey = null;
let accepted = 0;
let misses = 0;
const no = () => {};
const ctx = new Proxy({}, { get: (_, k) => k === 'createRadialGradient' ? () => ({ addColorStop: no }) : no });
globalThis.document = { createElement: () => ({
  getContext: () => ctx,
  toDataURL: () => 'data:image/webp;base64,AA==',
}) };
globalThis.window = { devicePixelRatio: 1, __TAURI__: { core: { invoke: async (cmd, args) => {
  assert.equal(cmd, 'sock_start');
  if (args.nativeImpact) cachedKey = args.nativeImpact.key;
  if (args.nativeSprite && cachedKey !== args.nativeImpactKey) {
    misses++;
    throw 'native-impact-cache-miss';
  }
  return ++accepted;
} } } };
const { buildNativeImpactSheet, markNativeImpactUploaded } = await import('../src/js/pet/sock_native.js');
const { bridge } = await import('../src/js/bridge.js');
async function launch(perfMode) {
  const impact = buildNativeImpactSheet(.4, perfMode);
  assert(impact);
  const gen = await bridge.sockStart(0, 0, 1, 1, .4, 'std_black', '', '', .5,
    { perfMode, nativeSprite: { w: 1, h: 1, rgbaBase64: 'AAAAAA==' },
      nativeImpact: impact.sheet, nativeImpactKey: impact.key });
  assert.equal(typeof gen, 'number');
  if (impact.sheet) markNativeImpactUploaded(impact.key);
  return impact;
}
const a = await launch(false);
const b = await launch(true);
const a2 = await launch(false);
assert.notEqual(a.key, b.key);
assert.equal(a2.sheet, null); // still transfers only a key on normal cache hit
assert.equal(cachedKey, a.key); // actual bridge automatically sent the retained sheet on miss
assert.equal(misses, 1);
assert.equal(accepted, 3);
console.log('Dev.02 regression: A→B→A native cache retry passed');

// Stash master switch off: sub-switches render disabled and must grey out
// even while still "on" (blue). On again: enabled, brand color returns.
{
  const { readFileSync } = await import('node:fs');
  const { switchHtml } = await import('../src/js/panel/store.js');
  const offHtml = switchHtml(true, 'stash_text', true);
  assert.match(offHtml, /class="switch on"/);
  assert.match(offHtml, /disabled/);
  const onHtml = switchHtml(true, 'stash_text', false);
  assert.doesNotMatch(onHtml, /disabled/);
  const page = readFileSync(new URL('../src/js/panel/page_stash.js', import.meta.url), 'utf8');
  for (const tag of ['stash_paused', 'stash_text', 'stash_image', 'stash_shot', 'stash_ring', 'stash_direct_paste']) {
    assert(page.includes(`'${tag}', !on)`), `${tag} disabled when master off`);
  }
  const css = readFileSync(new URL('../src/css/panel.css', import.meta.url), 'utf8');
  const onRule = css.indexOf('.switch.on {');
  const disabledRule = css.indexOf('.switch:disabled { background:');
  assert(onRule >= 0 && disabledRule > onRule, 'disabled grey rule must override .switch.on blue');
  assert.match(css.slice(disabledRule, disabledRule + 120), /rgba\(148, 163, 184/);
  console.log('Dev.03 regression: stash sub-switches grey out when master off');
}

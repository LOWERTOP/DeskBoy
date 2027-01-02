import assert from 'node:assert/strict';
import { bakeMotionPlan, motionCurve, motionPhase, LOOP_STEPS, LEG_SWING_STEPS } from '../src/js/shared/motion_plan.js';
import { drawFrame, nextAction } from '../src/js/engine/frame_cache.js';
import { intersects, swingStep } from '../src/js/engine/motion_bake.js';
import { LEG_PERIOD } from '../src/js/engine/constants.js';
import { readLoopTile } from '../src/js/engine/loop_store.js';

const cfg = { regions: [{ mode: 'breath' }, { mode: 'sway' }, { mode: 'rotate' }, { mode: 'nod' }] };
const manifest = { actions: [{ effects: { microMotion: cfg },
  skinOverrides: { party: { microMotion: { list: [null, { mode: 'scratch' }] } } } }] };
bakeMotionPlan(manifest);
assert.equal(manifest.motionPlan.wave.length, LOOP_STEPS);
assert.equal(manifest.motionPlan.scratch.length, LOOP_STEPS);
const saved = JSON.stringify(manifest.motionPlan);
cfg.regions[0].period = 7;
bakeMotionPlan(manifest);
assert.equal(JSON.stringify(manifest.motionPlan), saved);
manifest.actions = [];
bakeMotionPlan(manifest);
assert.equal(manifest.motionPlan, undefined);

for (const steps of [30, 60]) {
  const phases = new Set();
  for (let i = 0; i < steps; i++) {
    const phase = motionPhase(i, steps);
    const sample = phase * LOOP_STEPS / steps;
    const expected = Math.sin(i * Math.PI * 2 / steps);
    assert.ok(Math.abs(motionCurve('wave')[sample] - expected) < 1e-12);
    for (const v of motionCurve('scratch')[sample]) assert.ok(Number.isFinite(v));
    if (phase !== 0) phases.add(phase);
  }
  assert.ok(phases.size <= steps / 2);
}
for (let i = 0; i < LEG_SWING_STEPS; i++) {
  assert.equal(swingStep(LEG_PERIOD * (i + 0.5) / LEG_SWING_STEPS), i);
}
assert.equal(swingStep(LEG_PERIOD), 0);
const source = { width: 30, height: 45, _crop: { x: 5, y: 10, width: 80, height: 100 } };
const ctx = { drawImage(...args) { this.draw = args; } };
drawFrame(ctx, source, 160, 300);
assert.deepEqual(ctx.draw, [source, 10, 30, 60, 135]);
assert.equal(readLoopTile({ width: 180, height: 90 }, 12, 30, 45), null);
assert.equal(readLoopTile({ width: 181, height: 90 }, 0, 30, 45), null);
const a = { ax0: 2, ay0: 3, aw: 4, ah: 5 };
assert.ok(intersects(a, { ...a, ax0: 5 }));
assert.ok(!intersects(a, { ...a, ax0: 6 }));
const engine = { seqMode: true, act: 'a', loopOrder: ['a','b','c'], history: ['b'], shuffleBag: ['a','b','c'] };
assert.equal(nextAction(engine), 'b');
engine.seqMode = false;
assert.equal(nextAction(engine), 'c');
assert.deepEqual(engine.shuffleBag, ['a','b','c']);
console.log('test_perf_batch3_motion: save, phase reuse, leg timing, crop, atlas bounds and action prediction passed');

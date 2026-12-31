import assert from 'node:assert/strict';
import { DT, validateScene, createWorld } from './dist/world3d.mjs';

const ball = (id, p, v = [0, 0, 0]) => ({ id, p, v, r: 0.5, m: 1 });
const scene = (...spheres) => ({
  version: 1, friction: 0.4, restitution: 0.5, boxes: [], spheres
});
const box = { id: 3, p: [0, 0, 1], h: [1, 1, 1] };
function run(world, ticks = 1) {
  for (let i = 0; i < ticks; i++) world.step();
  return world.snapshot();
}
function near(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
}

assert.equal(DT, 1 / 240);
const fall = run(createWorld(scene(ball(1, [0, 0, 10]))), 240);
assert.equal(fall.tick, 240);
assert.equal(fall.t, 1);
near(fall.spheres[0].p[2], 10 - 9.81 / 2);
near(fall.spheres[0].v[2], -9.81);

const pair = scene(ball(2, [1, 0, 5]), ball(1, [0, 0, 5], [2, 0, 0]));
pair.restitution = 1;
const hit = run(createWorld(pair));
assert.deepEqual(hit.spheres.map(s => s.v[0]), [0, 2]);
assert.deepEqual(hit.contacts, [{ a: 1, b: 2, n: [-1, 0, 0], jn: 2, jt: 0 }]);
assert.deepEqual(run(createWorld({ ...pair, spheres: pair.spheres.slice().reverse() })), hit);

const impact = scene(ball(1, [0, 0, 0.5], [3, 4, -2]));
const bounced = run(createWorld(impact));
const impulse = bounced.contacts[0];
assert.equal(impulse.b, 0);
near(bounced.spheres[0].v[2], 1 - 9.81 * DT);
near(impulse.jn, 3);
near(impulse.jt, 0.4 * impulse.jn);
near(Math.hypot(...bounced.spheres[0].v.slice(0, 2)), 5 - impulse.jt);

near(bounced.spheres[0].p[0], 3 * (1 - impulse.jt / 5) * DT);
near(bounced.spheres[0].p[2], 0.5 + DT - 9.81 * DT ** 2 / 2);

// Start just above the floor so the first impact occurs halfway through a tick.
const half = DT / 2;
const drop = scene(ball(1, [0, 0, 0.5 + 2 * half + 9.81 * half ** 2 / 2], [0, 0, -2]));
const mid = run(createWorld(drop));
const rebound = (2 + 9.81 * half) / 2;
near(mid.spheres[0].v[2], rebound - 9.81 * half);
near(mid.spheres[0].p[2], 0.5 + rebound * half - 9.81 * half ** 2 / 2);

const elastic = { ...scene(ball(1, [0, 0, 0.5], [0, 0, -10])),
  restitution: 1, friction: 0 };
const bouncing = createWorld(elastic);
const energy = ({ p, v }) => 9.81 * p[2] + Math.hypot(...v) ** 2 / 2;
const initialEnergy = energy(bouncing.snapshot().spheres[0]);
let worstDrift = 0;
let hits = 0;
for (let i = 0; i < 100 / DT; i++) {
  const { spheres: [s], contacts } = run(bouncing);
  assert.ok(s.p[2] >= 0.5 - 1e-12);
  worstDrift = Math.max(worstDrift, Math.abs(energy(s) / initialEnergy - 1));
  if (contacts.some(c => c.jn > 0)) hits++;
}
assert.equal(hits, Math.ceil(100 / (20 / 9.81)));
assert.ok(worstDrift <= 0.01, `relative energy drift ${worstDrift}`);

const halves = [-1, 1].map((x, i) => ({ ...box, id: 3 + i, p: [x, 0, 1] }));
const slab = [{ ...box, h: [2, 1, 1] }];
const landing = { ...elastic, spheres: [ball(1, [0, 0, 2.5], [0, 0, -10])] };
const seam = run(createWorld({ ...landing, boxes: halves }));
const solid = run(createWorld({ ...landing, boxes: slab }));
assert.deepEqual(seam.spheres, solid.spheres);
near(seam.spheres[0].p[2], 2.5);
near(seam.contacts.reduce((sum, c) => sum + c.jn, 0), solid.contacts[0].jn);

// A crossing sphere must not catch the buried edge of the departing box.
for (const vx of [-3, 3]) {
  const crossing = { ...landing, friction: 0.2,
    spheres: [ball(1, [0, 0, 2.5], [vx, 0, -8])] };
  const single = run(createWorld({ ...crossing, boxes: slab }));
  const split = run(createWorld({ ...crossing, boxes: halves }));
  assert.deepEqual(split.spheres, single.spheres);
}

const platform = { ...scene(ball(1, [0, 0, 2.5]), ball(2, [4, 0, 0.5])),
  boxes: [box], restitution: 1 };
const resting = run(createWorld(platform), 2400);
assert.deepEqual(resting.contacts.map(c => c.b), [3, 0]);
resting.spheres.forEach((s, i) => {
  near(s.p[2], i ? 0.5 : 2.5, 0.00099);
  near(s.v[2], 0);
});

const corner = run(createWorld({ ...scene(ball(1, [1.3, 1.4, 1], [-3, -4, 0])),
  boxes: [box] }));
near(corner.contacts[0].n[0], 0.6);
near(corner.contacts[0].n[1], 0.8);

const touching = { ...platform, boxes: [box, { ...box, id: 4, p: [2, 0, 1] }] };
assert.deepEqual(validateScene(touching), touching);
for (const invalid of [
  null, {}, { ...pair, version: 2 }, { ...pair, friction: NaN },
  { ...pair, restitution: 1.01 }, scene(ball(1, [0, 0, 0.49])),
  scene(ball(1, [0, 0, 1]), ball(2, [0.99, 0, 1])),
  { ...platform, spheres: [ball(1, [0, 0, 2.49])] },
  { ...platform, spheres: [ball(3, [0, 0, 4])] },
  { ...platform, boxes: [box, { ...box, id: 4, p: [1.99, 0, 1] }] },
  scene(ball(0, [0, 0, 1])), scene(ball(1, [0, Infinity, 1])),
  scene(ball(1, [0, 0, 1], [8, 8, 0])), scene(ball(1, [0, 0, 1], Array(3))),
  scene({ ...pair.spheres[0], m: 0 }), scene({ ...pair.spheres[0], r: 0.09 }),
  scene(...Array.from({ length: 33 }, (_, i) => ball(i + 1, [i - 16, 0, 1])))
]) {
  assert.throws(() => validateScene(invalid), TypeError);
  assert.throws(() => createWorld(invalid), TypeError);
}

const original = structuredClone(impact);
const world = createWorld(impact);
const start = world.snapshot();
impact.spheres[0].v.fill(NaN);
world.scene().spheres[0].p.fill(NaN);
assert.deepEqual(world.scene(), original);
const copy = run(world);
copy.contacts[0].n.fill(NaN);
copy.spheres[0].v.fill(NaN);
assert.deepEqual(world.snapshot(), bounced);
const replay = createWorld(original);
world.reset();
assert.deepEqual(world.snapshot(), start);
for (let i = 0; i < 3000; i++) {
  const state = run(world);
  assert.deepEqual(state, run(replay));
  for (const s of state.spheres) assert.ok([...s.p, ...s.v].every(Number.isFinite));
  for (const c of state.contacts) assert.ok([...c.n, c.jn, c.jt].every(Number.isFinite));
}
console.log('world3d passed: fall 5.095 m, seam, 100 s elastic bounce, collisions, friction, rest, validation, reset, 3000-tick replay');

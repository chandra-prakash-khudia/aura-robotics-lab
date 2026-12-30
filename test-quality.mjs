// test-quality.mjs — run with node test-quality.mjs
import assert from "node:assert/strict";
import { Simulation, WORLD_PRESETS, geometry } from "./dist/engine.mjs";

assert.ok(WORLD_PRESETS && geometry, "missing engine exports");
const ids = ["warehouse", "office", "maze", "open"];
assert.deepEqual(WORLD_PRESETS.map(w => w.id), ids);
const tick = (s, i) => s.step(1 / 60, {
  mode: "manual", throttle: 0.6, steer: i < 60 ? 0.3 : -0.2
});
function check(s, label) {
  for (const key of "x y theta v omega left right t distance collisions battery odomX odomY odomTheta leftTicks rightTicks".split(" "))
    assert.ok(Number.isFinite(s.state[key]), label + " " + key);
  assert.equal(s.lidar.length, 72, label);
  for (const [i, ray] of s.lidar.entries()) {
    const { angle, dist, endX, endY } = ray;
    assert.ok([angle, dist, endX, endY].every(Number.isFinite) && dist >= 0,
      label + " ray " + i);
    assert.ok(dist <= s.config.sensorRange + 1e-9);
    assert.equal(typeof ray.hit, "boolean");
  }
}
function snapshot(s) {
  return structuredClone([s.state, s.lidar, s.grid]);
}
function replay() {
  const s = new Simulation("open");
  s.setConfig({ sensorNoise: 0.02 });
  assert.ok(s.config.sensorNoise > 0);
  const trace = [];
  for (let i = 0; i < 120; i++) {
    tick(s, i);
    check(s, "replay " + i);
    if (i % 20 === 19) trace.push(snapshot(s));
  }
  assert.ok(s.state.t > 0 && s.state.distance > 0);
  return trace;
}
assert.deepEqual(replay(), replay(), "default seed replay");

const sim = new Simulation("open");
for (const id of ids) {
  const fresh = new Simulation(id);
  tick(sim, 0);
  sim.setWorld(id);
  assert.deepEqual(sim.state, fresh.state, id + " spawn");
  for (let i = 0; i < 30; i++) {
    tick(sim, i);
    tick(fresh, i);
  }
  check(sim, id);
  assert.deepEqual(snapshot(sim), snapshot(fresh), id + " switch");
  sim.reset();
  assert.deepEqual(sim.state, new Simulation(id).state, id + " reset");
  for (const k of ["t", "distance", "collisions", "leftTicks", "rightTicks"])
    assert.equal(sim.state[k], 0, id + " reset " + k);
  assert.equal(sim.state.reached, false);
}

for (const k of ["maxSpeed", "maxOmega", "sensorRange", "sensorNoise"]) {
  const s = new Simulation("open");
  const base = s.config[k];
  const probe = value => {
    s.setConfig({ [k]: value });
    return s.config[k];
  };
  const lo = probe(-1e6), hi = probe(1e6);
  assert.ok(0 <= lo && lo <= base && base <= hi && lo < hi && hi < 1e6, k);
  if (k !== "sensorNoise") assert.ok(lo > 0, k);
  assert.equal(probe(-2e6), lo, k);
  assert.equal(probe(2e6), hi, k);
}

for (const [x, y] of [[-5, 7], [23, 15], [NaN, 7], [11, Infinity]]) {
  const s = new Simulation("open");
  const before = structuredClone(s.state);
  const goal = structuredClone(s.goal);
  assert.equal(s.setGoal(x, y), false, "invalid goal should be rejected");
  assert.deepEqual(s.goal, goal, "invalid goal changed mission destination");
  assert.deepEqual(s.state, before, "invalid goal changed robot state");
  for (let i = 0; i < 30; i++) {
    s.step(1 / 60, { mode: "auto", throttle: 0, steer: 0 });
    check(s, "goal " + [x, y]);
    assert.equal(s.state.reached, false);
  }
  assert.ok(s.state.t > before.t);
}
console.log("AURA quality checks passed");

import assert from 'node:assert/strict';
import { DT, G, DEFAULT_CONFIG, validateConfig, rotorLayout, QuadSimulation } from './dist/quad.mjs';

function near(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' differs from ' + expected);
}
function advance(sim, ticks) {
  for (let i = 0; i < ticks; i++) assert.equal(sim.step(), undefined);
  return sim.snapshot();
}

assert.equal(DT, 1/120);
assert.equal(G, 9.80665);
assert.ok(Object.isFrozen(DEFAULT_CONFIG));
const config = validateConfig();
assert.deepEqual(config, DEFAULT_CONFIG);
config.mass = 2;
assert.equal(DEFAULT_CONFIG.mass, 1);
for (const [key, lo, hi] of [
  ['mass', .1, 10], ['arm', .05, 1], ['maxThrust', .1, 100], ['yawCoeff', 0, .1],
  ['linearDrag', 0, 5], ['angularDrag', 0, 1], ['clearance', .01, .5],
]) {
  for (const value of [lo, hi]) assert.equal(validateConfig({ [key]: value })[key], value);
  for (const value of [lo-.001, hi+.001, NaN, Infinity, '1', null]) {
    assert.throws(() => validateConfig({ [key]: value }));
  }
}
for (const bad of [null, [], { extra: 1 }, { [Symbol()]: 1 }]) {
  assert.throws(() => new QuadSimulation(bad));
}

// Default clearance would catch the semi-implicit trajectory on tick 120.
const fall = new QuadSimulation({ linearDrag: 0, clearance: .01 });
fall.reset({ position: [0, 0, 5] });
const dropped = advance(fall, 120);
near(dropped.position[2], 5-G/2, .06);
near(dropped.velocity[2], -G);
assert.equal(dropped.t, 1);
const landed = advance(fall, 240);
assert.equal(landed.contactCount, 1);
assert.ok(landed.grounded);
assert.equal(landed.position[2], fall.config.clearance);
assert.deepEqual(landed.velocity, [0, 0, 0]);
near(landed.forceWorld[2], -G);
fall.reset({ velocity: [1, 0, 0] });
near(advance(fall, 1).velocity[0], 1-.5*G*DT);
near(advance(fall, 60).velocity[0], 0);

const sim = new QuadSimulation();
assert.throws(() => { sim.config.mass = 2; });
assert.throws(() => { sim.config = {}; });
sim.reset({ position: [0, 0, 3] });
sim.setCommands(Array(4).fill(sim.hoverCommand()));
const hover = advance(sim, 480);
near(hover.position[2], 3, .01);
assert.deepEqual(hover.omega, [0, 0, 0]);
assert.equal(new QuadSimulation({ maxThrust: 2 }).hoverCommand(), null);
assert.equal(new QuadSimulation({ maxThrust: G/4 }).hoverCommand(), 1);

const a = .23 / Math.SQRT2;
const signs = [[1,1,1], [1,-1,-1], [-1,-1,1], [-1,1,-1]];
const layout = rotorLayout();
signs.forEach(([x, y, yaw], i) => {
  assert.deepEqual(layout[i], { position: [x*a, y*a, 0], yawSign: yaw });
  const commands = [0, 0, 0, 0];
  commands[i] = .5;
  sim.setCommands(commands);
  const s = sim.snapshot();
  near(s.thrusts[i], 1.25);
  assert.deepEqual(s.torqueBody, [y*a*1.25, -x*a*1.25, yaw*.015*1.25]);
});

sim.reset({ quaternion: [2, 0, 2, 0], velocity: [2, 0, 0], omega: [0, 1, 0] });
sim.setCommands([1, 1, 1, 1]);
near(sim.snapshot().forceWorld[0], 20-.3);
near(sim.snapshot().forceWorld[2], -G);
near(sim.snapshot().torqueBody[1], -.02);
assert.ok(advance(sim, 1).velocity[0] > 0);

const spin = new QuadSimulation({ angularDrag: 0 });
spin.reset({ omega: [1, 0, 2] });
assert.ok(advance(spin, 1).omega[1] > 0);
const free = advance(spin, 1200);
near(Math.hypot(...free.omega), Math.sqrt(5));
near(Math.hypot(...free.quaternion), 1);

const commands = [-1, .5, 2, 0];
sim.setCommands(commands);
commands.fill(0);
const before = sim.snapshot();
assert.deepEqual(before.commands, [0, .5, 1, 0]);
for (const bad of [null, {}, [0], Array(4), [1, 2, 3, NaN], [1, 2, Infinity, 0], [1, 2, '3', 0]]) {
  assert.throws(() => sim.setCommands(bad));
}
for (const bad of [null, { commands }, { position: [0, 0, 0] }, { velocity: [1, 2] },
  { quaternion: [0, 0, 0, 0] }, { omega: [0, 1, NaN] }, { position: [Infinity, 1, 2] }]) {
  assert.throws(() => sim.reset(bad));
}
for (const value of Object.values(sim.snapshot())) if (Array.isArray(value)) value.fill(99);
assert.deepEqual(sim.snapshot(), before);
const extreme = new QuadSimulation({ linearDrag: 5 });
assert.throws(() => extreme.reset({ velocity: [Number.MAX_VALUE, 0, 0] }));
extreme.reset({ omega: [Number.MAX_VALUE, 1, Number.MAX_VALUE] });
const prior = extreme.snapshot();
assert.throws(() => extreme.step());
assert.deepEqual(extreme.snapshot(), prior);
sim.reset();
assert.deepEqual(sim.snapshot(), new QuadSimulation().snapshot());

function replay(vehicle) {
  vehicle.reset();
  const history = [];
  for (let i = 0; i < 100; i++) {
    vehicle.setCommands([1, .7, (i%10)/10, .9]);
    const s = advance(vehicle, 30);
    assert.ok(s.position[2] >= vehicle.config.clearance);
    assert.ok(s.inertia.every(v => v > 0));
    for (const v of Object.values(s)) if (Array.isArray(v)) assert.ok(v.every(Number.isFinite));
    near(Math.hypot(...s.quaternion), 1);
    history.push(s);
  }
  return history;
}
assert.deepEqual(replay(sim), replay(sim));
replay(new QuadSimulation({ mass: .1, arm: .05, maxThrust: 100, angularDrag: 1 }));
console.log('Quad tests passed. Free fall z =', dropped.position[2], 'hover z =', hover.position[2]);

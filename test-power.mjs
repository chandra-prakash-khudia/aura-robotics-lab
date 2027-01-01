import assert from 'node:assert/strict';
import {DT, DEFAULT_CONFIG, validateConfig, createPowerLab} from './dist/power.mjs';

function near(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected);
}
function run(lab, count = 1) {
  for (let i = 0; i < count; i++) lab.step();
  return lab.snapshot();
}
function balance(s) {
  near(s.batteryPower, s.terminalPower + s.internalLoss);
  near(s.terminalPower, s.motorPower);
  near(s.motorPower, s.copperLoss + s.mechanicalPower);
  near(s.batteryCurrent, s.duty * s.motorCurrent);
  near(s.motorVoltage, s.duty * s.busVoltage);
}

assert.equal(DT, 1 / 240);
assert.ok(Object.isFrozen(DEFAULT_CONFIG));
assert.deepEqual(validateConfig(), DEFAULT_CONFIG);
const limits = {
  cells: [1, 8], capacityAh: [.1, 20], internalResistance: [0, 1],
  resistance: [.05, 10], torqueConstant: [.001, .2], inertia: [.00001, .05],
  viscousFriction: [0, .02], loadTorque: [0, 2], initialSOC: [0, 1]
};
for (const [key, [min, max]] of Object.entries(limits)) {
  for (const value of [min, max]) assert.equal(validateConfig({[key]: value})[key], value);
  for (const value of [min - .001, max + .001, undefined, null, NaN, Infinity, String(max)])
    assert.throws(() => createPowerLab({[key]: value}));
}
for (const initialSOC of [Number.MIN_VALUE, 1e-300, 1e-24, 9.999999999999998e-13]) {
  assert.throws(() => validateConfig({initialSOC}), RangeError);
  assert.throws(() => createPowerLab({initialSOC}), /initialSOC/);
}
assert.equal(validateConfig({initialSOC: 1e-12}).initialSOC, 1e-12);
for (const bad of [null, [], false, 'x', {cells: 2.5}, {extra: 1}, {constructor: 1}])
  assert.throws(() => validateConfig(bad));
const input = {cells: 2};
const lab = createPowerLab(input);
input.cells = lab.config().cells = lab.snapshot().soc = 0;
assert.equal(lab.config().cells, 2);
assert.equal(lab.snapshot().soc, 1);
for (const bad of ['1', NaN, Infinity, null, undefined]) assert.throws(() => lab.setDuty(bad));
lab.setDuty(-1);
assert.equal(lab.snapshot().duty, 0);
lab.setDuty(2);
assert.equal(lab.snapshot().duty, 1);

const stalled = createPowerLab({loadTorque: 2});
stalled.setDuty(.5);
const s = stalled.snapshot();
const current = 6.3 / (.35 + .25 * .08);
near(s.motorCurrent, current);
near(s.motorTorque, .025 * current);
near(s.busVoltage, 12.6 - .08 * current / 2);
near(s.copperLoss, .35 * current ** 2);
near(s.internalLoss, .08 * (current / 2) ** 2);
balance(s);
const held = run(stalled);
assert.equal(held.omega, 0);
const usedAh = current / 2 * DT / 3600;
near(held.soc, 1 - usedAh / 1.5);
near(held.energyWh, usedAh * (12.6 + held.ocv) / 2, 1e-14);

// At stall the linear OCV falls exponentially with time in hours.
// expm1 resolves the small voltage drop without subtracting rounded voltages.
const trickle = createPowerLab();
const duty = 1e-6;
trickle.setDuty(duty);
const conductance = duty ** 2 / (.35 + .08 * duty ** 2);
const drop = -12.6 * Math.expm1(-3.6 * conductance / 1.5);
const expectedAh = 1.5 * drop / 3.6;
const hour = run(trickle, 864000);
assert.equal(hour.t, 3600);
assert.equal(hour.omega, 0);
const drawnAh = (1 - hour.soc) * 1.5;
assert.ok(drawnAh > 0 && hour.energyWh > 0);
near(drawnAh, expectedAh, 1.5 * Number.EPSILON);
near(hour.energyWh / (expectedAh * (12.6 - drop / 2)), 1, 1e-13);

const free = createPowerLab({loadTorque: 0, viscousFriction: 0});
free.setDuty(1);
const first = run(free);
const rate = .025 ** 2 / (.43 * .0001);
near(first.omega, 12.6 / .025 * (1 - Math.exp(-rate * DT)));
near(first.soc, 1 - first.omega * .0001 / .025 / 5400, 1e-14);
const steady = run(free, 600);
near(steady.backEmf, steady.ocv, .001);
near(steady.motorCurrent, 0, .001);
free.setDuty(.1);
assert.equal(run(free, 10).soc, steady.soc);
free.setDuty(0);
assert.equal(run(free, 10).omega, steady.omega);
const loaded = createPowerLab();
loaded.setDuty(.8);
const moving = run(loaded, 20);
assert.ok(moving.omega > 0);
near(moving.loadPower, .015 * moving.omega);
near(moving.frictionPower, .00015 * moving.omega ** 2);
near(moving.mechanicalPower, moving.motorTorque * moving.omega);
balance(moving);
loaded.setDuty(0);
assert.ok(run(loaded).omega < moving.omega);
assert.equal(run(loaded, 500).omega, 0);
assert.equal(loaded.snapshot().energyWh, moving.energyWh);

const empty = createPowerLab({initialSOC: 0});
empty.setDuty(1);
assert.equal(run(empty, 10).omega, 0);
const low = createPowerLab({initialSOC: .0001, capacityAh: .1, viscousFriction: 0});
low.setDuty(1);
const drained = run(low);
assert.ok(drained.depleted);
assert.equal(drained.soc, 0);
assert.equal(drained.batteryCurrent, 0);
assert.equal(drained.motorTorque, 0);
near(drained.omega, (.025 * .036 - .015 * DT) / .0001);
near(drained.energyWh, .036 / 3600 * (9 + 9.00036) / 2, 1e-15);
near(run(low).omega, drained.omega - .015 * DT / .0001);
assert.equal(run(low, 100).energyWh, drained.energyWh);

const stiff = {cells: 8, inertia: .00001, resistance: .05,
  torqueConstant: .2, internalResistance: 0, loadTorque: 0, viscousFriction: 0};
const fast = createPowerLab(stiff);
fast.setDuty(1);
near(run(fast).omega, 168);
function replay() {
  return Array.from({length: 1000}, (_, i) => {
    fast.setDuty((i % 17) / 16);
    const state = run(fast);
    balance(state);
    assert.ok(state.omega >= 0 && state.omega <= 168.000001 && state.motorCurrent >= 0);
    assert.equal(state.t, (i + 1) * DT);
    return state;
  });
}
fast.reset();
const trace = replay();
fast.reset();
assert.deepEqual(fast.snapshot(), createPowerLab(fast.config()).snapshot());
assert.deepEqual(replay(), trace);

for (const viscousFriction of [0, Number.MIN_VALUE, 1e-310]) {
  const braking = createPowerLab({viscousFriction, loadTorque: .3});
  braking.setDuty(1);
  const spinning = run(braking);
  const threshold = spinning.omega - .3 * DT / (2 * .0001);
  const duty = threshold * .025 / spinning.ocv;
  braking.setDuty(duty);
  assert.equal(braking.snapshot().motorCurrent, 0);
  const conducting = run(braking);
  const decay = .025 ** 2 / ((.35 + .08 * duty ** 2) * .0001);
  near(conducting.omega, threshold - .3 / .0001 * (1 - Math.exp(-decay * DT / 2)) / decay);
  assert.ok(conducting.motorCurrent > 0);
  assert.ok(conducting.soc < spinning.soc);
  const stopped = run(braking);
  assert.equal(stopped.omega, 0);
  assert.ok(stopped.motorCurrent > 0);
  assert.equal(run(braking, 10).omega, 0);
}

const tinyDrag = createPowerLab({viscousFriction: Number.MIN_VALUE});
tinyDrag.setDuty(1);
const powered = run(tinyDrag);
tinyDrag.setDuty(0);
near(run(tinyDrag, 46).omega, powered.omega - 46 * .015 * DT / .0001);
assert.equal(run(tinyDrag).omega, 0);
assert.equal(run(tinyDrag, 453).loadPower, 0);

for (const params of [stiff, {...stiff, inertia: .05, resistance: .053}]) {
  for (const initialSOC of [1e-5, 1e-9, 1e-12]) {
    const tiny = createPowerLab({...params, capacityAh: .1, initialSOC});
    tiny.setDuty(1);
    const result = run(tiny);
    assert.ok(result.depleted);
    const expected = initialSOC * (360 * params.torqueConstant / params.inertia);
    near(result.omega / expected, 1, 1e-12);
    near(result.energyWh / (.1 * initialSOC * 8 * (3 + .6 * initialSOC)), 1, 1e-12);
  }
}
console.log('PASS power engine and conservation regressions');

import assert from 'node:assert/strict';
import {
  CATALOG, DEFAULT_BUILD, EMPTY_BUILD, validateBuild, deriveBuild, serializeBuild, deserializeBuild
} from './dist/hardware.mjs';

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-12, actual + ' differs from ' + expected);
}

function checkFrozen(value) {
  if (value && typeof value === 'object') {
    assert.ok(Object.isFrozen(value));
    Object.values(value).forEach(checkFrozen);
  }
}
[CATALOG, DEFAULT_BUILD, EMPTY_BUILD].forEach(checkFrozen);
for (const parts of Object.values(CATALOG)) {
  assert.ok(new Set(parts.map(p => p.id)).size >= 3);
}

function incomplete(build) {
  const result = deriveBuild(build);
  assert.equal(result.ready, false);
  assert.ok(result.errors.length);
  for (const key of ['config', 'thrustToWeight', 'hoverCommand']) assert.equal(result[key], null);
  return result;
}

const empty = incomplete(EMPTY_BUILD);
assert.deepEqual(empty.components, []);
assert.equal(empty.totalMass, 0);
assert.equal(empty.voltage, null);
assert.equal(empty.batteryWh, null);
for (const slot of ['frame', 'battery', 'controller']) incomplete({...DEFAULT_BUILD, [slot]:null});

const partial = {...EMPTY_BUILD, rotors:['light', null, 'lift', null], battery:'pack3', payloadMass:0.25};
const loose = incomplete(partial);
assert.deepEqual(loose.components.map(p => p.slot), ['FL', 'RR', 'battery', 'payload']);
for (const part of loose.components) assert.deepEqual(part.position, [0,0,0]);
close(loose.totalMass, 0.035 + 0.21 + 0.14 + 0.25);
assert.equal(loose.batteryWh, 16.65);
assert.equal(loose.voltage, 11.1);
incomplete({...DEFAULT_BUILD, rotors:['standard', null, 'standard', 'standard']});
const mixed = incomplete({...DEFAULT_BUILD, rotors:['standard', 'standard', 'light', 'standard']});
assert.match(mixed.errors.join(' '), /same model/);
close(mixed.totalMass, 0.35 + 3 * 0.08 + 0.035 + 0.43 + 0.035);

const normal = deriveBuild(DEFAULT_BUILD);
assert.ok(normal.ready && normal.hoverCommand > 0 && normal.hoverCommand < 1);
assert.deepEqual(normal.warnings, []);
const loaded = deriveBuild({...DEFAULT_BUILD, payloadMass:5});
assert.ok(loaded.ready && loaded.config && loaded.thrustToWeight < 1);
assert.equal(loaded.hoverCommand, null);
assert.match(loaded.warnings.join(' '), /underpowered/i);

for (const frame of CATALOG.frame)
for (const rotor of CATALOG.rotor)
for (const battery of CATALOG.battery)
for (const controller of CATALOG.controller) {
  const result = deriveBuild({
    frame:frame.id, rotors:Array(4).fill(rotor.id), battery:battery.id,
    controller:controller.id, payloadMass:0.2
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.ready, true);
  close(result.totalMass, frame.mass + 4 * rotor.mass + battery.mass + controller.mass + 0.2);
  const {arm, clearance, linearDrag, angularDrag} = frame;
  const {maxThrust, yawCoeff} = rotor;
  assert.deepEqual(result.config, {mass:result.totalMass, arm, clearance, linearDrag, angularDrag, maxThrust, yawCoeff});
  const ratio = 4 * maxThrust / (result.totalMass * 9.80665);
  close(result.thrustToWeight, ratio);
  if (ratio >= 1) close(result.hoverCommand, Math.sqrt(1 / ratio));
  else assert.equal(result.hoverCommand, null);
  const a = arm / Math.sqrt(2);
  const center = [0,0,0];
  assert.deepEqual(result.components.map(p => p.position),
    [center, [a,a,0], [a,-a,0], [-a,-a,0], [-a,a,0], center, center, center]);
}

const input = validateBuild(DEFAULT_BUILD);
const snapshot = deriveBuild(input);
snapshot.build.rotors[0] = null;
snapshot.components[0].position[0] = 42;
snapshot.components[1].mass = 0;
snapshot.config.arm = 0;
assert.deepEqual(input, DEFAULT_BUILD);
assert.deepEqual(snapshot.components.at(-1).position, [0,0,0]);
assert.deepEqual(deriveBuild(input), normal);
input.rotors[0] = null;
assert.equal(DEFAULT_BUILD.rotors[0], 'standard');

for (const build of [DEFAULT_BUILD, EMPTY_BUILD, partial, loaded.build]) {
  const text = serializeBuild(build);
  assert.deepEqual(JSON.parse(text), {schema:'aura-build-v1', build});
  const copy = deserializeBuild(text);
  assert.deepEqual(copy, build);
  assert.notEqual(copy.rotors, build.rotors);
}

for (const patch of [
  {extra:true}, {frame:'light'}, {battery:'missing'}, {controller:undefined},
  ...[null, 'abcd', [], Array(4), [null,null,null], Array(5).fill(null),
      ['survey',null,null,null], [null,null,null,undefined]].map(rotors => ({rotors})),
  ...[-0.001, 5.001, NaN, Infinity, -Infinity, '1', null].map(payloadMass => ({payloadMass}))
]) {
  const invalid = {...DEFAULT_BUILD, ...patch};
  assert.throws(() => validateBuild(invalid));
  assert.throws(() => deriveBuild(invalid));
  assert.throws(() => serializeBuild(invalid));
  // JSON converts holes and undefined array elements to valid empty slots.
  if (!Array.isArray(invalid.rotors) || invalid.rotors.includes(undefined) === false) {
    assert.throws(() => deserializeBuild(JSON.stringify({schema:'aura-build-v1', build:invalid})));
  }
}
for (const text of [null, '{', '{}', 'null', JSON.stringify({schema:'aura-build-v2', build:DEFAULT_BUILD}),
  JSON.stringify({schema:'aura-build-v1', build:EMPTY_BUILD, extra:1})]) {
  assert.throws(() => deserializeBuild(text));
}
console.log('Hardware tests passed');

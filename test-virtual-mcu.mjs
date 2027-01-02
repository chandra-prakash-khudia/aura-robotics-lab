import assert from 'node:assert/strict';
import {createVirtualMcu} from './dist/virtual-mcu.mjs';

const program = instructions => ({schema: 'aura-mcu-v1', instructions});
const make = (...instructions) => createVirtualMcu(program(instructions));
const sample = {digital: Array(8).fill(false), analog: Array(4).fill(0)};
const set = (value, reg = 0) => ({op: 'set', reg, value});
const add = (value, reg = 0) => ({op: 'add', reg, value});
const mode = (pin, mode = 'output') => ({op: 'pinMode', pin, mode});
const wait = ms => ({op: 'wait', ms});
const jump = target => ({op: 'jump', target});
const halt = {op: 'halt'};
const serial = {op: 'serial', reg: 0};
const pwm = {op: 'pwmWrite', pin: 3, reg: 0};
const write = {op: 'digitalWrite', pin: 3, reg: 0};
const read = {op: 'digitalRead', pin: 3, reg: 0};
const adc = {op: 'analogRead', channel: 0, reg: 0};

for (const bad of [null, {}, {...program([halt]), schema: 'other'},
  {...program([halt]), extra: 1}, program([]), program(Array(257).fill(halt)),
  program(Array(1)), program('halt')]) {
  assert.throws(() => createVirtualMcu(bad), TypeError);
}
for (const bad of [null, {}, {op: 'constructor'}, {op: 'eval'}, {...halt, value: 0},
  {op: 'set', reg: 0}, set(1, 8), set(0, -1), set(0, 1.5), set('0'),
  set(2147483648), add(-2147483649), add(NaN), mode(8), mode(1, 'pullup'),
  {...adc, channel: 4}, {...pwm, pin: 4}, wait(0), wait(60001), wait(1.5),
  jump(-1), jump(2), {...set(0), op: 'ifgt', target: 2},
  {...set(0), op: 'iflt', target: 0.5}]) {
  assert.throws(() => make(halt, bad), TypeError);
}
make(...Array(255).fill(halt), wait(60000));
let accessed = false;
assert.throws(() => make({get op() { accessed = true; return 'halt'; }}));
assert.equal(accessed, false);

const initial = {
  timeMs: 0, pc: 0, status: 'ready', fault: null, registers: Array(8).fill(0),
  pins: Array(8).fill({mode: 'input', level: null, duty: null}), serial: []
};
assert.deepEqual(make(halt).snapshot(), initial);

// Sample both sides and the exact midpoint of every ADC transition.
const converter = make(...sample.analog.map((_, channel) => ({...adc, channel, reg: channel})),
  wait(1), jump(0));
for (let i = 0; i < 1023; i++) {
  const midpoint = (2 * i + 1) / 620;
  const analog = [midpoint - 1e-12, midpoint, midpoint + 1e-12, i ? 3.3 : 0];
  assert.deepEqual(converter.step({...sample, analog}).registers.slice(0, 4),
    [i, i + 1, i + 1, i ? 1023 : 0]);
}

const digital = sample.digital.with(3, true);
const io = make(read, wait(1), read, mode(3), set(-1), write, wait(1),
  set(0), write, wait(1), pwm, mode(3), wait(1), mode(3, 'input'));
const high = io.step({...sample, digital});
assert.equal(high.registers[0], 1);
assert.equal(high.pins[3].level, null);
assert.equal(io.step(sample).pins[3].level, 1);
assert.equal(io.step(sample).pins[3].level, 0);
assert.deepEqual(io.step(sample).pins[3], {mode: 'output', level: 0, duty: null});
assert.deepEqual(io.step(sample).pins[3], initial.pins[3]);
assert.equal(make(set(1), read).step(sample).registers[0], 0);

for (const [pin, duty, highTicks] of [[3, 0, 0], [5, 1, 1], [6, 127, 5],
  [3, 128, 6], [5, 254, 10], [6, 255, 10]]) {
  const timer = make(mode(pin), set(duty), {...pwm, pin}, halt);
  for (let t = 1; t <= 20; t++) {
    const state = timer.step(sample);
    assert.equal(state.timeMs, t);
    assert.equal(state.status, 'halted');
    assert.deepEqual(state.pins[pin], {mode: 'output', duty, level: Number(t % 10 < highTicks)});
  }
}
assert.equal(make(mode(3), set(128), pwm, write).step(sample).pins[3].duty, null);

const blink = make(mode(3), set(1), write, wait(3), set(0), write, wait(2), jump(1));
for (let t = 0; t < 20; t++) {
  const state = blink.step(sample);
  assert.equal(state.timeMs, t + 1);
  assert.equal(state.pc, t % 5 < 3 ? 4 : 7);
  assert.equal(state.pins[3].level, Number(t % 5 < 3));
  assert.equal(state.status, [2, 4].includes(t % 5) ? 'ready' : 'waiting');
}

const overflow = make(set(2147483647), add(1), set(-2147483648, 7), add(-1, 7),
  {op: 'iflt', reg: 0, value: -1, target: 6}, set(42), halt);
const wrapped = overflow.step(sample);
assert.equal(wrapped.registers[0], -2147483648);
assert.equal(wrapped.registers[7], 2147483647);
assert.equal(wrapped.status, 'halted');

const thermostat = [adc, {...set(700), op: 'ifgt', target: 4},
  {...set(300), op: 'iflt', target: 6}, jump(7), set(1, 1), jump(7),
  set(0, 1), wait(1), jump(0)];
function replay() {
  const controller = make(...thermostat);
  return [700, 701, 500, 300, 299, 500].map(code =>
    controller.step({...sample, analog: [code / 310, 0, 0, 0]}));
}
const trace = replay();
assert.deepEqual(trace.map(s => s.registers[1]), [0, 1, 1, 1, 0, 0]);
assert.deepEqual(replay(), trace);

const source = program([add(1), serial, wait(2), jump(0)]);
const logger = createVirtualMcu(source);
source.instructions[0].value = 77;
source.instructions.length = 0;
const first = logger.step(sample);
assert.deepEqual(first.serial, [{timeMs: 0, value: 1}]);
for (const view of [first, logger.snapshot()]) {
  view.registers[0] = 88;
  view.pins[0].mode = 'output';
  view.serial[0].value = -1;
  view.serial.push({});
}
const before = logger.snapshot();
assert.equal(before.registers[0], 1);
assert.deepEqual(before.pins, initial.pins);
assert.deepEqual(before.serial, [{timeMs: 0, value: 1}]);
assert.deepEqual(JSON.parse(JSON.stringify(before)), before);
for (const bad of [null, {}, {...sample, extra: true}, {...sample, digital: Array(8)},
  {...sample, digital: digital.slice(1)}, {...sample, digital: digital.with(7, 1)},
  {...sample, analog: [0, 0, 0, 0, 0]},
  ...[-0.01, 3.30001, Infinity, NaN, '1', null].map(x =>
    ({...sample, analog: [0, 0, 0, x]}))]) {
  assert.throws(() => logger.step(bad), TypeError);
  assert.deepEqual(logger.snapshot(), before);
}
for (let i = 1; i <= 140; i++) logger.step(sample);
assert.deepEqual(logger.snapshot().serial, Array.from({length: 64}, (_, i) =>
  ({timeMs: 14 + 2 * i, value: 8 + i})));
assert.equal(before.serial.length, 1);

for (const code of [[write], [pwm], [mode(3), read], [mode(3), set(-1), pwm],
  [mode(3), set(256), pwm], [add(1), jump(0)]]) {
  const machine = make(...code);
  const failed = machine.step(sample);
  assert.equal(failed.status, 'fault');
  assert.equal(typeof failed.fault, 'string');
  assert.ok(failed.fault.length);
  if (code[0].op === 'add') assert.equal(failed.registers[0], 32);
  assert.deepEqual(machine.step(sample), {...failed, timeMs: 2});
}
const prefix = Array(63).fill(add(1));
assert.equal(make(...prefix, wait(2)).step(sample).status, 'waiting');
assert.equal(make(...prefix, add(1)).step(sample).status, 'halted');
assert.equal(make(...prefix, add(1), halt).step(sample).status, 'fault');
console.log('Virtual MCU tests passed');

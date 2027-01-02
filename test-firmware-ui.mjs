import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { session, formatSerial, checkSize, runTimer } from './dist/firmware-app.mjs';

checkSize(1024 ** 2);
assert.throws(() => checkSize(1024 ** 2 + 1), /1 MiB/);
assert.equal(formatSerial([65, 0, 255]), '41 00 ff'.padEnd(48) + ' │ A..');

const calls = [];
let cycles = 0, drains = 0;
const ports = { D: { pin: 4, ddr: 0, port: 0 } };
const ui = session({
  model: 'ATmega328P', frequencyHz: 16000000,
  setPin(...args) { calls.push(args); },
  setAnalog(...args) { calls.push(args); },
  runCycles(n) {
    if (n) cycles += n + 1;
    return { cycles, ports };
  },
  readSerial() {
    return drains++ ? Uint8Array.of(66) : new Uint8Array(5000).fill(65);
  }
}, 'test.hex');
ui.digital('D', 2, true);
ui.advance(16000);
ui.analog(0, 1.25);
assert.deepEqual(calls, [['D', 2, true], [0, 1.25]]);
assert.equal(ui.seconds, 16001 / 16000000);
assert.equal(ui.trace().events.at(-1).cycles, 16001);
assert.equal(ui.state.ports.D.pin, 4);
ui.advance(1);
assert.equal(drains, 2);
assert.equal(ui.transmitted, 5001);
assert.equal(ui.trace().serial.length, 4096);
assert.ok(ui.log.endsWith('AB'));
const expected = structuredClone(ui.trace());
const trace = ui.trace();
ports.D.pin = 0;
ui.state.ports.D.pin = 1;
trace.state.ports.D.pin = 2;
assert.equal(trace.events.at(-1).ports.D.pin, 4);
trace.events.at(-1).ports.D.pin = 3;
trace.events[0].high = false;
trace.serial.length = 0;
assert.deepEqual(ui.trace(), expected);
assert.deepEqual(ui.state, expected.state);
for (const n of [-1, 0, 1.5, 16001, NaN]) assert.throws(() => ui.advance(n), RangeError);
for (let i = 0; i < 2050; i++) ui.digital('B', 0, false);
assert.equal(ui.trace().events.length, 2048);
assert.equal(ui.trace().dropped, 6);

const page = new EventTarget();
const intervals = new Set();
page.setInterval = callback => {
  intervals.add(callback);
  return callback;
};
page.clearInterval = callback => intervals.delete(callback);
let pauses = 0, advanced = 0;
const timer = runTimer(page, n => advanced += n, () => pauses++);
for (let i = 1; i <= 2; i++) {
  timer.run();
  timer.run();
  assert.equal(intervals.size, 1);
  for (const tick of intervals) tick();
  assert.equal(advanced, i * 16000);
  page.dispatchEvent(new Event('pagehide'));
  assert.equal(intervals.size, 0);
  assert.equal(pauses, i);
}
console.log('Firmware UI helper checks passed');

const native = await import('avr8js');
const avr = await import('./dist/vendor/avr8js.mjs');
const { createAvrFirmware } = await import('./dist/avr-firmware.mjs');
for (const name of ['blink.hex', 'io.hex']) {
  const hex = await readFile('./dist/firmware-fixtures/' + name, 'utf8');
  assert.equal(hex, await readFile('./fixtures/avr/' + name, 'utf8'));
  const live = session(createAvrFirmware(hex, avr), name);
  const reference = createAvrFirmware(hex, native);
  reference.setPin('D', 2, true);
  reference.setAnalog(0, 1.25);
  live.digital('D', 2, true);
  live.analog(0, 1.25);
  live.advance(16000);
  assert.deepEqual(live.state, reference.runCycles(16000));
  assert.deepEqual(live.trace().serial, Array.from(reference.readSerial().slice(-4096)));
  assert.ok(live.state.cycles >= 16000);
  assert.equal(live.seconds, live.state.cycles / 16000000);
  assert.deepEqual(Object.keys(live.state.ports), ['B', 'C', 'D']);
  assert.equal(live.trace().firmware.model, 'ATmega328P');
}
console.log('Bundled AVR fixture checks passed');

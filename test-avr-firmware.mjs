import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAvrHex, createAvrFirmware } from './dist/avr-firmware.mjs';

// Synthetic records for parser and adapter guard tests only.
const end = ':00000001FF';
const data = ':020000001234B8';
const image = (...records) => records.join('\r\n') + '\r\n';
const words = parseAvrHex(image(':020000020001FB', data, ':020000040000FA', ':017FFF00552C', end));
assert.equal(words.length, 16384);
assert.equal(words[0], 0xffff);
assert.equal(words[8], 0x3412);
assert.equal(words.at(-1), 0x55ff);
for (const [record, reason] of [
  [':020000001234B9', /checksum/],
  [':010000001234B8', /length/],
  [':01000000GGFF', /format/],
  [':027FFF00000080', /outside flash/],
  [':020000040001F9', /outside flash/],
  [':020001020001FA', /extended address/],
  [':0400000500000000F7', /unsupported/],
  [':00000101FE', /invalid EOF/]
]) assert.throws(() => parseAvrHex(image(record, end)), reason);
assert.throws(() => parseAvrHex(image(data, data, end)), /overlapping/);
assert.throws(() => parseAvrHex(image(data, end, data)), /after EOF/);
assert.throws(() => parseAvrHex(data), /requires/);
assert.throws(() => parseAvrHex(end), /requires/);
assert.throws(() => parseAvrHex('x'.repeat(1024 ** 2 + 1)), /1 MiB/);
console.log('AVR HEX validation passed');

let cpu, uart, steps = 0;
const mock = {
  CPU: class {
    constructor() { cpu = this; this.cycles = 0; }
    tick() {}
  },
  AVRIOPort: class {},
  AVRTimer: class {},
  AVRADC: class { channelValues = new Array(6); },
  AVRUSART: class { constructor() { uart = this; } },
  avrInstruction() { assert.equal(++steps, 1, 'Retried stalled CPU'); }
};
const guarded = createAvrFirmware(image(data, end), mock);
assert.throws(() => guarded.runCycles(1), /did not advance/);
for (const invalid of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
  cpu.cycles = invalid;
  assert.throws(() => guarded.runCycles(0), /cycle counter/);
  cpu.cycles = 0;
  mock.avrInstruction = () => { cpu.cycles = invalid; };
  assert.throws(() => guarded.runCycles(1), /cycle counter/);
}
cpu.cycles = Number.MAX_SAFE_INTEGER;
assert.throws(() => guarded.runCycles(1), /cycle counter/);
const stream = Uint8Array.from({ length: 131079 }, (_, i) => i % 251);
for (const byte of stream) uart.onByteTransmit(byte);
assert.deepEqual(guarded.readSerial(), stream.slice(-65536));
assert.equal(guarded.readSerial().length, 0);
uart.onByteTransmit(42);
assert.deepEqual(guarded.readSerial(), Uint8Array.of(42));
console.log('Cycle and UART guards passed');

const avr = await import('avr8js');
function load(name) {
  const path = new URL(`./fixtures/avr/${name}.hex`, import.meta.url);
  return createAvrFirmware(readFileSync(path, 'utf8'), avr);
}

const blink = load('blink');
for (const n of [-1, 0.5, NaN, Infinity, 16_000_001]) {
  assert.throws(() => blink.runCycles(n), RangeError);
}
let state = blink.runCycles(0);
assert.equal(state.cycles, 0);
const edges = [];
while (state.cycles < 70000 && edges.length < 5) {
  const previous = state;
  state = blink.runCycles(1);
  assert.ok(state.cycles > previous.cycles && state.cycles <= previous.cycles + 4);
  const b = state.ports.B;
  if ((previous.ports.B.pin ^ b.pin) & 32) {
    assert.equal(b.ddr & 32, 32);
    assert.equal(b.pin & 32, b.port & 32);
    edges.push(state.cycles);
  }
}
assert.equal(edges.length, 5);
for (let i = 1; i < edges.length; i++) {
  const elapsed = edges[i] - edges[i - 1];
  // 1 ms plus loop branch and PORTB read/XOR/write overhead.
  assert.ok(elapsed >= 16000 && elapsed <= 16016, `PB5 interval ${elapsed}`);
}
console.log('PB5 edges at cycles', edges);

const io = load('io');
assert.throws(() => io.setPin('D', 8, true), RangeError);
assert.throws(() => io.setAnalog(0, 5.1), RangeError);
for (const [high, volts] of [[true, 1.25], [false, 1.25], [false, 3.75], [true, 3.75], [false, 0]]) {
  io.setPin('D', 2, high);
  io.setAnalog(0, volts);
  const { ports, cycles } = io.runCycles(100000);
  assert.equal(ports.D.ddr & 4, 0);
  assert.equal(ports.D.pin & 4, high ? 4 : 0);
  const expected = Number(high) + (volts > 2.5 ? 2 : 0);
  assert.equal(ports.B.ddr & 3, 3);
  assert.equal(ports.B.port & 3, expected);
  assert.equal(ports.B.pin & 3, expected);
  const samples = io.readSerial();
  assert.ok(samples.length >= 2);
  assert.equal(io.readSerial().length, 0);
  for (const sample of samples.slice(-2)) {
    assert.ok(Math.abs(sample - volts * 255 / 5) <= 1, `ADC sample ${sample} at ${volts} V`);
  }
  console.log({ cycles, high, volts, portB: ports.B.port, sample: samples.at(-1) });
}

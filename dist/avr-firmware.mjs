const FLASH = 32768;
const HZ = 16_000_000;
const MAX_CYCLES = HZ;

// Accept byte data, EOF, extended segment and extended linear addresses.
// Start records are unsupported. Execution always starts at the reset vector.
export function parseAvrHex(hex) {
  if (typeof hex !== 'string') throw new TypeError('Expected Intel HEX text');
  if (hex.length > 1024 * 1024) throw new RangeError('Intel HEX exceeds 1 MiB');
  const program = new Uint16Array(FLASH / 2).fill(0xffff);
  const written = new Uint8Array(FLASH);
  let base = 0, eof = false, bytes = 0;
  const lines = hex.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  for (const [i, line] of lines.entries()) {
    function fail(reason) {
      throw new Error(`HEX line ${i + 1}: ${reason}`);
    }
    if (eof) fail('record after EOF');
    if (line.length > 521 || !/^:(?:[\da-f]{2}){5,260}$/i.test(line)) fail('invalid format');
    const record = line.slice(1).match(/../g).map(pair => parseInt(pair, 16));
    const [size, hi, lo, type] = record;
    const offset = hi * 256 + lo;
    if (size + 5 !== record.length) fail('invalid length');
    if (record.reduce((sum, n) => sum + n, 0) & 255) fail('invalid checksum');
    if (type === 0) {
      const start = base + offset;
      if (start >= FLASH || start + size > FLASH) fail('outside flash');
      for (let j = 0; j < size; j++) {
        const address = start + j;
        if (written[address]) fail('overlapping data');
        written[address] = 1;
        bytes++;
        const shift = (address & 1) * 8;
        const word = address >> 1;
        program[word] = (program[word] & ~(255 << shift)) | (record[4 + j] << shift);
      }
    } else if (type === 1) {
      if (size || offset) fail('invalid EOF');
      eof = true;
    } else if (type === 2 || type === 4) {
      if (size !== 2 || offset) fail('invalid extended address');
      base = (record[4] * 256 + record[5]) * (type === 2 ? 16 : 65536);
      if (base >= FLASH) fail('base outside flash');
    } else {
      fail('unsupported record type');
    }
  }
  if (!eof || !bytes) throw new Error('HEX requires data and EOF');
  return program;
}

function checkRange(value, max) {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new RangeError(`Expected integer in 0..${max}`);
  }
}

function checkCycles(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid CPU cycle counter');
}

// ATmega328P register model only. External inputs are ideal logic levels.
export function createAvrFirmware(hex, avr) {
  const cpu = new avr.CPU(parseAvrHex(hex), 2048);
  const ports = new Map();
  for (const name of ['B', 'C', 'D']) {
    const config = avr[`port${name}Config`];
    ports.set(name, new avr.AVRIOPort(cpu, config));
  }
  for (const config of [avr.timer0Config, avr.timer1Config, avr.timer2Config]) {
    new avr.AVRTimer(cpu, config);
  }
  const adc = new avr.AVRADC(cpu, avr.adcConfig);
  if (!(adc.channelValues?.length >= 6)) {
    throw new Error('Expected AVR8js ADC channels');
  }
  const uart = new avr.AVRUSART(cpu, avr.usart0Config, HZ);
  // If the reader falls behind, overwrite the oldest bytes and keep the latest 65,536.
  const serial = new Uint8Array(65536);
  let next = 0, queued = 0;
  uart.onByteTransmit = byte => {
    serial[next] = byte;
    next = (next + 1) % serial.length;
    if (queued < serial.length) queued++;
  };

  // PINx, DDRx and PORTx occupy consecutive data-space registers.
  function registers(address) {
    return { pin: cpu.data[address], ddr: cpu.data[address + 1], port: cpu.data[address + 2] };
  }
  return {
    model: 'ATmega328P',
    frequencyHz: HZ,
    setPin(name, bit, high) {
      if (!ports.has(name) || typeof high !== 'boolean') throw new TypeError('Invalid port or level');
      checkRange(bit, name === 'C' ? 6 : 7);
      ports.get(name).setPin(bit, high);
    },
    setAnalog(channel, volts) {
      checkRange(channel, 5);
      if (!Number.isFinite(volts) || volts < 0 || volts > 5) throw new RangeError('Expected 0..5 V');
      adc.channelValues[channel] = volts;
    },
    readSerial() {
      const result = new Uint8Array(queued);
      if (queued > next) result.set(serial.subarray(next));
      result.set(serial.subarray(0, next), queued - next);
      next = queued = 0;
      return result;
    },
    runCycles(count) {
      checkRange(count, MAX_CYCLES);
      let cycles = cpu.cycles;
      checkCycles(cycles);
      const target = cycles + count;
      checkCycles(target);
      while (cycles < target) {
        avr.avrInstruction(cpu);
        cpu.tick();
        const previous = cycles;
        cycles = cpu.cycles;
        checkCycles(cycles);
        if (cycles <= previous) throw new Error('CPU cycle counter did not advance');
      }
      return {
        cycles,
        ports: { B: registers(0x23), C: registers(0x26), D: registers(0x29) }
      };
    }
  };
}

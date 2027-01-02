// Educational instruction model. Only waits and step boundaries measure time.
const integer = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;
const pwmPins = [3, 5, 6];

function check(valid) {
  if (!valid) throw new TypeError('Invalid virtual MCU program or inputs');
}

// Read only own JSON data properties, without invoking accessors.
function field(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  check(descriptor?.enumerable && Object.hasOwn(descriptor, 'value'));
  return descriptor.value;
}

function record(object, keys) {
  check(object !== null && typeof object === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(object)) &&
    Reflect.ownKeys(object).length === keys.length);
  return Object.fromEntries(keys.map(key => [key, field(object, key)]));
}

function array(value, min, max, validate) {
  check(Array.isArray(value) && integer(value.length, min, max) &&
    Reflect.ownKeys(value).length === value.length + 1);
  return Array.from({length: value.length}, (_, i) => validate(field(value, i)));
}

const operands = {
  set: ['reg', 'value'], add: ['reg', 'value'],
  pinMode: ['pin', 'mode'], digitalRead: ['pin', 'reg'],
  digitalWrite: ['pin', 'reg'], pwmWrite: ['pin', 'reg'],
  analogRead: ['channel', 'reg'], jump: ['target'],
  iflt: ['reg', 'value', 'target'], ifgt: ['reg', 'value', 'target'],
  wait: ['ms'], serial: ['reg'], halt: []
};

function compile(program) {
  const {schema, instructions} = record(program, ['schema', 'instructions']);
  check(schema === 'aura-mcu-v1');
  const valid = {
    reg: x => integer(x, 0, 7), pin: x => integer(x, 0, 7),
    value: x => integer(x, -2147483648, 2147483647),
    mode: x => x === 'input' || x === 'output',
    channel: x => integer(x, 0, 3), ms: x => integer(x, 1, 60000),
    target: x => integer(x, 0, instructions.length - 1)
  };
  return array(instructions, 1, 256, item => {
    check(item !== null && typeof item === 'object');
    const op = field(item, 'op');
    check(typeof op === 'string' && Object.hasOwn(operands, op));
    const instruction = record(item, ['op', ...operands[op]]);
    for (const key of operands[op]) check(valid[key](instruction[key]));
    if (op === 'pwmWrite') check(pwmPins.includes(instruction.pin));
    return instruction;
  });
}

function inputsForStep(inputs) {
  const {digital, analog} = record(inputs, ['digital', 'analog']);
  return {
    digital: array(digital, 8, 8, x => {
      check(typeof x === 'boolean');
      return Number(x);
    }),
    analog: array(analog, 4, 4, x => {
      check(Number.isFinite(x) && x >= 0 && x <= 3.3);
      // 1023 / 3.3 = 310. Compare in volts to preserve half-code ties.
      const lower = Math.floor(x * 310);
      return x >= (lower + 0.5) / 310 ? lower + 1 : lower + 0;
    })
  };
}

const inputPin = () => ({mode: 'input', level: null, duty: null});

export function createVirtualMcu(program) {
  const code = compile(program);
  const registers = Array(8).fill(0);
  const pins = Array.from({length: 8}, inputPin);
  const serial = [];
  let timeMs = 0, pc = 0, wake = 0, halted = false, fault = null;

  function snapshot() {
    const status = fault ? 'fault' : halted ? 'halted' : timeMs < wake ? 'waiting' : 'ready';
    return {
      timeMs, pc, status, fault, registers: [...registers],
      pins: pins.map(pin => {
        if (pin.duty === null) return {...pin};
        // Sample the commanded duty at the returned 1 ms boundary.
        const level = Number((timeMs % 10) * 255 < pin.duty * 10);
        return {...pin, level};
      }),
      serial: serial.map(entry => ({...entry}))
    };
  }

  function execute({digital, analog}) {
    for (let count = 0; count < 64; count++) {
      if (pc === code.length) {
        halted = true;
        return;
      }
      const {op, reg, value, pin, mode, channel, target, ms} = code[pc];
      const port = pins[pin];
      const current = registers[reg];
      let next = pc + 1;
      switch (op) {
        case 'set': registers[reg] = value | 0; break;
        case 'add': registers[reg] = (current + value) | 0; break;
        case 'pinMode':
          pins[pin] = mode === 'input' ? inputPin() : {mode, level: 0, duty: null};
          break;
        case 'digitalRead':
          if (port.mode !== 'input') {
            fault = 'digitalRead requires input mode';
            return;
          }
          registers[reg] = digital[pin];
          break;
        case 'digitalWrite':
        case 'pwmWrite':
          if (port.mode !== 'output') {
            fault = op + ' requires output mode';
            return;
          }
          if (op === 'pwmWrite' && !integer(current, 0, 255)) {
            fault = 'PWM duty outside 0..255';
            return;
          }
          port.duty = op === 'pwmWrite' ? current : null;
          port.level = Number(current !== 0);
          break;
        case 'analogRead': registers[reg] = analog[channel]; break;
        case 'jump': next = target; break;
        case 'iflt': if (current < value) next = target; break;
        case 'ifgt': if (current > value) next = target; break;
        case 'serial':
          serial.push({timeMs, value: current});
          if (serial.length > 64) serial.shift();
          break;
        case 'wait':
          pc = next;
          wake = timeMs + ms;
          return;
        case 'halt':
          pc = next;
          halted = true;
          return;
      }
      pc = next;
    }
    if (pc === code.length) halted = true;
    else fault = 'Instruction budget exceeded';
  }

  function step(inputs) {
    const sample = inputsForStep(inputs);
    if (!halted && !fault && timeMs >= wake) execute(sample);
    timeMs++;
    return snapshot();
  }

  return {snapshot, step};
}

const speedLimit = 240 * Math.PI;
const comparisons = new Map([
  ['<', (a,b) => a < b], ['<=', (a,b) => a <= b],
  ['>', (a,b) => a > b], ['>=', (a,b) => a >= b]
]);

// Read only enumerable own data properties. Never run program getters or
// silently drop extra keys while canonicalizing the input.
function data(obj, key) {
  const d = Object.getOwnPropertyDescriptor(obj, key);
  if (!d?.enumerable || !Object.hasOwn(d, 'value')) throw new TypeError('Invalid property ' + key);
  return d.value;
}

function record(obj, keys) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(obj)) ||
      Reflect.ownKeys(obj).length !== keys.length) throw new TypeError('Expected ' + keys.join(', '));
  return Object.fromEntries(keys.map(key => [key, data(obj, key)]));
}

function list(arr, limit = Infinity) {
  if (!Array.isArray(arr) || arr.length > limit || Reflect.ownKeys(arr).length !== arr.length + 1)
    throw new TypeError('Expected dense array of at most ' + limit + ' entries');
  return Array.from({length: arr.length}, (_,i) => data(arr, String(i)));
}

function ids(arr) {
  const result = new Set(list(arr));
  if (result.size !== arr.length || [...result].some(id => typeof id !== 'string'))
    throw new TypeError('Expected unique string IDs');
  return result;
}

function bound(value, min, max, name) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError('Invalid ' + name);
}

function integer(value, min, max, name) {
  if (!Number.isSafeInteger(value)) throw new RangeError('Invalid ' + name);
  bound(value, min, max, name);
}

const shapes = new Map([
  ['position', ['op','joint','target','maxTorque','maxSpeed']],
  ['velocity', ['op','joint','target','maxTorque']],
  ['off', ['op','joint']],
  ['wait', ['op','cycles']],
  ['until', ['op','sensor','field','comparison','threshold','timeoutCycles']],
  ['end', ['op']]
]);

function canonical(program, joints, sensors) {
  const {schema, steps} = record(program, ['schema','steps']);
  if (schema !== 'aura-controller-v1') throw new TypeError('Invalid controller schema');
  const input = list(steps, 128);
  if (!input.length) throw new TypeError('Missing end');
  return {schema, steps: input.map((raw, index) => {
    const op = data(raw, 'op');
    if (!shapes.has(op)) throw new TypeError('Invalid instruction at ' + index);
    const s = record(raw, shapes.get(op));
    if ((op === 'end') !== (index === input.length - 1)) throw new TypeError('Expected one final end');
    if ('joint' in s && !joints.has(s.joint)) throw new TypeError('Unknown joint');
    if (op === 'position' || op === 'velocity') {
      const limit = op === 'position' ? Math.PI : speedLimit;
      bound(s.target, -limit, limit, 'target');
      bound(s.maxTorque, 0, 1e12, 'maxTorque');
      if (op === 'position') bound(s.maxSpeed, 0, speedLimit, 'maxSpeed');
    } else if (op === 'wait') {
      integer(s.cycles, 1, 36000, 'cycles');
    } else if (op === 'until') {
      if (!sensors.has(s.sensor) || !['distance','angle','speed'].includes(s.field) ||
          !comparisons.has(s.comparison) || !Number.isFinite(s.threshold))
        throw new TypeError('Invalid sensor condition');
      integer(s.timeoutCycles, 1, 36000, 'timeoutCycles');
    }
    return s;
  })};
}

export function validateProgram(program, jointIds, sensorIds) {
  return canonical(program, ids(jointIds), ids(sensorIds));
}

function describe(error) {
  try { return String(error?.message ?? error); }
  catch { return 'unknown error'; }
}

export function createController({world, rig, program, jointIds, sensorIds, periodTicks = 4}) {
  const joints = ids(jointIds);
  const {steps} = canonical(program, joints, ids(sensorIds));
  integer(periodTicks, 1, Number.MAX_SAFE_INTEGER, 'periodTicks');
  for (const name of ['snapshot','step','setMotor','setServo'])
    if (typeof world?.[name] !== 'function') throw new TypeError('Missing world.' + name);
  if (typeof rig?.sample !== 'function' || typeof rig.reset !== 'function')
    throw new TypeError('Invalid sensor rig');

  let ticks = 0, pc = 0, status = 'ready', fault = null, remaining = null;
  let state, readings, operation, halted = false;

  function disarm() {
    const failures = [];
    for (const joint of joints) {
      try { world.setMotor(joint, 0, 0); }
      catch (error) { failures.push('Disarm failed for ' + joint + ': ' + describe(error)); }
    }
    return failures.join('; ');
  }

  // Keep an owned checkpoint even if a failed step corrupts the live world.
  function capture() {
    operation = 'world.snapshot';
    state = structuredClone(world.snapshot());
  }

  function sample() {
    operation = 'rig.sample';
    const result = rig.sample(structuredClone(state));
    readings = Array.isArray(result?.readings) ? structuredClone(result.readings) : [];
  }

  const initialFailure = disarm();
  if (initialFailure) throw new Error(initialFailure);
  try {
    operation = 'rig.reset';
    rig.reset();
    capture();
    sample();
  } catch (error) {
    const failure = disarm();
    throw new Error([operation + ': ' + describe(error), failure].filter(Boolean).join('; '), {cause:error});
  }

  function finish(reason = null) {
    const failure = disarm();
    halted = Boolean(failure);
    fault = [reason, failure].filter(Boolean).join('; ') || null;
    status = fault === null ? 'completed' : 'fault';
  }

  // Entry consumes no cycles. At the deadline the reading gets the last chance.
  function runBoundary() {
    while (status === 'running') {
      const s = steps[pc];
      operation = s.op + ' at instruction ' + pc + (s.joint ? ' for ' + s.joint : '');
      switch (s.op) {
        case 'position': world.setServo(s.joint, s.target, s.maxTorque, s.maxSpeed); break;
        case 'velocity': world.setMotor(s.joint, s.target, s.maxTorque); break;
        case 'off': world.setMotor(s.joint, 0, 0); break;
        case 'wait':
          remaining = remaining === null ? s.cycles : remaining - 1;
          if (remaining > 0) return;
          break;
        case 'until': {
          const value = readings.find(r => r?.id === s.sensor)?.[s.field];
          if (Number.isFinite(value) && comparisons.get(s.comparison)(value, s.threshold)) break;
          remaining = remaining === null ? s.timeoutCycles : remaining - 1;
          if (remaining === 0) finish('Timeout at instruction ' + pc + ' waiting for ' + s.sensor);
          return;
        }
        case 'end': return finish();
      }
      remaining = null;
      pc++;
    }
  }

  function fail(error) {
    halted = true;
    status = 'fault';
    const failure = disarm();
    fault = [fault, operation + ': ' + describe(error), failure].filter(Boolean).join('; ');
  }

  function snapshot() {
    if (!halted) {
      try { capture(); }
      catch (error) { fail(error); }
    }
    return structuredClone({state, readings, pc, status, fault, ticks});
  }

  function step(count = 1) {
    integer(count, 0, Math.min(1_000_000, Number.MAX_SAFE_INTEGER - ticks), 'count');
    try {
      if (count && status === 'ready') {
        status = 'running';
        runBoundary(); // reuse the constructor's tick-zero sample
      }
      // Successful end and timeout leave the mechanism free to coast.
      for (let i = 0; i < count && !halted; i++) {
        operation = 'world.step';
        world.step(1);
        capture();
        ticks++;
        if (ticks % periodTicks === 0) {
          sample();
          runBoundary();
        }
      }
    } catch (error) {
      fail(error);
    }
    return snapshot();
  }
  return {step, snapshot};
}

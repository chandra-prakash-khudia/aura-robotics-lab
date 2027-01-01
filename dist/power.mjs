// SI except capacity (Ah), chemical energy (Wh), fractional SOC and duty.
// Ideal averaged one-quadrant PWM, linear DC motor, no inductance or heating.
export const DT = 1 / 240;
export const DEFAULT_CONFIG = Object.freeze({
  cells: 3, capacityAh: 1.5, internalResistance: .08, resistance: .35,
  torqueConstant: .025, inertia: .0001, viscousFriction: .00015,
  loadTorque: .015, initialSOC: 1
});
const bounds = {
  cells: [1, 8], capacityAh: [.1, 20], internalResistance: [0, 1],
  resistance: [.05, 10], torqueConstant: [.001, .2], inertia: [.00001, .05],
  viscousFriction: [0, .02], loadTorque: [0, 2], initialSOC: [0, 1]
};

// Zero means empty. Positive initial fractions below 1e-12 are outside
// the model's meaningful charge resolution. This is not a discharge cutoff.
export function validateConfig(partial = {}) {
  if (!partial || typeof partial !== 'object' || Array.isArray(partial) ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(partial)))
    throw new TypeError('Expected a plain power configuration');
  const config = {...DEFAULT_CONFIG};
  for (const key of Reflect.ownKeys(partial)) {
    if (!Object.hasOwn(bounds, key)) throw new RangeError('Unknown power setting ' + String(key));
    const [min, max] = bounds[key];
    const value = partial[key];
    if (!Number.isFinite(value) || value < min || value > max ||
        (key === 'cells' && !Number.isInteger(value)))
      throw new RangeError('Invalid power setting ' + key);
    if (key === 'initialSOC' && value > 0 && value < 1e-12)
      throw new RangeError('initialSOC must be zero or at least 1e-12');
    config[key] = value;
  }
  return config;
}

// Kahan summation carries rounding error forward even when SOC looks unchanged.
function accumulator() {
  let total = 0, error = 0;
  return {
    add(value) {
      if (!value) return;
      const adjusted = value - error;
      const next = total + adjusted;
      error = (next - total) - adjusted;
      total = next;
    },
    remaining(limit) { return (limit - total) + error; },
    get value() { return total; }
  };
}

// Use time/J throughout, including charge/J for the depletion search.
function fallTime(delta, drag, damping) {
  if (delta <= 0) return 0;
  if (!drag) return Infinity;
  const linear = delta / drag;
  const x = damping * linear;
  if (x >= 1) return Infinity;
  return x > 0 ? linear * (-Math.log1p(-x) / x) : linear;
}

export function createPowerLab(config = {}) {
  const settings = validateConfig(config);
  const {cells, capacityAh, internalResistance, resistance, torqueConstant: K,
    inertia: J, viscousFriction: b, loadTorque, initialSOC} = settings;
  const capacity = 3600 * capacityAh / J;
  const budget = initialSOC * capacity;
  const interval = DT / J;
  let tick, soc, omega, duty, consumed, energy;

  function reset() {
    tick = omega = duty = 0;
    soc = initialSOC;
    consumed = accumulator();
    energy = accumulator();
  }
  reset();

  function setDuty(value) {
    if (!Number.isFinite(value)) throw new RangeError('Expected finite duty');
    duty = Math.max(0, Math.min(1, value));
  }

  const voltage = () => cells * (3 + 1.2 * soc);
  const effectiveR = () => resistance + duty * duty * internalResistance;

  function snapshot() {
    const ocv = voltage();
    const backEmf = K * omega;
    const motorCurrent = soc > 0 ? Math.max(0, (duty * ocv - backEmf) / effectiveR()) : 0;
    const batteryCurrent = duty * motorCurrent;
    const busVoltage = ocv - batteryCurrent * internalResistance;
    const motorVoltage = duty * busVoltage;
    const motorTorque = K * motorCurrent;
    return {
      tick, t: tick * DT, soc, omega, duty, ocv, busVoltage, motorVoltage,
      motorCurrent, batteryCurrent, backEmf, motorTorque,
      batteryPower: ocv * batteryCurrent,
      terminalPower: busVoltage * batteryCurrent,
      motorPower: motorVoltage * motorCurrent,
      copperLoss: resistance * motorCurrent ** 2,
      internalLoss: internalResistance * batteryCurrent ** 2,
      mechanicalPower: motorTorque * omega,
      loadPower: loadTorque * omega,
      frictionPower: b * omega ** 2,
      energyWh: energy.value, depleted: soc === 0
    };
  }

  function coast(speed, time) {
    const x = b * time;
    const decay = x ? -Math.expm1(-x) / x : 1;
    return Math.max(0, speed * Math.exp(-x) - loadTorque * time * decay);
  }

  function step() {
    tick++;
    const ocv = voltage();
    const drive = duty * ocv;
    const cutoff = drive / K;
    const delay = fallTime(omega - cutoff, loadTorque + b * omega, b);
    if (!drive || !soc || delay >= interval) {
      omega = coast(omega, interval);
      return;
    }
    // Freeze OCV and conduct only below the back-EMF cutoff.
    const duration = interval - delay;
    const start = Math.min(omega, cutoff);
    const R = effectiveR();
    const damping = b + K * K / R;
    const torque = K * drive / R - loadTorque;
    const net = torque - damping * start;
    const stop = torque < 0 ? fallTime(start, -net, damping) : Infinity;

    function advance(time) {
      const moving = Math.min(time, stop);
      const x = moving * damping;
      const factor = -Math.expm1(-x);
      const meanFactor = x < 1e-5 ? x * (.5 - x / 6) : 1 - factor / x;
      const mean = start + net / damping * meanFactor;
      const change = moving * (x ? factor / x : 1) * net;
      const speed = time >= stop ? 0 : Math.max(0, start + change);
      const charge = moving * (duty * Math.max(0, drive - K * mean) / R)
        + (time - moving) * (duty * drive / R);
      return {speed, charge};
    }

    const available = consumed.remaining(budget);
    const end = advance(duration);
    const used = Math.min(end.charge, available);
    consumed.add(used);
    if (end.charge >= available) {
      let lo = 0, hi = duration;
      while (true) {
        const mid = (lo + hi) / 2;
        if (mid === lo || mid === hi) break;
        if (advance(mid).charge < available) lo = mid;
        else hi = mid;
      }
      omega = coast(advance(hi).speed, duration - hi);
      soc = 0;
    } else {
      omega = end.speed;
      soc = Math.max(0, consumed.remaining(budget) / capacity);
    }
    // Integrate linear OCV over actual charge, including a partial final step.
    energy.add(used * J / 3600 * (ocv + voltage()) / 2);
  }

  return {setDuty, step, reset, config: () => ({...settings}), snapshot};
}

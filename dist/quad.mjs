// SI units. World east/north/up, body forward/left/up. Body rates in rad/s.
// Ideal instantaneous rotors, isotropic viscous drag, no rotor airflow model.
export const DT = 1 / 120;
export const G = 9.80665;
export const DEFAULT_CONFIG = Object.freeze({
  mass: 1, arm: 0.23, maxThrust: 5, yawCoeff: 0.015,
  linearDrag: 0.15, angularDrag: 0.02, clearance: 0.08,
});

const bounds = {
  mass: [0.1, 10], arm: [0.05, 1], maxThrust: [0.1, 100],
  yawCoeff: [0, 0.1], linearDrag: [0, 5], angularDrag: [0, 1],
  clearance: [0.01, 0.5],
};

function fields(input, defaults) {
  if (!input || typeof input !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    throw new TypeError('Expected a plain object');
  }
  const result = { ...defaults };
  for (const key of Reflect.ownKeys(input)) {
    if (!Object.hasOwn(defaults, key)) throw new TypeError('Unknown field ' + String(key));
    result[key] = input[key];
  }
  return result;
}

export function validateConfig(config = {}) {
  const result = fields(config, DEFAULT_CONFIG);
  for (const [key, [min, max]] of Object.entries(bounds)) {
    const value = result[key];
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(key + ' must be finite and in [' + min + ', ' + max + ']');
    }
  }
  return result;
}

export function rotorLayout(config = {}) {
  const a = validateConfig(config).arm / Math.SQRT2;
  return [
    { position: [a, a, 0], yawSign: 1 },
    { position: [a, -a, 0], yawSign: -1 },
    { position: [-a, -a, 0], yawSign: 1 },
    { position: [-a, a, 0], yawSign: -1 },
  ];
}

function vector(input, length, name) {
  if (!Array.isArray(input) || input.length !== length) {
    throw new TypeError(name + ' requires an array of length ' + length);
  }
  return Array.from({ length }, (_, i) => {
    const value = input[i];
    if (!Number.isFinite(value)) throw new RangeError(name + ' requires finite numbers');
    return value;
  });
}

function normalize(q) {
  const scale = Math.max(...q.map(Math.abs));
  if (!scale || !Number.isFinite(scale)) throw new RangeError('Invalid quaternion');
  const scaled = q.map(v => v / scale);
  const norm = Math.hypot(...scaled);
  return scaled.map(v => v / norm);
}

// Right multiply body-to-world quaternion by the updated body-rate rotation.
function rotate([w, x, y, z], omega) {
  const half = Math.hypot(...omega) * DT / 2;
  const factor = half ? Math.sin(half) * DT / (2 * half) : DT / 2;
  const [a, b, c] = omega.map(v => v * factor);
  const d = Math.cos(half);
  return normalize([
    w*d - x*a - y*b - z*c, w*a + x*d + y*c - z*b,
    w*b - x*c + y*d + z*a, w*c + x*b - y*a + z*d,
  ]);
}

// Euler equation for Ix = Iy. Implicit drag handles small inertias.
// Center the -omega cross (I omega) term in roll/pitch to avoid artificial
// energy growth in free precession. Its yaw component vanishes by symmetry.
function rates([p, q, r], [ix, , iz], [mx, my, mz], drag) {
  const nextR = (iz*r + DT*mz) / (iz + DT*drag);
  const k = DT * (iz - ix) * (r + nextR) / 4;
  const a = ix + DT*drag;
  const b = ix*p + DT*mx - k*q;
  const c = ix*q + DT*my + k*p;
  const det = a*a + k*k;
  return [(a*b - k*c) / det, (k*b + a*c) / det, nextR];
}

export class QuadSimulation {
  #layout;
  #inertia;
  #state;

  constructor(config = {}) {
    const cfg = Object.freeze(validateConfig(config));
    Object.defineProperty(this, 'config', { value: cfg, enumerable: true });
    this.#layout = rotorLayout(cfg);
    // Half the mass at the hub, the rest equally divided among rotor tips.
    const ix = cfg.mass * cfg.arm ** 2 / 4;
    this.#inertia = [ix, ix, 2 * ix];
    this.reset();
  }

  reset(initial = {}) {
    const floor = this.config.clearance;
    const data = fields(initial, {
      position: [0, 0, floor], velocity: [0, 0, 0],
      quaternion: [1, 0, 0, 0], omega: [0, 0, 0],
    });
    const position = vector(data.position, 3, 'position');
    if (position[2] < floor) throw new RangeError('Initial position below clearance');
    const velocity = vector(data.velocity, 3, 'velocity');
    // A finite speed can still overflow the reported drag force.
    if (velocity.some(v => !Number.isFinite(v * this.config.linearDrag))) {
      throw new RangeError('Initial drag force exceeds numeric range');
    }
    const quaternion = normalize(vector(data.quaternion, 4, 'quaternion'));
    const omega = vector(data.omega, 3, 'omega');
    const grounded = position[2] === floor && velocity[2] === 0;
    this.#state = {
      position, velocity, quaternion, omega, grounded,
      commands: [0, 0, 0, 0], tick: 0, contactCount: 0,
    };
  }

  setCommands(commands) {
    this.#state.commands = vector(commands, 4, 'commands').map(u => Math.max(0, Math.min(1, u)));
  }

  hoverCommand() {
    const u = Math.sqrt(this.config.mass * G / (4 * this.config.maxThrust));
    return u > 1 ? null : u;
  }

  #loads() {
    const cfg = this.config;
    const { commands, quaternion: [w, x, y, z], velocity, omega } = this.#state;
    const thrusts = commands.map(u => cfg.maxThrust * u ** 2);
    const motor = [0, 0, 0];
    let total = 0;
    this.#layout.forEach(({ position: [rx, ry], yawSign }, i) => {
      const f = thrusts[i];
      total += f;
      motor[0] += ry * f;
      motor[1] -= rx * f;
      motor[2] += yawSign * cfg.yawCoeff * f;
    });
    const axis = [2*(x*z + w*y), 2*(y*z - w*x), 1 - 2*(x*x + y*y)];
    const applied = axis.map(v => v * total);
    applied[2] -= cfg.mass * G;
    const forceWorld = applied.map((f, i) => f - cfg.linearDrag * velocity[i]);
    const torqueBody = motor.map((m, i) => m - cfg.angularDrag * omega[i]);
    return { thrusts, motor, applied, forceWorld, torqueBody };
  }

  step() {
    const s = this.#state;
    const cfg = this.config;
    const { applied, motor } = this.#loads();
    const omega = vector(rates(s.omega, this.#inertia, motor, cfg.angularDrag), 3, 'omega');
    const quaternion = rotate(s.quaternion, omega);
    const damping = 1 + DT*cfg.linearDrag / cfg.mass;
    const velocity = vector(s.velocity.map((v, i) =>
      (v + DT*applied[i] / cfg.mass) / damping), 3, 'velocity');
    const position = vector(s.position.map((x, i) => x + DT*velocity[i]), 3, 'position');

    // Flat floor at center clearance, no mesh, tipping or contact moments.
    // Inelastic normal impulse limits tangential impulse (mu = 0.5).
    const grounded = position[2] <= cfg.clearance && velocity[2] <= 0;
    if (grounded) {
      const speed = Math.hypot(velocity[0], velocity[1]);
      const fraction = speed ? Math.max(0, 1 + 0.5*velocity[2] / speed) : 0;
      velocity[0] *= fraction;
      velocity[1] *= fraction;
      velocity[2] = 0;
      position[2] = cfg.clearance;
    }
    this.#state = {
      position, velocity, quaternion, omega, grounded, commands: s.commands,
      tick: s.tick + 1, contactCount: s.contactCount + Number(grounded && !s.grounded),
    };
  }

  snapshot() {
    const s = this.#state;
    const { thrusts, forceWorld, torqueBody } = this.#loads();
    return {
      tick: s.tick, t: s.tick * DT, position: [...s.position], velocity: [...s.velocity],
      quaternion: [...s.quaternion], omega: [...s.omega], commands: [...s.commands],
      thrusts, forceWorld, torqueBody, inertia: [...this.#inertia],
      grounded: s.grounded, contactCount: s.contactCount,
    };
  }
}

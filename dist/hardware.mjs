// Illustrative X-quad assemblies. Mass in kg, distances in m, thrust in N
// per rotor, yawCoeff in N m per N. Battery V and Wh are metadata only.
// No electrical, propeller fit, structural or off-center load checks.
// A single rotor rating represents all four corners, so mixed sets can
// be weighed and saved but cannot supply a simulation configuration.
const corners = ['FL', 'FR', 'RR', 'RL'];
const schema = 'aura-build-v1';

function freezeTree(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

function checkCatalog(catalog) {
  const fields = {
    frame: ['arm', 'clearance', 'linearDrag', 'angularDrag'],
    rotor: ['maxThrust', 'yawCoeff'],
    battery: ['voltage', 'capacityWh'],
    controller: []
  };
  const ids = new Set();
  for (const [kind, extra] of Object.entries(fields)) {
    const parts = catalog[kind];
    if (!Array.isArray(parts) || parts.length < 3) throw new Error('Missing ' + kind + ' choices');
    for (const part of parts) {
      if (typeof part.id !== 'string' || !part.id.trim() || ids.has(part.id) ||
          typeof part.name !== 'string' || !part.name.trim()) {
        throw new Error('Invalid ' + kind + ' identity');
      }
      ids.add(part.id);
      for (const key of ['mass', ...extra]) {
        if (!Number.isFinite(part[key]) || part[key] <= 0) throw new Error('Invalid ' + key);
      }
    }
  }
  return freezeTree(catalog);
}

export const CATALOG = checkCatalog({
  frame: [
    {id:'compact', name:'Compact X', mass:0.12, arm:0.13, clearance:0.045, linearDrag:0.08, angularDrag:0.006},
    {id:'survey', name:'Survey X', mass:0.35, arm:0.25, clearance:0.09, linearDrag:0.18, angularDrag:0.018},
    {id:'cargo', name:'Cargo X', mass:0.94, arm:0.42, clearance:0.16, linearDrag:0.32, angularDrag:0.045}
  ],
  rotor: [
    {id:'light', name:'Light 5 N', mass:0.035, maxThrust:5, yawCoeff:0.012},
    {id:'standard', name:'Standard 10 N', mass:0.08, maxThrust:10, yawCoeff:0.018},
    {id:'lift', name:'Lift 28 N', mass:0.21, maxThrust:28, yawCoeff:0.026}
  ],
  battery: [
    {id:'pack3', name:'3S 1.5 Ah', mass:0.14, voltage:11.1, capacityWh:16.65},
    {id:'pack4', name:'4S 4 Ah', mass:0.43, voltage:14.8, capacityWh:59.2},
    {id:'pack6', name:'6S 10 Ah', mass:1.42, voltage:22.2, capacityWh:222}
  ],
  controller: [
    {id:'mini', name:'Mini board', mass:0.008},
    {id:'nav', name:'Navigation board', mass:0.035},
    {id:'dual', name:'Dual IMU module', mass:0.075}
  ]
});

function exactKeys(value, keys) {
  if (!value || typeof value !== 'object' || Reflect.ownKeys(value).length !== keys.length ||
      !keys.every(key => Object.hasOwn(value, key))) {
    throw new TypeError('Expected fields ' + keys.join(', '));
  }
}

function partFor(kind, id) {
  if (id === null) return null;
  const part = CATALOG[kind].find(item => item.id === id);
  if (!part) throw new TypeError('Unknown ' + kind + ' id');
  return part;
}

// Null explicitly marks an empty slot. Always copy in canonical slot order.
export function validateBuild(value) {
  exactKeys(value, ['frame', 'rotors', 'battery', 'controller', 'payloadMass']);
  const {frame, rotors, battery, controller, payloadMass} = value;
  if (!Array.isArray(rotors) || rotors.length !== 4) throw new TypeError('Expected four rotors');
  exactKeys(rotors, ['0', '1', '2', '3', 'length']);
  if (!Number.isFinite(payloadMass) || payloadMass < 0 || payloadMass > 5) {
    throw new RangeError('Payload must be between 0 and 5 kg');
  }
  partFor('frame', frame);
  partFor('battery', battery);
  partFor('controller', controller);
  const ids = corners.map((_, i) => partFor('rotor', rotors[i])?.id ?? null);
  return {frame, rotors:ids, battery, controller, payloadMass};
}

export const DEFAULT_BUILD = freezeTree(validateBuild({
  frame:'survey', rotors:Array(4).fill('standard'), battery:'pack4', controller:'nav', payloadMass:0
}));
export const EMPTY_BUILD = freezeTree(validateBuild({
  frame:null, rotors:Array(4).fill(null), battery:null, controller:null, payloadMass:0
}));

export function deriveBuild(value) {
  const build = validateBuild(value);
  const frame = partFor('frame', build.frame);
  const battery = partFor('battery', build.battery);
  const components = [];
  const errors = [];
  const warnings = [];

  function add(slot, part, position = [0, 0, 0]) {
    if (!part) {
      errors.push('Missing ' + slot);
      return;
    }
    const {id, name, mass} = part;
    components.push({slot, id, name, mass, position});
  }

  add('frame', frame);
  const a = frame ? frame.arm / Math.SQRT2 : 0;
  const positions = [[a,a,0], [a,-a,0], [-a,-a,0], [-a,a,0]];
  corners.forEach((slot, i) => {
    add(slot, partFor('rotor', build.rotors[i]), frame ? positions[i] : undefined);
  });
  add('battery', battery);
  add('controller', partFor('controller', build.controller));
  if (build.payloadMass > 0) add('payload', {id:'payload', name:'Payload', mass:build.payloadMass});

  if (new Set(build.rotors.filter(id => id !== null)).size > 1) {
    errors.push('All four rotors must use the same model');
  }
  const totalMass = components.reduce((sum, part) => sum + part.mass, 0);
  if (totalMass < 0.1 || totalMass > 10) errors.push('Total mass must be between 0.1 and 10 kg');

  const ready = errors.length === 0;
  let config = null;
  let thrustToWeight = null;
  let hoverCommand = null;
  if (ready) {
    const {arm, linearDrag, angularDrag, clearance} = frame;
    const {maxThrust, yawCoeff} = partFor('rotor', build.rotors[0]);
    config = {mass:totalMass, arm, maxThrust, yawCoeff, linearDrag, angularDrag, clearance};
    thrustToWeight = 4 * maxThrust / (totalMass * 9.80665);
    if (thrustToWeight >= 1) hoverCommand = Math.sqrt(1 / thrustToWeight);
    else warnings.push('Underpowered: maximum thrust is insufficient to hover');
  }
  return {
    build, components, totalMass, ready, errors, warnings, config, thrustToWeight, hoverCommand,
    batteryWh:battery?.capacityWh ?? null, voltage:battery?.voltage ?? null
  };
}

export function serializeBuild(build) {
  return JSON.stringify({schema, build:validateBuild(build)});
}

export function deserializeBuild(text) {
  if (typeof text !== 'string') throw new TypeError('Expected JSON text');
  const data = JSON.parse(text);
  exactKeys(data, ['schema', 'build']);
  if (data.schema !== schema) throw new TypeError('Unsupported build schema');
  return validateBuild(data.build);
}

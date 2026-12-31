/**
 * Right-handed XYZ, SI, Z up. Ballistic flight with timed floor impacts.
 * Sphere/AABB and sphere pairs use discrete endpoint contacts and can
 * tunnel. No general CCD, spin or stable stacking guarantee.
 * Boxes may touch but their interiors must be disjoint. Allow roundoff
 * at tangencies. Each snapshot reports impulses from the last tick only.
 */
export const DT = 1 / 240;
const G = 9.81;
const EPS = 1e-12;
const axes = [0, 1, 2];
const sub = (x, y) => x.map((v, i) => v - y[i]);
const dot = (x, y) => x.reduce((sum, v, i) => sum + v * y[i], 0);
const length = x => Math.hypot(...x);
const scale = (x, k) => x.map(v => v * k);
const clamp = (x, limit) => Math.max(-limit, Math.min(limit, x));
const byId = (a, b) => a.id - b.id;

function addScaled(x, y, k) {
  for (const i of axes) x[i] += k * y[i];
}

function boxOffset(p, box) {
  return sub(p, box.p).map((d, i) => d - clamp(d, box.h[i]));
}

function check(ok, field) {
  if (!ok) throw new TypeError('Invalid scene: ' + field);
}

function number(x, min, max) {
  check(Number.isFinite(x) && min <= x && x <= max, 'number outside range');
  return x;
}

function vector(x, min, max) {
  check(Array.isArray(x) && x.length === 3, 'expected XYZ vector');
  return axes.map(i => number(x[i], min, max));
}

export function validateScene(scene) {
  check(scene?.version === 1, 'version');
  const friction = number(scene.friction, 0, 1);
  const restitution = number(scene.restitution, 0, 1);
  const ids = new Set();

  function bodies(list, isBox) {
    check(Array.isArray(list) && list.length <= 32, 'body list');
    return Array.from({ length: list.length }, (_, i) => {
      const body = list[i];
      const id = number(body?.id, 1, 9999);
      check(Number.isInteger(id) && !ids.has(id), 'duplicate or fractional ID');
      ids.add(id);
      const p = vector(body.p, -20, 20);
      if (isBox) {
        const h = vector(body.h, 0.1, 5);
        check(p[2] >= h[2], 'box below floor');
        return { id, p, h };
      }
      const r = number(body.r, 0.1, 5);
      const m = number(body.m, 0.1, 100);
      const v = vector(body.v, -10, 10);
      check(length(v) <= 10, 'speed');
      check(p[2] >= r, 'sphere below floor');
      return { id, p, v, r, m };
    });
  }

  const boxes = bodies(scene.boxes, true);
  const spheres = bodies(scene.spheres, false);
  for (const a of boxes) {
    for (const b of boxes) {
      if (a.id >= b.id) continue;
      check(axes.some(i => Math.abs(a.p[i] - b.p[i]) + EPS >= a.h[i] + b.h[i]),
        'overlapping boxes');
    }
  }
  for (const a of spheres) {
    for (const b of boxes) {
      check(length(boxOffset(a.p, b)) + EPS >= a.r, 'sphere inside box');
    }
    for (const b of spheres) {
      if (a.id < b.id) check(length(sub(a.p, b.p)) + EPS >= a.r + b.r,
        'overlapping spheres');
    }
  }
  return { version: 1, friction, restitution, boxes, spheres };
}

function relative(a, b) {
  return b?.v ? sub(a.v, b.v) : a.v.slice();
}

function geometry(a, b, boxes) {
  if (!b) return { n: [0, 0, 1], depth: a.r - a.p[2] };
  const d = b.v ? sub(a.p, b.p) : boxOffset(a.p, b);
  const distance = length(d);
  const depth = a.r + (b.r ?? 0) - distance;
  if (depth < -EPS) return null;
  // On a tiled surface, ignore an edge if its closest point belongs
  // to a neighboring box that offers a strictly closer surface.
  if (b.h && d.filter(x => Math.abs(x) > EPS).length > 1) {
    const point = sub(a.p, d);
    if (boxes.some(other => other !== b &&
        length(boxOffset(point, other)) <= EPS &&
        length(boxOffset(a.p, other)) < distance - EPS)) return null;
  }
  if (distance > EPS) return { n: scale(d, 1 / distance), depth };
  if (b.v) return { n: [1, 0, 0], depth };

  // A center inside the box exits through the nearest face.
  const offset = sub(a.p, b.p);
  const gaps = b.h.map((h, i) => h - Math.abs(offset[i]));
  const gap = Math.min(...gaps);
  const i = gaps.indexOf(gap);
  const n = [0, 0, 0];
  n[i] = offset[i] < 0 ? -1 : 1;
  return { n, depth: a.r + gap };
}

function constraint(a, b, n, restitution) {
  const invA = 1 / a.m;
  const invB = b?.v ? 1 / b.m : 0;
  const speed = dot(relative(a, b), n);
  // Freeze the rebound target before any constraint changes velocity.
  const target = speed <= -0.1 ? -speed * restitution : 0;
  return { a, b, n, invA, invB, mass: 1 / (invA + invB),
    target, jn: 0, tangent: [0, 0, 0] };
}

function detect(spheres, boxes, restitution, impacts) {
  const contacts = [];
  function contact(a, b) {
    const g = geometry(a, b, boxes);
    if (g && g.depth >= -EPS) contacts.push(constraint(a, b, g.n, restitution));
  }
  for (const a of spheres) {
    // An impact exactly at tick end already accounts for this contact.
    if (a.p[2] < a.r || !impacts.some(c => c.a === a)) contact(a, null);
    for (const b of boxes) contact(a, b);
    for (const b of spheres) if (a.id < b.id) contact(a, b);
  }
  return contacts;
}

function fly(s, t) {
  addScaled(s.p, s.v, t);
  s.p[2] -= G * t * t / 2;
  s.v[2] -= G * t;
}

// Solve h + vz*t - g*t²/2 = 0 for the descending crossing.
// Use the conjugate root for downward motion to avoid cancellation.
// Resting and slow contacts use the coupled endpoint solver below.
function advance(s, scene) {
  const h = Math.max(0, s.p[2] - s.r);
  const vz = s.v[2];
  const speed = Math.sqrt(vz * vz + 2 * G * h);
  const t = vz < 0 ? 2 * h / (speed - vz) : (vz + speed) / G;
  if (t > DT || speed < 0.1 || scene.restitution === 0) {
    fly(s, DT);
    return null;
  }
  fly(s, t);
  s.p[2] = s.r;
  const c = constraint(s, null, [0, 0, 1], scene.restitution);
  solve(c, scene.friction);
  fly(s, DT - t);
  return c;
}

function apply(c, field, direction, amount) {
  addScaled(c.a[field], direction, amount * c.invA);
  if (c.invB) addScaled(c.b[field], direction, -amount * c.invB);
}

function solve(c, friction) {
  const v = relative(c.a, c.b);
  const normalSpeed = dot(v, c.n);
  const jn = Math.max(0, c.jn + (c.target - normalSpeed) * c.mass);
  apply(c, 'v', c.n, jn - c.jn);
  c.jn = jn;

  // Project the accumulated tangential impulse onto the Coulomb disk.
  addScaled(v, c.n, -normalSpeed);
  let next = c.tangent.slice();
  addScaled(next, v, -c.mass);
  const magnitude = length(next);
  const limit = friction * jn;
  if (magnitude > limit) next = scale(next, limit / magnitude);
  apply(c, 'v', sub(next, c.tangent), 1);
  c.tangent = next;
}

export function createWorld(scene) {
  const initial = validateScene(scene);
  const boxes = initial.boxes.slice().sort(byId);
  let spheres, contacts, tick;

  function reset() {
    spheres = structuredClone(initial.spheres).sort(byId);
    contacts = [];
    tick = 0;
  }

  function step() {
    const impacts = spheres.map(s => advance(s, initial)).filter(Boolean);
    contacts = detect(spheres, boxes, initial.restitution, impacts);
    for (let pass = 0; pass < 8; pass++) {
      for (const c of contacts) solve(c, initial.friction);
    }
    // Correct positions separately so overlap cannot add kinetic energy.
    for (const c of contacts) {
      // Earlier projections may have resolved a shared face or rotated a normal.
      const g = geometry(c.a, c.b, boxes);
      if (g && g.depth > 0) apply(c, 'p', g.n, g.depth * c.mass);
    }
    contacts = impacts.concat(contacts).sort((x, y) =>
      byId(x.a, y.a) || (x.b?.id ?? 0) - (y.b?.id ?? 0));
    tick++;
  }

  function snapshot() {
    return {
      tick, t: tick * DT,
      spheres: spheres.map(({ id, p, v }) => ({ id, p: p.slice(), v: v.slice() })),
      contacts: contacts.map(({ a, b, n, jn, tangent }) => ({
        a: a.id, b: b?.id ?? 0, n: n.slice(), jn, jt: length(tangent)
      }))
    };
  }

  reset();
  return { step, reset, scene: () => structuredClone(initial), snapshot };
}

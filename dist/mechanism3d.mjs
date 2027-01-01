// SI, right-handed Z-up. Floor only: no inter-body collisions, joints or
// actuators. Links weld cuboid envelopes. Overlap is allowed and each
// envelope contributes its full stated mass, even in the shared volume.
export const DT = 1 / 240;
const axes = [[1,0,0], [0,1,0], [0,0,1]];
const zero = () => [0,0,0];
const add = (a,b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const sub = (a,b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const scale = (a,k) => [a[0]*k, a[1]*k, a[2]*k];
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = ([x,y,z],[u,v,w]) => [y*w-z*v, z*u-x*w, x*v-y*u];
const mul = (A,v) => A.map(row => dot(row,v));
const unit = q => {
  const n = Math.hypot(...q);
  return q.map(x => x/n);
};
function compose([x,y,z,w],[a,b,c,d]) {
  return unit([w*a+x*d+y*c-z*b, w*b+y*d+z*a-x*c, w*c+z*d+x*b-y*a, w*d-x*a-y*b-z*c]);
}
function spin(axis, angle) {
  return [...scale(axis,Math.sin(angle/2)), Math.cos(angle/2)];
}
function rotate(q,v) {
  const t = scale(cross(q,v),2);
  return add(v,add(scale(t,q[3]),cross(q,t)));
}

function check(ok, name) {
  if (!ok) throw new RangeError('Invalid ' + name);
}
function number(x,min,max,name) {
  check(Number.isFinite(x) && x >= min && x <= max,name);
  return x;
}
function vector(v,name,max,min = -max) {
  check(Array.isArray(v) && v.length === 3,name);
  return Array.from(v,x => number(x,min,max,name));
}
function readPart(p) {
  check(typeof p?.id === 'string' && p.id.trim() && p.id.length <= 256,'part id');
  const mass = number(p.mass,1e-12,1e5,'mass');
  const dimensions = vector(p.dimensions,'dimensions',100,1e-6);
  const position = vector(p.position,'position',1e4);
  const angles = vector(p.rotation,'rotation',1e6);
  const rotation = angles.reduce((q,a,i) => compose(spin(axes[i],a),q),[0,0,0,1]);
  const corners = Array.from({length:8},(_,bits) => {
    const r = rotate(rotation,dimensions.map((d,i) => (bits & (1<<i) ? d : -d)/2));
    check(position[2]+r[2] >= -1e-12,'part below floor');
    return r;
  });
  return {id:p.id,mass,dimensions,position,rotation,corners};
}

// Invert the symmetric positive definite tensor by Cholesky solves.
// No absolute determinant cutoff: small catalog parts have tiny moments.
function inverse(A) {
  const L = axes.map(zero);
  for (let i=0;i<3;i++) for (let j=0;j<=i;j++) {
    const x = A[i][j]-dot(L[i],L[j]);
    L[i][j] = i === j ? Math.sqrt(x) : x/L[j][j];
    check(Number.isFinite(L[i][j]) && (i !== j || x > 0),'ill-conditioned inertia');
  }
  return axes.map(e => {
    const x = zero();
    for (let i=0;i<3;i++) x[i] = (e[i]-dot(L[i],x))/L[i][i];
    for (let i=2;i>=0;i--) {
      for (let j=i+1;j<3;j++) x[i] -= L[j][i]*x[j];
      x[i] /= L[i][i];
    }
    return x;
  });
}

function compound(parts) {
  const mass = parts.reduce((m,p) => m+p.mass,0);
  const position = scale(parts.reduce((s,p) => add(s,scale(p.position,p.mass)),zero()),1/mass);
  const I = axes.map(zero);
  const vertices = [];
  // Initial body axes coincide with world axes. Sum R diag(I) R^T
  // and m (|r|² identity - rr^T) about the compound COM.
  for (const p of parts) {
    const r = p.offset = sub(p.position,position);
    for (const c of p.corners) vertices.push(add(r,c));
    const basis = axes.map(e => rotate(p.rotation,e));
    const d = p.dimensions;
    for (let i=0;i<3;i++) for (let j=0;j<3;j++) {
      I[i][j] += p.mass*dot(cross(r,axes[i]),cross(r,axes[j]));
      for (let k=0;k<3;k++) {
        const moment = p.mass*(d[(k+1)%3]**2+d[(k+2)%3]**2)/12;
        I[i][j] += moment*basis[k][i]*basis[k][j];
      }
    }
  }
  return {id:parts[0].id,parts,mass,position,vertices,inv:inverse(I),
    q:[0,0,0,1],v:zero(),L:zero()};
}

function components(parts,links) {
  const parent = new Map(parts.map(p => [p.id,p.id]));
  check(parent.size === parts.length,'duplicate id');
  function root(id) {
    check(parent.has(id),'link endpoint');
    while (parent.get(id) !== id) id = parent.get(id);
    return id;
  }
  for (const link of links) {
    check(link && link.a !== link.b,'link');
    parent.set(root(link.a),root(link.b));
  }
  const groups = new Map();
  for (const p of parts) {
    const key = root(p.id);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(p);
  }
  return Array.from(groups.values(),compound);
}

function localMomentum({q,L}) {
  return rotate([-q[0],-q[1],-q[2],q[3]],L);
}
function response(b,L) {
  return rotate(b.q,mul(b.inv,localMomentum({q:b.q,L})));
}
function kick(b,J,r) {
  b.v = add(b.v,scale(J,1/b.mass));
  b.L = add(b.L,cross(r,J));
}

// Implicit midpoint for body momentum: m = l + h/2 (m x invI m).
// The increment is perpendicular to both m and invI m, preserving
// momentum norm and energy. The matching Cayley rotation transports
// the new local momentum back to the unchanged world L.
function midpoint(b,l,h) {
  const tolerance = 2e-14*Math.hypot(...l);
  let m = l;
  for (let i=0;i<20;i++) {
    const half = scale(mul(b.inv,m),h/2);
    const next = add(l,cross(m,half));
    const residual = Math.hypot(...sub(next,m));
    if (!Number.isFinite(residual)) break;
    if (residual <= tolerance) return compose(b.q,unit([...half,1]));
    m = next;
  }
}

function drift(b,g) {
  b.position = add(b.position,scale(add(b.v,scale(g,DT/2)),DT));
  b.v = add(b.v,scale(g,DT));
  const norm = Math.hypot(...b.L);
  if (!norm) return;
  let remaining = DT, h = DT;
  for (let attempt=0;attempt<64 && remaining>0;attempt++) {
    const l = localMomentum(b);
    const w = mul(b.inv,l);
    // Principal-axis spin is exact. If excessive rates exhaust the
    // solve budget, retain only the spin parallel to L for the remainder.
    if (attempt === 63 || Math.hypot(...cross(l,w)) <= 1e-14*norm*Math.hypot(...w)) {
      const axis = b.L.map(x => x/norm);
      b.q = compose(spin(axis,remaining*dot(axis,rotate(b.q,w))),b.q);
      return;
    }
    const q = midpoint(b,l,h);
    if (q) {
      b.q = q;
      remaining -= h;
    } else {
      h /= 2;
    }
  }
}

// Single-corner impulses can keep a nearly level face rocking forever.
// For slow settling, level a supporting face if its entire height spread
// fits within a few ticks of gravitational displacement. Recompute all
// vertices afterwards so no lifted corner receives an impulse.
function settleFace(b,depth,threshold) {
  if (threshold <= 1e-5 || Math.abs(b.v[2]) > 2*threshold) return false;
  const w = response(b,b.L);
  for (const p of b.parts) {
    const orientation = compose(b.q,p.rotation);
    const basis = axes.map(e => rotate(orientation,e));
    for (let i=0;i<3;i++) {
      const n = basis[i];
      const tilt = Math.hypot(n[0],n[1]);
      if (tilt < 1e-12 || tilt > .005) continue;
      const j = (i+1)%3, k = (i+2)%3;
      const d = p.dimensions;
      const spread = Math.abs(basis[j][2])*d[j]+Math.abs(basis[k][2])*d[k];
      const center = rotate(b.q,p.offset);
      const bottom = b.position[2]+center[2]-(spread+Math.abs(n[2])*d[i])/2;
      if (bottom+depth > 1e-9 || spread > 3*threshold*DT ||
          Math.hypot(w[0],w[1])*Math.max(d[j],d[k]) > 4*threshold) continue;
      const up = scale(n,Math.sign(n[2]));
      b.q = compose(unit([up[1],-up[0],0,1+up[2]]),b.q);
      return true;
    }
  }
  return false;
}

function floor(b,mu,bounce,threshold,solve) {
  let vertices = b.vertices.map(local => rotate(b.q,local));
  const lowest = () => vertices.reduce((z,r) => Math.min(z,r[2]),Infinity);
  let bottom = lowest();
  if (b.position[2]+bottom > 1e-9) return 0;
  // Split positional projection from velocity impulses to avoid adding
  // rebound speed from penetration. Discrete contacts, no swept impacts.
  if (solve && b.position[2]+bottom < 0) {
    if (settleFace(b,-bottom-b.position[2],threshold)) {
      vertices = b.vertices.map(local => rotate(b.q,local));
      bottom = lowest();
    }
    b.position[2] = -bottom;
  }
  const hits = vertices.filter(r => b.position[2]+r[2] <= 1e-9);
  if (!solve) return hits.length;
  let w = response(b,b.L);
  const speed = r => add(b.v,cross(w,r));
  const constraints = hits.map(r => {
    // Columns of the point velocity response to a unit impulse.
    const dw = axes.map(e => response(b,cross(r,e)));
    const [x,y,z] = axes.map((e,i) => add(scale(e,1/b.mass),cross(dw[i],r)));
    const vz = speed(r)[2];
    return {r,dw,x,y,z,target:vz < -threshold ? -bounce*vz : 0,J:zero()};
  });
  // A centered, level support polygon admits an equal normal load.
  // Seed that solution to avoid order-dependent drift on slender boxes.
  const center = scale(hits.reduce(add,zero()),1/hits.length);
  if (Math.hypot(center[0],center[1]) < 1e-12 &&
      hits.every(r => Math.abs(r[2]-center[2]) < 1e-10)) {
    const load = Math.max(0,constraints.reduce((s,c) => s+c.target,0)/hits.length-b.v[2])*b.mass/hits.length;
    for (const c of constraints) c.J[2] = load;
    kick(b,[0,0,load*hits.length],center);
    w = response(b,b.L);
  }
  // Project accumulated impulses onto the unilateral normal and Coulomb
  // disk. A shared tangential step (inverse trace) bounds both eigenmodes.
  for (let pass=0;pass<32;pass++) {
    let error = 0;
    for (const c of constraints) {
      const {r,dw,x,y,z,J,target} = c;
      const u = speed(r);
      const n = Math.max(0,J[2]+(target-u[2])/z[2]);
      const dn = n-J[2];
      const k = 1/(x[0]+y[1]);
      let tx = J[0]-(u[0]+dn*z[0])*k;
      let ty = J[1]-(u[1]+dn*z[1])*k;
      const length = Math.hypot(tx,ty);
      if (length > mu*n) {
        tx *= mu*n/length;
        ty *= mu*n/length;
      }
      c.J = [tx,ty,n];
      const delta = sub(c.J,J);
      kick(b,delta,r);
      for (let i=0;i<3;i++) w = add(w,scale(dw[i],delta[i]));
      error = Math.max(error,Math.abs(dn)*z[2],Math.abs(delta[0])/k,Math.abs(delta[1])/k);
    }
    if (error < 1e-11) break;
  }
  return hits.length;
}

export function createMechanicalWorld(spec) {
  check(Array.isArray(spec?.parts) && spec.parts.length && spec.parts.length <= 128,'parts');
  check(Array.isArray(spec.links) && spec.links.length <= 16384,'links');
  const g = vector(spec.gravity,'gravity',1000);
  const mu = number(spec.friction,0,1,'friction');
  const bounce = number(spec.restitution,0,1,'restitution');
  const parts = Array.from(spec.parts,readPart).sort((p,q) => p.id < q.id ? -1 : p.id > q.id ? 1 : 0);
  const bodies = components(parts,spec.links);
  // Suppress restitution for resting contacts accelerated by one gravity tick.
  const threshold = Math.max(1e-5,1.5*Math.abs(g[2])*DT);
  let ticks = 0;
  let contacts = bodies.reduce((n,b) => n+floor(b,mu,bounce,threshold,false),0);

  function snapshot() {
    let kinetic = 0, potential = 0;
    const poses = new Map();
    const states = bodies.map(b => {
      const angularVelocity = response(b,b.L);
      kinetic += (b.mass*dot(b.v,b.v)+dot(b.L,angularVelocity))/2;
      potential -= b.mass*dot(g,b.position);
      for (const p of b.parts) poses.set(p.id,{
        id:p.id,mass:p.mass,dimensions:[...p.dimensions],
        position:add(b.position,rotate(b.q,p.offset)),orientation:compose(b.q,p.rotation)
      });
      return {id:b.id,partIds:b.parts.map(p => p.id),mass:b.mass,position:[...b.position],
        orientation:[...b.q],velocity:[...b.v],angularVelocity};
    });
    return {time:ticks*DT,parts:parts.map(p => poses.get(p.id)),bodies:states,
      energy:{kinetic,potential,total:kinetic+potential},contacts};
  }
  function step(count=1) {
    check(Number.isInteger(count) && count >= 0 && count <= 1e6,'ticks');
    for (let i=0;i<count;i++) {
      contacts = 0;
      for (const b of bodies) {
        drift(b,g);
        contacts += floor(b,mu,bounce,threshold,true);
      }
      ticks++;
    }
    return snapshot();
  }
  function applyImpulse(bodyId,J,point) {
    const b = bodies.find(b => b.id === bodyId);
    check(b,'body id');
    kick(b,vector(J,'impulse',1e6),point === undefined ? zero() : sub(vector(point,'point',1e9),b.position));
  }
  return {step,snapshot,applyImpulse};
}

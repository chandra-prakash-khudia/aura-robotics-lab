// SI, right-handed Z-up. Welded cuboids contribute their full stated mass
// even where they overlap. Discrete OBB contacts, revolute pairs and
// short grounded serial arms. No loops, CCD, limits or arbitrary meshes.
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
function readPart(p,extended) {
  check(typeof p?.id === 'string' && p.id.trim() && p.id.length <= 256,'part id');
  const mass = extended && p.mass === 0 ? 0 : number(p.mass,1e-12,1e5,'mass');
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

// Cholesky solves without an absolute determinant cutoff.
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
  check(parts.length === 1 || parts.every(p => p.mass),'fixed weld');
  const mass = parts.reduce((m,p) => m+p.mass,0);
  const position = mass ? scale(parts.reduce((s,p) => add(s,scale(p.position,p.mass)),zero()),1/mass) : parts[0].position;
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
  return {id:parts[0].id,parts,mass,position,vertices,I,inv:mass ? inverse(I) : I,
    im:mass ? 1/mass : 0,q:[0,0,0,1],v:zero(),L:zero()};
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
  if (!b.mass) return;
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

function drift(b,g,dt=DT) {
  b.position = add(b.position,scale(add(b.v,scale(g,dt/2)),dt));
  b.v = add(b.v,scale(g,dt));
  const norm = Math.hypot(...b.L);
  if (!norm) return;
  let remaining = dt, h = dt;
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
    const dw = axes.map(e => response(b,cross(r,e)));
    const [x,y,z] = axes.map((e,i) => add(scale(e,1/b.mass),cross(dw[i],r)));
    const vz = speed(r)[2];
    return {r,dw,x,y,z,target:vz < -threshold ? -bounce*vz : 0,J:zero()};
  });
  const center = scale(hits.reduce(add,zero()),1/hits.length);
  if (Math.hypot(center[0],center[1]) < 1e-12 &&
      hits.every(r => Math.abs(r[2]-center[2]) < 1e-10)) {
    const load = Math.max(0,constraints.reduce((s,c) => s+c.target,0)/hits.length-b.v[2])*b.mass/hits.length;
    for (const c of constraints) c.J[2] = load;
    kick(b,[0,0,load*hits.length],center);
    w = response(b,b.L);
  }
  // Project accumulated impulses onto the unilateral normal and Coulomb disk.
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

const H = DT/2;
// Nearest-turn winding requires < pi radians of relative twist per H.
// Allow chain commands up to pi/2 per sample (~754 rad/s), leaving
// half the range for deviations. External impulses can still exceed
// the sampling limit and alias the measured angle.
const ARM_RATE = Math.PI/(2*H);
const length = v => Math.hypot(...v);
const clamp = (x,r) => Math.max(-r,Math.min(x,r));
const shifted = (p,n,d) => add(p,scale(n,d));
const middle = (a,b) => scale(add(a,b),.5);
const EPS = 1e-9;
function tangent(n) {
  return unit(cross(n,Math.abs(n[0]) < .8 ? axes[0] : axes[1]));
}
function box(b,p) {
  const q = compose(b.q,p.rotation);
  const u = axes.map(e => rotate(q,e));
  const h = scale(p.dimensions,.5);
  const c = add(b.position,rotate(b.q,p.offset));
  const radius = n => h.reduce((s,x,i) => s+x*Math.abs(dot(n,u[i])),0);
  return {b,u,h,c,radius,extent:axes.map(radius)};
}

// Center of the supporting feature, leaving the listed axes free.
function support(o,n,free) {
  return o.u.reduce((p,e,i) => free.includes(i) ? p :
    shifted(p,e,dot(e,n)>=0 ? o.h[i] : -o.h[i]),o.c);
}
function edgePoint(a,b,i,j,n) {
  const p = support(a,n,[i]), q = support(b,scale(n,-1),[j]);
  const u = a.u[i], v = b.u[j], d = sub(q,p);
  const k = dot(u,v), x = dot(u,d), y = dot(v,d);
  let s = clamp((x-k*y)/dot(cross(u,v),cross(u,v)),a.h[i]);
  const t = clamp(k*s-y,b.h[j]);
  s = clamp(x+k*t,a.h[i]);
  return middle(shifted(p,u,s),shifted(q,v,t));
}

function facePoints(a,b,i,n) {
  const j = b.u.reduce((best,e,k) =>
    Math.abs(dot(e,n)) > Math.abs(dot(b.u[best],n)) ? k : best,0);
  const r = (j+1)%3, s = (j+2)%3;
  const c = support(b,scale(n,-1),[r,s]);
  let poly = [[1,1],[-1,1],[-1,-1],[1,-1]].map(([x,y]) =>
    shifted(shifted(c,b.u[r],x*b.h[r]),b.u[s],y*b.h[s]));
  for (let k=0;k<3;k++) if (k!==i) for (const sign of [-1,1]) {
    const distance = p => sign*dot(sub(p,a.c),a.u[k])-a.h[k]-EPS;
    const next = [];
    poly.forEach((p,l) => {
      const q = poly[(l+1)%poly.length], x = distance(p), y = distance(q);
      if (x<=0) next.push(p);
      if ((x<=0)!==(y<=0)) next.push(shifted(p,sub(q,p),x/(x-y)));
    });
    poly = next;
  }
  const points = [];
  for (const p of poly) {
    const depth = a.h[i]-dot(sub(p,a.c),n);
    const point = shifted(p,n,depth/2);
    if (depth>=-EPS && points.every(q => length(sub(point,q.point))>EPS))
      points.push({point,depth});
  }
  // Keep deepest contact, then maximize spacing across the patch.
  if (points.length<=4) return points;
  const out = [];
  while (out.length<4) {
    const score = p => out.length ? Math.min(...out.map(q => length(sub(p.point,q.point)))) : p.depth;
    points.sort((p,q) => score(q)-score(p));
    out.push(points.shift());
  }
  return out;
}

function manifold(a,b) {
  const d = sub(b.c,a.c);
  if (d.some((x,i) => Math.abs(x)>a.extent[i]+b.extent[i]+EPS)) return [];
  let depth = Infinity, n, points;
  function test(axis,feature) {
    const m = length(axis);
    if (m<1e-10) return true;
    const e = scale(axis,1/m), x = dot(d,e);
    const overlap = a.radius(e)+b.radius(e)-Math.abs(x);
    if (overlap < -EPS) return false;
    if (overlap < depth-EPS) {
      depth = overlap;
      n = x<0 ? scale(e,-1) : e;
      points = feature;
    }
    return true;
  }
  for (let i=0;i<3;i++) {
    if (!test(a.u[i],() => facePoints(a,b,i,n)) ||
        !test(b.u[i],() => facePoints(b,a,i,scale(n,-1)))) return [];
  }
  for (let i=0;i<3;i++) for (let j=0;j<3;j++)
    if (!test(cross(a.u[i],b.u[j]),() => [{point:edgePoint(a,b,i,j,n),depth}])) return [];
  return points().map(p => ({...p,a:a.b,b:b.b,n}));
}

function detect(bodies,collisions) {
  const patches = new Map(), boxes = [];
  if (!collisions) return patches;
  for (const b of bodies) for (const p of b.parts) {
    const o = box(b,p);
    for (const [i,prev] of boxes.entries()) {
      const a = prev.b;
      if (a===b || !(a.mass || b.mass) || a.neighbors.has(b)) continue;
      const patch = manifold(prev,o);
      if (patch.length) patches.set(i+','+boxes.length,patch);
    }
    boxes.push(o);
  }
  return patches;
}

// A row maps relative velocity to one scalar. Store both angular
// Jacobians and their inverse-inertia responses at this pose.
function row(a,b,v,x,y) {
  const X = response(a,x), Y = response(b,y);
  const k = (a.im+b.im)*dot(v,v)+dot(x,X)+dot(y,Y);
  return {a,b,v,x,y,X,Y,k};
}
const linear = (a,b,r,s,n) => row(a,b,n,cross(r,n),cross(s,n));
const rate = c => dot(c.v,sub(c.b.v,c.a.v))+dot(c.y,c.b.w)-dot(c.x,c.a.w);
function impulse(c,j) {
  const {a,b,v,x,y,X,Y} = c;
  if (a.mass) {
    a.v = shifted(a.v,v,-j*a.im);
    a.L = shifted(a.L,x,-j);
    a.w = shifted(a.w,X,-j);
  }
  if (b.mass) {
    b.v = shifted(b.v,v,j*b.im);
    b.L = shifted(b.L,y,j);
    b.w = shifted(b.w,Y,j);
  }
}

const ground = {mass:0,im:0,v:zero(),w:zero(),q:[0,0,0,1],inv:axes.map(zero),position:zero()};
function contact(hit,mu,bounce,threshold) {
  const {a,b,n,point} = hit;
  const u = tangent(n);
  const make = e => linear(a,b,sub(point,a.position),sub(point,b.position),e);
  const normal = make(n), x = make(u), y = make(cross(n,u));
  const incoming = rate(normal), target = incoming < -threshold ? -bounce*incoming : 0;
  let tx = 0, ty = 0;
  hit.J = 0;
  hit.target = target;
  return () => {
    const j = Math.max(0,hit.J+(target-rate(normal))/normal.k);
    impulse(normal,j-hit.J);
    hit.J = j;
    if (!mu) return;
    const px = tx-rate(x)/(x.k+y.k), py = ty-rate(y)/(x.k+y.k);
    const f = Math.min(1,mu*j/(Math.hypot(px,py)||1));
    impulse(x,px*f-tx);
    impulse(y,py*f-ty);
    tx = px*f;
    ty = py*f;
  };
}

// Solve the uniform pressure mode first. This avoids seeding a rocking
// motion with the first corner of a level stack or a thin plate.
function patchSolver(patch) {
  const {a,b,n} = patch[0];
  const count = patch.length;
  const center = scale(patch.reduce((p,h) => add(p,h.point),zero()),1/count);
  const c = linear(a,b,sub(center,a.position),sub(center,b.position),n);
  const target = patch.reduce((s,h) => s+h.target,0)/count;
  return () => {
    const change = Math.max((target-rate(c))/c.k/count,-Math.min(...patch.map(h => h.J)));
    for (const h of patch) h.J += change;
    impulse(c,count*change);
  };
}

function motor(j,speed,maxTorque) {
  check(j,'joint id');
  number(speed,-j.rateLimit,j.rateLimit,'speed');
  number(maxTorque,0,1e12,'maxTorque');
  Object.assign(j,{speed,maxTorque,mode:'velocity',targetAngle:null});
}
function driveSpeed(j) {
  // 100 ms proportional time constant. Saturate requested velocity,
  // never the measured twist or its rate under an external load.
  return j.mode==='velocity' ? j.speed : clamp(10*(j.targetAngle-j.angle),j.maxSpeed);
}
function hinges(bodies,specs) {
  const owners = new Map(), ids = new Set();
  for (const b of bodies) {
    b.neighbors = new Set();
    for (const p of b.parts) owners.set(p.id,b);
  }
  return Array.from(specs,s => {
    check(typeof s?.id==='string' && s.id.trim() && s.id.length<=256 && !ids.has(s.id),'joint id');
    ids.add(s.id);
    const a = owners.get(s.a), b = owners.get(s.b);
    check(a && b && a!==b && (a.mass || b.mass),'joint endpoints');
    check(!a.neighbors.has(b),'duplicate hinge loop');
    a.neighbors.add(b);
    b.neighbors.add(a);
    const anchor = vector(s.anchor,'anchor',1e4), axis = vector(s.axis,'axis',1e6);
    check(length(axis)>1e-12,'axis');
    const j = {id:s.id,a,b,axis:unit(axis),r:sub(anchor,a.position),s:sub(anchor,b.position),angle:0,J:0,rateLimit:1e6};
    motor(j,s.speed,s.maxTorque);
    return j;
  });
}
function geometry({a,b,r,s,axis}) {
  const p = rotate(a.q,r), q = rotate(b.q,s);
  return {p,q,n:rotate(a.q,axis),m:rotate(b.q,axis),
    error:sub(add(b.position,q),add(a.position,p))};
}

function hinge(j) {
  const {a,b} = j;
  const {p,q,n,m,error} = geometry(j);
  const u = tangent(n), tilt = cross(n,m);
  const rows = [];
  // Orthogonalize in the inverse mass metric, transforming targets
  // alongside Jacobians. The last row includes the motor's anchor
  // reactions but its axial coefficient remains exactly one.
  function append(c,target) {
    for (const d of rows) {
      const f = ((a.im+b.im)*dot(c.v,d.v)+dot(c.x,d.X)+dot(c.y,d.Y))/d.k;
      c = row(a,b,shifted(c.v,d.v,-f),shifted(c.x,d.x,-f),shifted(c.y,d.y,-f));
      target -= f*d.target;
    }
    c.target = target;
    rows.push(c);
  }
  for (const e of axes) append(linear(a,b,p,q,e),clamp(-.6*dot(error,e)/H,2));
  for (const e of [u,cross(n,u)]) append(row(a,b,zero(),e,e),clamp(-.25*dot(tilt,e)/H,5));
  append(row(a,b,zero(),n,n),driveSpeed(j));
  const drive = rows.pop();
  j.J = 0;
  return () => {
    for (const c of rows) impulse(c,(c.target-rate(c))/c.k);
    const next = clamp(j.J+(drive.target-rate(drive))/drive.k,j.maxTorque*H);
    impulse(drive,next-j.J);
    j.J = next;
  };
}

// Validate welded components, independent of endpoint direction and spec order.
// A connected simple graph with n-1 edges and degree <=2 is a path.
function assemblies(joints) {
  const seen = new Set(), groups = [];
  for (const j of joints) {
    if (seen.has(j.a)) continue;
    const nodes = new Set([j.a]);
    for (const b of nodes) {
      seen.add(b);
      for (const other of b.neighbors) nodes.add(other);
    }
    const edges = joints.filter(e => nodes.has(e.a));
    if (edges.length===1) {
      groups.push(() => hinge(j));
      continue;
    }
    const links = [...nodes].filter(b => b.mass);
    check(edges.length===nodes.size-1,'hinge cycle');
    check(edges.length<=3 && links.length===edges.length &&
      [...nodes].every(b => b.neighbors.size <= (b.mass ? 2 : 1)),'grounded serial chain');
    for (const joint of edges) {
      joint.rateLimit = ARM_RATE;
      number(joint.speed,-ARM_RATE,ARM_RATE,'speed');
    }
    // Moving compounds: .01..100 kg, mass spread <=100. Frobenius
    // norms bound largest moment and reciprocal smallest moment across
    // all poses. Require moments within [1e-6,500] kg m² and spread
    // bound <=1e5. Moving anchor arms <=3 m and <=6 RMS radii.
    const norm = A => Math.hypot(...A.flat());
    const masses = links.map(b => b.mass);
    const hi = Math.max(...links.map(b => norm(b.I)));
    const inv = Math.max(...links.map(b => norm(b.inv)));
    check(Math.min(...masses)>=.01 && Math.max(...masses)<=100 &&
      Math.max(...masses)<=100*Math.min(...masses),'chain mass conditioning');
    check(hi<=500 && inv<=1e6 && hi*inv<=1e5,'chain inertia conditioning');
    for (const {a,b,r,s} of edges) for (const [body,v] of [[a,r],[b,s]]) {
      if (!body.mass) continue;
      const rms = Math.sqrt(body.I.reduce((sum,row,i) => sum+row[i],0)/(2*body.mass));
      check(length(v)<=Math.min(3,6*rms),'chain anchor conditioning');
    }
    groups.push(() => arm(links,edges));
  }
  return groups;
}

// Dense rows over the moving bodies. Eliminate all five bilateral rows
// per hinge before projecting ANY drive. Modified Gram-Schmidt in the
// inverse mass metric gives a simultaneous solve even for shared bodies.
function arm(links,edges) {
  const rows = [], drives = [];
  const metric = (c,d) => c.terms.reduce((sum,t,i) =>
    sum+dot(t.v,d.terms[i].dv)+dot(t.x,d.terms[i].dw),0);
  function project(j,v,x,y,target) {
    const terms = links.map(b => ({
      b,v:b===j.a ? scale(v,-1) : b===j.b ? v : zero(),
      x:b===j.a ? scale(x,-1) : b===j.b ? y : zero()
    }));
    const c = {terms,target};
    for (const d of rows) {
      const f = metric(c,d)/d.k;
      c.target -= f*d.target;
      terms.forEach((t,i) => {
        t.v = shifted(t.v,d.terms[i].v,-f);
        t.x = shifted(t.x,d.terms[i].x,-f);
      });
    }
    for (const t of terms) {
      t.dv = scale(t.v,t.b.im);
      t.dw = response(t.b,t.x);
    }
    c.k = metric(c,c);
    return c;
  }
  for (const j of edges) {
    const {p,q,n,m,error} = geometry(j);
    const u = tangent(n), tilt = cross(n,m);
    for (const e of axes)
      rows.push(project(j,e,cross(p,e),cross(q,e),clamp(-.6*dot(error,e)/H,2)));
    for (const e of [u,cross(n,u)])
      rows.push(project(j,zero(),e,e,clamp(-.25*dot(tilt,e)/H,5)));
    j.J = 0;
  }
  for (const j of edges) if (j.maxTorque) {
    const n = rotate(j.a.q,j.axis);
    drives.push({...project(j,zero(),n,n,driveSpeed(j)),j,limit:j.maxTorque*H});
  }
  const residual = c => c.terms.reduce((r,t) =>
    r-dot(t.v,t.b.v)-dot(t.x,t.b.w),c.target);
  function apply(c,J) {
    for (const {b,v,x,dv,dw} of c.terms) {
      b.v = shifted(b.v,dv,J);
      b.L = shifted(b.L,x,J);
      b.w = shifted(b.w,dw,J);
    }
  }

  // Minimize 1/2 J'KJ - rhs'J over the torque box. Enumerate at most
  // 27 faces (including the interior), solving free coordinates exactly.
  // Cache principal inverses, padding unused coordinates by identity.
  const K = drives.map(c => drives.map(d => metric(c,d)));
  const cache = new Map();
  function bounded(rhs) {
    let best, cost = Infinity;
    for (let code=0;code<3**drives.length;code++) {
      let mask = 0;
      const fixed = drives.map(({limit},i) => {
        const digit = Math.floor(code/3**i)%3;
        if (!digit) mask |= 1<<i;
        return digit===2 ? -limit : digit*limit;
      });
      const free = i => mask & (1<<i);
      if (!cache.has(mask)) cache.set(mask,inverse(axes.map((row,i) =>
        row.map((x,k) => free(i) && free(k) ? K[i][k] : x))));
      const product = (row,v) => row.reduce((s,x,i) => s+x*v[i],0);
      const r = rhs.map((x,i) => x-product(K[i],fixed));
      const J = fixed.map((x,i) => free(i) ? product(r,cache.get(mask)[i]) : x);
      if (J.some((x,i) => Math.abs(x)>drives[i].limit)) continue;
      if (!code) return J;
      const value = J.reduce((s,x,i) => s+x*(.5*product(K[i],J)-rhs[i]),0);
      if (value<cost) {
        best = J;
        cost = value;
      }
    }
    return best;
  }
  return () => {
    for (const c of rows) apply(c,residual(c)/c.k);
    if (!drives.length) return;
    // Remove the previous accumulated drive response from the residual
    // so contact iterations share a single substep impulse budget.
    const J = bounded(drives.map((c,i) =>
      drives.reduce((r,d,k) => r+K[i][k]*d.j.J,residual(c))));
    drives.forEach((c,i) => {
      apply(c,J[i]-c.j.J);
      c.j.J = J[i];
    });
  };
}

function substep(bodies,joints,groups,collisions,g,mu,bounce) {
  for (const b of bodies) if (b.mass) drift(b,g,H);
  for (const j of joints) {
    // Measure actual twist between body frames and unwrap across ±pi.
    const {n} = geometry(j), t = tangent(j.axis);
    const x = rotate(j.a.q,t), y = rotate(j.b.q,t);
    const angle = Math.atan2(dot(n,cross(x,y)),dot(x,y));
    j.angle = angle+2*Math.PI*Math.round((j.angle-angle)/(2*Math.PI));
  }
  const patches = detect(bodies,collisions);
  // Split translational projection, once per manifold. Re-evaluate
  // residual overlap so adjacent welded faces don't double the push.
  const shifts = new Map(bodies.map(b => [b,zero()]));
  for (const patch of patches.values()) {
    const {a,b,n} = patch[0];
    const depth = Math.max(...patch.map(h => h.depth));
    const gap = depth-dot(n,sub(shifts.get(b),shifts.get(a)));
    const k = Math.min(.01,Math.max(0,gap)*.6)/(a.im+b.im);
    shifts.set(a,shifted(shifts.get(a),n,-k*a.im));
    shifts.set(b,shifted(shifts.get(b),n,k*b.im));
  }
  const supports = [];
  let contacts = 0;
  for (const b of bodies) {
    b.w = response(b,b.L);
    if (!b.mass) continue;
    b.position = add(b.position,shifts.get(b));
    const vertices = b.vertices.map(v => rotate(b.q,v));
    const bottom = Math.min(...vertices.map(v => v[2]));
    b.position[2] = Math.max(b.position[2],-bottom);
    const support = vertices.filter(r => b.position[2]+r[2]<=EPS)
      .map(r => ({a:ground,b,n:axes[2],point:add(b.position,r)}));
    contacts += support.length;
    if (support.length) supports.push(support);
  }
  const threshold = Math.max(1e-5,1.5*length(g)*H);
  const constraints = [];
  for (const patch of [...supports,...patches.values()]) {
    const corners = patch.map(h => contact(h,mu,bounce,threshold));
    if (patch.length>1) constraints.push(patchSolver(patch));
    constraints.push(...corners);
  }
  // One block per component. Isolated arms solve in one pass. Alternate
  // with unilateral contacts when present, preserving v1's pair schedule.
  const hasArm = groups.length < joints.length;
  const passes = !hasArm ? 16 : constraints.length ? 32 : 1;
  constraints.push(...groups.map(make => make()));
  for (let i=0;i<passes;i++) for (const solve of constraints) solve();
  return {patches,contacts};
}

export function createMechanicalWorld(spec) {
  check(Array.isArray(spec?.parts) && spec.parts.length && spec.parts.length <= 128,'parts');
  check(Array.isArray(spec.links) && spec.links.length <= 16384,'links');
  const {collisions=false,joints:specs=[]} = spec;
  check(typeof collisions==='boolean' && Array.isArray(specs) && specs.length<spec.parts.length,'extensions');
  const extended = collisions || specs.length>0;
  const g = vector(spec.gravity,'gravity',1000);
  const mu = number(spec.friction,0,1,'friction');
  const bounce = number(spec.restitution,0,1,'restitution');
  const parts = Array.from(spec.parts,p => readPart(p,extended)).sort((p,q) => p.id < q.id ? -1 : p.id > q.id ? 1 : 0);
  const bodies = components(parts,spec.links);
  const joints = hinges(bodies,specs);
  const groups = assemblies(joints);
  const threshold = Math.max(1e-5,1.5*Math.abs(g[2])*DT);
  let ticks = 0;
  let contacts = bodies.reduce((n,b) => n+(b.mass ? floor(b,mu,bounce,threshold,false) : 0),0);
  let patches = detect(bodies,collisions);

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
    const state = {time:ticks*DT,parts:parts.map(p => poses.get(p.id)),bodies:states,
      energy:{kinetic,potential,total:kinetic+potential},contacts};
    if (extended) {
      state.joints = joints.map(j => {
        const {a,b} = j, {n,error} = geometry(j);
        return {id:j.id,angle:j.angle,speed:dot(n,sub(response(b,b.L),response(a,a.L))),
          mode:j.mode,targetAngle:j.targetAngle,motorTorque:j.J/H,anchorError:length(error)};
      });
      state.bodyContacts = [...patches.values()].flat().map(({a,b,n,point,J}) =>
        ({a:a.id,b:b.id,point:[...point],normal:[...n],normalImpulse:J??0}));
    }
    return state;
  }
  function step(count=1) {
    check(Number.isInteger(count) && count >= 0 && count <= 1e6,'ticks');
    for (let i=0;i<count;i++) {
      if (extended) {
        const first = substep(bodies,joints,groups,collisions,g,mu,bounce);
        ({patches,contacts} = substep(bodies,joints,groups,collisions,g,mu,bounce));
        // Report the latest manifold per part pair, including impacts
        // that rebounded clear before the second half of this tick.
        for (const [key,patch] of first.patches) {
          if (!patches.has(key) && patch.some(h => h.J>0)) patches.set(key,patch);
        }
      } else {
        contacts = 0;
        for (const b of bodies) {
          drift(b,g);
          contacts += floor(b,mu,bounce,threshold,true);
        }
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
  function setMotor(id,speed,maxTorque) {
    motor(joints.find(j => j.id===id),speed,maxTorque);
  }
  function setServo(id,targetAngle,maxTorque,maxSpeed=2) {
    const j = joints.find(j => j.id===id);
    check(j,'joint id');
    number(targetAngle,-Math.PI,Math.PI,'targetAngle');
    number(maxTorque,0,1e12,'maxTorque');
    number(maxSpeed,0,j.rateLimit,'maxSpeed');
    Object.assign(j,{mode:'position',targetAngle,maxTorque,maxSpeed});
  }

  // Mechanical kicks only, at the current pose. Passive constraints and
  // drift come later in step(). There is no electrical model here.
  function jointImpulses(rows,commit) {
    check(Array.isArray(rows) && rows.length<=128,'joint impulses');
    const seen = new Set(), batch = [];
    for (let i=0,count=rows.length;i<count;i++) {
      const item = rows[i], id = item?.id;
      const j = joints.find(j => j.id===id);
      check(j && !seen.has(id) && typeof item==='object' && !Array.isArray(item),'joint impulse id');
      seen.add(id);
      const impulseNms = number(item.impulseNms,-1e4,1e4,'impulseNms');
      batch.push({id,j,impulseNms});
    }
    check(joints.every(j => j.maxTorque===0),'active ideal drive');
    batch.sort((p,q) => p.id<q.id ? -1 : p.id>q.id ? 1 : 0);

    // Finish all shared-body contributions before measuring any final speed.
    const momenta = new Map();
    for (const kick of batch) {
      const {j,impulseNms} = kick, {a,b} = j;
      const n = kick.n = geometry(j).n;
      if (a.mass) momenta.set(a,shifted(momenta.get(a)??a.L,n,-impulseNms));
      if (b.mass) momenta.set(b,shifted(momenta.get(b)??b.L,n,impulseNms));
    }
    let kineticDeltaJ = 0, totalWorkJ = 0, magnitude = 0;
    for (const [b,L] of momenta) {
      const w = response(b,L);
      check(L.every(Number.isFinite) && w.every(Number.isFinite),'angular state');
      // Translation is unchanged. Include both energies in the error
      // scale to allow for cancellation when a spinning body barely changes.
      const before = dot(b.L,response(b,b.L))/2, after = dot(L,w)/2;
      kineticDeltaJ += after-before;
      magnitude += Math.abs(before)+Math.abs(after);
    }
    const result = batch.map(({id,j:{a,b},n,impulseNms}) => {
      const speedBefore = dot(n,sub(response(b,b.L),response(a,a.L)));
      const speedAfter = dot(n,sub(response(b,momenta.get(b)??b.L),response(a,momenta.get(a)??a.L)));
      const workJ = impulseNms*(speedBefore+speedAfter)/2;
      check([speedBefore,speedAfter,workJ].every(Number.isFinite),'joint work');
      totalWorkJ += workJ;
      magnitude += Math.abs(workJ);
      return {id,impulseNms,speedBefore,speedAfter,workJ};
    });
    check(Number.isFinite(magnitude) &&
      Math.abs(totalWorkJ-kineticDeltaJ)<=1e-10*Math.max(1,magnitude),'joint energy balance');
    if (commit) for (const [b,L] of momenta) b.L = L;
    return {joints:result,kineticDeltaJ,totalWorkJ};
  }
  return {step,snapshot,applyImpulse,setMotor,setServo,
    probeJointImpulses:rows => jointImpulses(rows,false),
    applyJointImpulses:rows => jointImpulses(rows,true)};
}

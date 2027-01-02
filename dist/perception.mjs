// Ideal pinhole camera. World coordinates are z-up, camera points are right/down/forward.
const MAX_PARTS = 256;
const fields = ['part', 'offset', 'forward', 'up', 'width', 'height', 'verticalFovDeg', 'maxRange'];
const finite = Number.isFinite;
const dot = (a,b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = ([x,y,z],[a,b,c]) => [y*c-z*b, z*a-x*c, x*b-y*a];

function check(ok, field) {
  if (!ok) throw new RangeError('Invalid camera ' + field);
}

function vector(v, field, size = 3) {
  check(Array.isArray(v) && v.length === size, field);
  for (const n of v) check(finite(n), field);
  return v;
}

function unit(v) {
  const scale = Math.max(...v.map(Math.abs));
  check(scale > 0, 'direction or orientation');
  const scaled = v.map(n => n/scale);
  const length = Math.hypot(...scaled);
  return scaled.map(n => n/length);
}

// Rotate v by a unit quaternion using v + 2 q.xyz × (q.xyz × v + q.w v).
function rotate(q, v) {
  const t = cross(q,v).map((n,i) => n + q[3]*v[i]);
  return cross(q,t).map((n,i) => v[i] + 2*n);
}

function validate(snapshot, config) {
  check(config && Object.keys(config).length === fields.length &&
    fields.every(key => Object.hasOwn(config,key)), 'config');
  const {width,height,verticalFovDeg,maxRange,offset,forward,up} = config;
  check(Number.isInteger(width) && width >= 8 && width <= 96, 'width');
  check(Number.isInteger(height) && height >= 8 && height <= 72, 'height');
  check(finite(verticalFovDeg) && verticalFovDeg >= 10 && verticalFovDeg <= 120, 'FOV');
  check(finite(maxRange) && maxRange >= .01 && maxRange <= 100, 'range');
  vector(offset,'offset');
  const f = unit(vector(forward,'forward'));
  const lateral = cross(f,unit(vector(up,'up')));
  check(Math.hypot(...lateral) > 8*Number.EPSILON, 'parallel forward and up');
  const r = unit(lateral);

  check(snapshot && finite(snapshot.time) && snapshot.time >= 0, 'time');
  const {parts,bodies} = snapshot;
  check(Array.isArray(parts) && parts.length > 0 && parts.length <= MAX_PARTS, 'parts');
  check(Array.isArray(bodies) && bodies.length <= parts.length, 'bodies');
  const byId = new Map();
  for (const part of parts) {
    check(part && typeof part.id === 'string' && part.id.trim() &&
      part.id !== '@ground' && !byId.has(part.id), 'part ID');
    check(finite(part.mass) && part.mass >= 0, 'mass');
    vector(part.position,'position');
    check(vector(part.dimensions,'dimensions').every(n => n > 0), 'dimensions');
    const q = unit(vector(part.orientation,'orientation',4));
    byId.set(part.id,{part,q});
  }
  const mount = byId.get(config.part);
  check(mount, 'attachment');
  let remaining = parts.length;
  for (const body of bodies) {
    const ids = body?.partIds;
    check(Array.isArray(ids) && ids.length > 0 && ids.length <= remaining, 'body');
    remaining -= ids.length;
    for (const id of ids) {
      const entry = byId.get(id);
      check(entry && !entry.body, 'body membership');
      entry.body = body;
    }
  }
  check(!remaining, 'body coverage');
  return {mount,byId,f,r};
}

// Intersect the three local slab intervals. A ray starting inside sees the exit.
function intersect({origin,half,axes}, ray) {
  let enter = -Infinity, exit = Infinity;
  for (let i = 0; i < 3; i++) {
    const d = dot(axes[i],ray), o = origin[i], h = half[i];
    if (Math.abs(d) <= 8*Number.EPSILON) {
      if (Math.abs(o) > h) return Infinity;
      continue;
    }
    const a = (-h-o)/d, b = (h-o)/d;
    enter = Math.max(enter, Math.min(a,b));
    exit = Math.min(exit, Math.max(a,b));
    if (exit < enter || exit < 0) return Infinity;
  }
  return enter >= 0 ? enter : exit;
}

export function captureDepth(snapshot, config) {
  const {mount,byId,f,r} = validate(snapshot,config);
  const {width,height,verticalFovDeg,maxRange,offset} = config;
  const origin = vector(rotate(mount.q,offset).map((n,i) => n + mount.part.position[i]),'origin');
  const forward = rotate(mount.q,f), right = rotate(mount.q,r);
  const down = cross(forward,right);
  const boxes = [];
  for (const {part,q,body} of byId.values()) {
    if (body === mount.body) continue;
    const axes = [[1,0,0],[0,1,0],[0,0,1]].map(axis => rotate(q,axis));
    const delta = origin.map((n,i) => n - part.position[i]);
    boxes.push({id:part.id, axes, half:part.dimensions.map(n => n/2),
      origin:vector(axes.map(axis => dot(axis,delta)),'relative position')});
  }
  // Exact ties favor boxes over the floor, then the lexically first ID.
  boxes.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const fx = height/(2*Math.tan(verticalFovDeg*Math.PI/360));
  const fy = fx, cx = width/2, cy = height/2;
  const depthM = [], rangeM = [], hitIds = [], points = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (x+.5-cx)/fx, v = (y+.5-cy)/fy;
      // Parameterize by optical depth so the camera-space ray is [u,v,1].
      const ray = forward.map((n,i) => n + u*right[i] + v*down[i]);
      let depth = Infinity, id = null;
      for (const box of boxes) {
        const t = intersect(box,ray);
        if (t < depth) {
          depth = t;
          id = box.id;
        }
      }
      if (Math.abs(ray[2]) > 8*Number.EPSILON) {
        const t = -origin[2]/ray[2];
        if (t >= 0 && t < depth) {
          depth = t;
          id = '@ground';
        }
      }
      const range = depth*Math.hypot(u,v,1);
      const hit = range <= maxRange;
      depthM.push(hit ? depth : null);
      rangeM.push(hit ? range : null);
      hitIds.push(hit ? id : null);
      points.push(hit ? [u*depth,v*depth,depth] : null);
    }
  }
  return {time:snapshot.time,width,height,fx,fy,cx,cy,depthM,rangeM,hitIds,points};
}

// SI units, z up. Quaternions are [x,y,z,w], local to world.
const add = (a,b) => a.map((x,i) => x+b[i]);
const sub = (a,b) => a.map((x,i) => x-b[i]);
const cross = ([x,y,z],[u,v,w]) => [y*w-z*v,z*u-x*w,x*v-y*u];

function rotate(q,v,inverse=false) {
  const t = cross(q,v).map(x => 2*x);
  const w = inverse ? -q[3] : q[3];
  return add(v,add(t.map(x => w*x),cross(q,t)));
}

function check(ok, field) {
  if (!ok) throw new RangeError('Invalid sensor rig or snapshot: '+field);
}

function record(x) {
  check(x && typeof x==='object' &&
    [Object.prototype,null].includes(Object.getPrototypeOf(x)), 'record');
  return x;
}

function exact(x, fields) {
  check(Reflect.ownKeys(record(x)).every(k => fields.includes(k) &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(x,k),'value')), 'unexpected field');
  for (const k of fields) check(Object.hasOwn(x,k),k);
}

function id(x) {
  check(typeof x==='string' && /^[A-Za-z0-9_][A-Za-z0-9_.:+-]{0,127}$/.test(x),'id');
  return x;
}

function number(x, min=-1e12, max=1e12) {
  check(Number.isFinite(x) && x>=min && x<=max,'numeric value');
  return x;
}

function vector(v, size=3, limit=1e12) {
  check(Array.isArray(v) && v.length===size,'vector');
  return Array.from({length:size},(_,i) => number(v[i],-limit,limit));
}

const fields = {
  range:['part','offset','axis','maxRange','noiseStd'],
  imu:['part','offset','gyroNoiseStd','accelNoiseStd'],
  encoder:['joint','angleNoiseStd','speedNoiseStd']
};

function configure(s) {
  check(typeof record(s).type==='string' && Object.hasOwn(fields,s.type),'type');
  exact(s,['type','id',...fields[s.type]]);
  const c = {type:s.type,id:id(s.id)};
  if (s.type==='encoder') c.joint=id(s.joint);
  else {
    c.part=id(s.part);
    c.offset=vector(s.offset,3,1e6);
  }
  if (s.type==='range') {
    c.maxRange=number(s.maxRange,Number.MIN_VALUE,1000);
    const axis=vector(s.axis,3,1e6);
    const scale=Math.max(...axis.map(Math.abs));
    check(scale>0,'axis');
    const unit=axis.map(x => x/scale);
    const length=Math.hypot(...unit);
    c.axis=unit.map(x => x/length);
  }
  for (const k of fields[s.type])
    if (k.endsWith('Std')) c[k]=number(s[k],0,1e6);
  return c;
}

function indexed(list, parse) {
  check(Array.isArray(list),'array');
  const map=new Map();
  for (const item of list) {
    const key=id(record(item).id);
    check(!map.has(key),'duplicate id '+key);
    map.set(key,parse(item));
  }
  return map;
}

function snapshot(state,sensors) {
  const time=number(record(state).time,0);
  const parts=indexed(state.parts,p => {
    number(p.mass,0);
    const dimensions=vector(p.dimensions);
    check(dimensions.every(x => x>0),'box');
    const q=vector(p.orientation,4);
    const length=Math.hypot(...q);
    check(Math.abs(length-1)<1e-6,'orientation');
    return {position:vector(p.position),q:q.map(x => x/length),dimensions,body:null};
  });
  indexed(state.bodies,b => {
    const body={position:vector(b.position),v:vector(b.velocity),w:vector(b.angularVelocity)};
    check(Array.isArray(b.partIds) && b.partIds.length,'partIds');
    for (const key of b.partIds) {
      const p=parts.get(id(key));
      check(p && !p.body,'body membership');
      p.body=body;
    }
    return body;
  });
  for (const p of parts.values()) check(p.body,'unassigned part');
  const joints=indexed(state.joints,j => ({angle:number(j.angle),speed:number(j.speed)}));
  for (const s of sensors)
    check(s.type==='encoder' ? joints.has(s.joint) : parts.has(s.part),'reference '+s.id);
  return {time,parts,joints};
}

// Clip the forward ray against each pair of box faces in part coordinates.
function intersection(origin,direction,p) {
  const o=rotate(p.q,sub(origin,p.position),true);
  const d=rotate(p.q,direction,true);
  let near=0, far=Infinity;
  for (let i=0;i<3;i++) {
    const h=p.dimensions[i]/2;
    if (d[i]===0) {
      if (Math.abs(o[i])>h) return null;
      continue;
    }
    const a=(-h-o[i])/d[i], b=(h-o[i])/d[i];
    near=Math.max(near,Math.min(a,b));
    far=Math.min(far,Math.max(a,b));
    if (near>far) return null;
  }
  return near;
}

function raycast(s,p,origin,parts,noise) {
  const direction=rotate(p.q,s.axis);
  let distance=null, hit=null, hitKind=null;
  function consider(t,key,kind) {
    if (t!==null && t>=0 && t<=s.maxRange && (distance===null || t<distance)) {
      distance=t;
      hit=key;
      hitKind=kind;
    }
  }
  if (direction[2]!==0) consider(-origin[2]/direction[2],'floor','floor');
  for (const [key,target] of parts)
    if (target.body!==p.body) consider(intersection(origin,direction,target),key,'part');
  if (hit!==null) distance=Math.max(0,Math.min(s.maxRange,noise(distance,s.noiseStd)));
  return {distance,hit,hitKind};
}

export function createSensorRig(options) {
  record(options);
  exact(options,Object.hasOwn(options,'seed') ? ['gravity','sensors','seed'] : ['gravity','sensors']);
  const {gravity:g,seed=1}=options;
  const gravity=typeof g==='number' ? [0,0,-number(g,0,1e6)] : vector(g,3,1e6);
  check(Number.isInteger(seed) && seed>=0 && seed<=0xffffffff,'seed');
  check(Array.isArray(options.sensors) && options.sensors.length<=16,'sensors');
  const sensors=[...indexed(options.sensors,configure).values()];
  let previous, rng;
  function reset() {
    previous=null;
    rng=seed;
  }
  reset();

  function sample(state) {
    const {time,parts,joints}=snapshot(state,sensors);
    check(!previous || time>=previous.time,'time reversal');
    if (previous && time===previous.time) return structuredClone(previous.result);

    // Stage all draws and velocities until every channel has succeeded.
    let next=rng;
    const velocities=new Map();
    function noise(value,std) {
      check(Number.isFinite(value),'measurement overflow');
      if (!std) return value;
      // Mulberry32, one independent uniform draw per noisy component.
      // Center bin midpoints around zero and scale to unit standard deviation.
      next=(next+0x6d2b79f5)>>>0;
      let t=Math.imul(next^(next>>>15),next|1);
      t^=t+Math.imul(t^(t>>>7),t|61);
      const u=(((t^(t>>>14))>>>0)+0.5)/4294967296;
      return value+(2*u-1)*Math.sqrt(3)*std;
    }
    const readings=sensors.map(s => {
      const base={id:s.id,type:s.type};
      if (s.type==='encoder') {
        const j=joints.get(s.joint);
        return {...base,angle:noise(j.angle,s.angleNoiseStd),speed:noise(j.speed,s.speedNoiseStd)};
      }
      const p=parts.get(s.part);
      const point=add(p.position,rotate(p.q,s.offset));
      if (s.type==='range') return {...base,...raycast(s,p,point,parts,noise)};

      const {v,w,position}=p.body;
      const velocity=add(v,cross(w,sub(point,position)));
      velocities.set(s.id,velocity);
      const local=(v,std) => rotate(p.q,v,true).map(x => noise(x,std));
      const angularVelocity=local(w,s.gyroNoiseStd);
      let acceleration=null;
      if (previous) {
        const dv=sub(velocity,previous.velocities.get(s.id));
        const world=dv.map(x => x/(time-previous.time));
        acceleration=local(sub(world,gravity),s.accelNoiseStd);
      }
      return {...base,angularVelocity,acceleration};
    });
    const result={time,readings};
    const owned=structuredClone(result);
    previous={time,velocities,result};
    rng=next;
    return owned;
  }
  return {sample,reset};
}

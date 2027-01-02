// Synthetic slant-range effects. One instance owns one sampling timeline.
const optionKeys = ['seed','noiseStdM','quantizationM','dropoutProbability',
  'periodTicks','latencyTicks','maxRange'];
const planes = ['depthM','rangeM','hitIds','points'];
const frameKeys = ['time','width','height','fx','fy','cx','cy',...planes];

function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Reflect.ownKeys(value).length !== keys.length ||
      !keys.every(key => Object.hasOwn(value,key)))
    throw new TypeError('Expected fields ' + keys.join(', '));
}

function between(n, min, max) {
  return Number.isFinite(n) && n >= min && n <= max;
}

function coordinates(point) {
  if (Array.isArray(point)) {
    if (point.length !== 3) throw new TypeError('Expected three coordinates');
    return point;
  }
  exact(point,['x','y','z']);
  return [point.x,point.y,point.z];
}

function validate(frame) {
  exact(frame,frameKeys);
  const {time,width,height,fx,fy,cx,cy,depthM,rangeM,hitIds,points} = frame;
  if (![time,fx,fy,cx,cy].every(Number.isFinite) || time < 0 || fx <= 0 || fy <= 0 ||
      !Number.isInteger(width) || width < 1 || width > 96 ||
      !Number.isInteger(height) || height < 1 || height > 72)
    throw new RangeError('Invalid depth frame geometry');
  const count = width * height;
  if (!planes.every(k => Array.isArray(frame[k]) && frame[k].length === count))
    throw new RangeError('Invalid depth frame planes');

  for (let i=0; i<count; i++) {
    const r=rangeM[i], d=depthM[i], id=hitIds[i], p=points[i];
    if (r === null && d === null && id === null && p === null) continue;
    if (!Number.isFinite(r) || r < 0 || !Number.isFinite(d) || d < 0 ||
        (r === 0) !== (d === 0) || d > r*(1+1e-9) ||
        !(Number.isSafeInteger(id) || (typeof id === 'string' && id.length)))
      throw new RangeError('Invalid hit at pixel ' + i);
    const [x,y,z] = coordinates(p);
    if (![x,y,z].every(Number.isFinite) || Math.abs(Math.hypot(x,y,z)-r) > r*1e-9 ||
        Math.abs(z-d) > d*1e-9)
      throw new RangeError('Invalid camera point at pixel ' + i);
  }
}

// Mulberry32 with open-interval uniforms so Box-Muller never takes log(0).
function generator(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let x = Math.imul(seed ^ (seed >>> 15), seed | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return (((x ^ (x >>> 14)) >>> 0) + .5) / 4294967296;
  };
}

export function createDepthSensor(options) {
  exact(options,optionKeys);
  const {seed,noiseStdM,quantizationM,dropoutProbability,periodTicks,latencyTicks,maxRange} = options;
  if (!Number.isInteger(seed) || !between(seed,0,0xffffffff) ||
      !between(noiseStdM,0,1) || !between(quantizationM,0,.1) ||
      !between(dropoutProbability,0,1) || !between(maxRange,.01,100) ||
      !between(periodTicks,24,240) || periodTicks % 24 !== 0 ||
      !between(latencyTicks,0,240) || latencyTicks % 24 !== 0)
    throw new RangeError('Invalid depth sensor options');

  const random = generator(seed);
  function measure(ideal) {
    const frame = {...ideal};
    for (const key of planes) frame[key] = structuredClone(ideal[key]);
    for (let i=0; i<frame.rangeM.length; i++) {
      // Fixed draw count keeps later pixels independent of misses and dropout.
      const drop = random() < dropoutProbability;
      const noise = Math.sqrt(-2*Math.log(random())) * Math.cos(2*Math.PI*random());
      const original = ideal.rangeM[i];
      if (original === null) continue;
      // At the origin there is no direction along which to apply noise.
      if (original === 0) {
        for (const key of planes) frame[key][i] = null;
        continue;
      }
      let range = original + noiseStdM*noise;
      if (quantizationM && Math.abs(range/quantizationM) < Number.MAX_SAFE_INTEGER) {
        const units = range/quantizationM;
        range = Math.round(units)*quantizationM;
        // A grid endpoint such as 3 * 0.1 can exceed its decimal bound by one ulp.
        if (Math.abs(range-maxRange) <= Number.EPSILON*maxRange) range = maxRange;
      }
      if (drop || range <= 0 || range > maxRange) {
        for (const key of planes) frame[key][i] = null;
      } else if (range !== original) {
        const scale = range/original;
        const scaled = v => Number.isFinite(scale) ? v*scale : (v/original)*range;
        frame.rangeM[i] = range;
        frame.depthM[i] = scaled(ideal.depthM[i]);
        const p = ideal.points[i];
        const [x,y,z] = coordinates(p).map(scaled);
        frame.points[i] = Array.isArray(p) ? [x,y,z] : {x,y,z};
      }
    }
    return frame;
  }

  const pending = [];
  let nextTick = 0, latest = null;
  return {
    push(tick,idealFrame) {
      if (tick !== nextTick || !Number.isSafeInteger(tick+latencyTicks))
        throw new RangeError('Expected tick ' + nextTick);
      validate(idealFrame);
      const captured = tick % periodTicks === 0;
      if (captured) pending.push({captureTick:tick,deliveryTick:tick+latencyTicks,frame:measure(idealFrame)});
      // Fixed latency and 24-tick steps leave at most ten captures pending.
      if (pending[0]?.deliveryTick === tick) latest = pending.shift();
      nextTick += 24;
      return {tick,captured,delivered:structuredClone(latest)};
    }
  };
}

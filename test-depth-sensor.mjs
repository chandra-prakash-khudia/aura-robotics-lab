import assert from 'node:assert/strict';
import {createDepthSensor} from './dist/depth-sensor.mjs';

const defaults = Object.freeze({seed:0,noiseStdM:0,quantizationM:0,dropoutProbability:0,
  periodTicks:24,latencyTicks:0,maxRange:10});
const rig = overrides => createDepthSensor({...defaults,...overrides});
const frame = (time=0,r=5) => ({time,width:2,height:1,fx:4/3,fy:1,cx:0,cy:0,
  depthM:[null,.8*r],rangeM:[null,r],hitIds:[null,'wall'],points:[null,[.6*r,0,.8*r]]});
const sample = (options,input=frame()) => rig(options).push(0,input).delivered.frame;
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-12, a+' vs '+b);
function miss(f,i) {
  for (const key of ['depthM','rangeM','hitIds','points']) assert.equal(f[key][i],null);
}

for (const [periodTicks,latencyTicks] of [[24,0],[48,72],[240,24],[24,240]]) {
  const sensor = rig({periodTicks,latencyTicks});
  for (let tick=0;tick<=960;tick+=24) {
    const captureTick = Math.floor((tick-latencyTicks)/periodTicks)*periodTicks;
    const result = sensor.push(tick,frame(tick/240));
    assert.deepEqual(result,{tick,captured:tick%periodTicks===0,delivered:captureTick<0 ? null :
      {captureTick,deliveryTick:captureTick+latencyTicks,frame:frame(captureTick/240)}});
    if (result.delivered) result.delivered.frame.points[1][0] = 999;
  }
}

const options = {...defaults,latencyTicks:24};
const delayed = createDepthSensor(options);
options.dropoutProbability = 1;
const input = frame();
delayed.push(0,input);
input.points[1][0] = 99;
input.hitIds[1] = 'changed';
assert.deepEqual(delayed.push(24,frame()).delivered.frame,frame());

const frozen = frame(0,1.26);
Object.freeze(frozen.points[1]);
Object.values(frozen).forEach(Object.freeze);
Object.freeze(frozen);
assert.deepEqual(sample(defaults,frozen),frozen);
const quantized = sample({quantizationM:.1},frozen);
close(quantized.rangeM[1],1.3);
close(quantized.depthM[1],1.04);
close(quantized.points[1][0],.78);
close(quantized.points[1][2],1.04);
miss(quantized,0);
miss(sample({dropoutProbability:1}),1);
miss(sample({maxRange:4.99}),1);
miss(sample({quantizationM:.1,maxRange:1.28},frozen),1);
miss(sample({quantizationM:.1},frame(0,.04)),1);
assert.equal(sample({quantizationM:.1,maxRange:.3},frame(0,.29)).rangeM[1],.3);
const shared = frame();
shared.hitIds = shared.rangeM;
assert.equal(sample({quantizationM:.09},shared).hitIds[1],5);
const objectPoint = frame(0,1.26);
objectPoint.points[1] = {x:.756,y:0,z:1.008};
objectPoint.hitIds[1] = 0;
const measured = sample({quantizationM:.1},objectPoint);
close(measured.points[1].z,1.04);
assert.equal(measured.hitIds[1],0);

function surface(r) {
  const f = frame();
  f.rangeM[0] = f.depthM[0] = r;
  f.hitIds[0] = 'floor';
  f.points[0] = [0,0,r];
  return f;
}
const zero = surface(0);
const noisy = {seed:0,noiseStdM:.1};
assert.ok(sample(noisy,surface(1)).rangeM[0] > 1); // Positive noise at pixel zero.
assert.deepEqual(sample(defaults,zero),frame());
assert.deepEqual(sample(noisy,zero),sample(noisy));
assert.deepEqual(zero,surface(0));
assert.throws(()=>sample(defaults,{...zero,points:[[1e-12,0,0],zero.points[1]]}));
assert.throws(()=>sample(defaults,{...frame(),depthM:[null,0],points:[null,[5,0,0]]}));
assert.throws(()=>sample(defaults,{...frame(),points:[null,[4,0,3]]}));
assert.throws(()=>sample(defaults,{...frame(),depthM:[null,4+5e-9]}));
assert.doesNotThrow(()=>sample(defaults,{...frame(),depthM:[null,4+3e-9]}));

function blank(width,height) {
  const empty = () => Array(width*height).fill(null);
  return {...frame(),width,height,depthM:empty(),rangeM:empty(),hitIds:empty(),points:empty()};
}
assert.doesNotThrow(()=>sample(defaults,blank(96,72)));
assert.throws(()=>sample(defaults,blank(97,1)));
assert.throws(()=>sample(defaults,blank(1,73)));

function series(seed,dropoutProbability=0) {
  const sensor = rig({seed,noiseStdM:.1,dropoutProbability});
  return Array.from({length:2048},(_,i)=>{
    const f = sensor.push(i*24,frame()).delivered.frame;
    miss(f,0);
    const r = f.rangeM[1];
    if (r === null) miss(f,1);
    else {
      assert.equal(f.hitIds[1],'wall');
      close(f.depthM[1],.8*r);
      close(f.points[1][0],.6*r);
      close(f.points[1][2],f.depthM[1]);
      close(Math.hypot(...f.points[1]),r);
    }
    return r;
  });
}
const ranges = series(0);
assert.deepEqual(ranges,series(0));
assert.notDeepEqual(ranges,series(0xffffffff));
const errors = ranges.map(r=>r-5);
assert.ok(errors.every(e=>Math.abs(e)<.7));
assert.ok(Math.abs(errors.reduce((s,e)=>s+e,0)/errors.length)<.01);
const rms = Math.sqrt(errors.reduce((s,e)=>s+e*e,0)/errors.length);
assert.ok(rms>.09 && rms<.11);
const dropped = series(0,.5);
assert.deepEqual(dropped,series(0,.5));
assert.ok(dropped.includes(null) && dropped.some(Number.isFinite));
dropped.forEach((r,i)=>assert.ok(r===null || r===ranges[i]));

for (const [key,invalid] of Object.entries({
  seed:[-1,.5,2**32],noiseStdM:[-.1,1.01],quantizationM:[-.01,.101],
  dropoutProbability:[-.01,1.01],periodTicks:[0,25,264],latencyTicks:[-24,1,264],
  maxRange:[.009,101]
})) {
  const partial = {...defaults};
  delete partial[key];
  assert.throws(()=>createDepthSensor(partial));
  for (const value of [...invalid,NaN,Infinity,'0',null]) assert.throws(()=>rig({[key]:value}));
}
assert.throws(()=>rig({extra:true}));
const sensor = rig({noiseStdM:.1});
for (const tick of [24,-24,NaN,'0']) assert.throws(()=>sensor.push(tick,frame()));
for (const invalid of [null,{},{...frame(),extra:true},...[
  {time:NaN},{width:1},{height:1.5},{fx:0},{fy:-1},{cx:Infinity},{cy:null},
  {rangeM:[null,-1]},{depthM:[null,null]},{hitIds:[0,1]},{points:[null,[NaN,0,4]]},
  {points:[null,[0,0,1]]},{rangeM:[null]},{hitIds:[null,{}]}
].map(change=>({...frame(),...change}))]) assert.throws(()=>sensor.push(0,invalid));
assert.equal(sensor.push(0,frame()).delivered.frame.rangeM[1],ranges[0]);
for (const tick of [0,12,48]) assert.throws(()=>sensor.push(tick,frame()));
assert.equal(sensor.push(24,frame()).delivered.frame.rangeM[1],ranges[1]);
console.log('RMS noise (m)',rms,'dropout',dropped.filter(r=>r===null).length,'of',dropped.length);
console.log('Depth sensor tests passed');

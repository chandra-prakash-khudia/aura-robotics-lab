import test from 'node:test';
import assert from 'node:assert/strict';
import {createSensorRig} from './dist/robot-sensors.mjs';

const zero=[0,0,0], identity=[0,0,0,1], h=Math.SQRT1_2;
const range={id:'r',type:'range',part:'p',offset:zero,axis:[2,0,0],maxRange:10,noiseStd:0};
const imu={id:'i',type:'imu',part:'p',offset:zero,gyroNoiseStd:0,accelNoiseStd:0};
const encoder={id:'e',type:'encoder',joint:'j',angleNoiseStd:0,speedNoiseStd:0};
const rig=(sensors,seed=1) => createSensorRig({gravity:[0,0,-10],sensors,seed});
const part=(id,position,dimensions=[1,1,1],orientation=identity) =>
  ({id,position,dimensions,orientation,mass:1});
const body=(id,position,partIds=[id]) =>
  ({id,position,partIds,velocity:zero,angularVelocity:zero});
function state(time=0) {
  return structuredClone({time,parts:[part('p',[1,2,3])],bodies:[body('p',[1,2,3])],
    joints:[{id:'j',angle:19.75,speed:-2}]});
}
function close(actual,expected) {
  assert.equal(actual.length,expected.length);
  expected.forEach((x,i) => assert.ok(Math.abs(actual[i]-x)<1e-10,actual+' vs '+expected));
}

test('translated boxes, oblique faces, welded exclusion and rotated mount',() => {
  const s=state();
  s.parts.push(part('weld',[3,2,3]),part('box',[7,2,3],[2,6,2],
    [0,0,Math.sin(Math.PI/8),Math.cos(Math.PI/8)]));
  s.bodies[0].partIds.push('weld');
  s.bodies.push(body('box',[7,2,3]));
  const read=() => rig([range]).sample(s).readings[0];
  assert.equal(read().hit,'box');
  assert.equal(read().hitKind,'part');
  close([read().distance],[6-Math.SQRT2]);
  s.parts[2].orientation=identity;
  assert.equal(read().distance,5);
  s.parts[0].orientation=[0,0,h,h];
  s.parts[2].position=s.bodies[1].position=[1,8,3];
  const r=rig([{...range,offset:[1,0,0]}]).sample(s).readings[0];
  close([r.distance],[2]);
});

test('floor at limit, misses, and noisy distance bounds',() => {
  const down={...range,axis:[0,0,-4],maxRange:3};
  const read=c => rig([c]).sample(state()).readings[0];
  assert.deepEqual(read(down),{id:'r',type:'range',distance:3,hit:'floor',hitKind:'floor'});
  for (const c of [range,{...down,maxRange:2},{...down,axis:[0,0,1]}])
    assert.deepEqual(read(c),{id:'r',type:'range',distance:null,hit:null,hitKind:null});
  const noisy=rig([{...down,noiseStd:100}]);
  const distances=Array.from({length:20},(_,i) => noisy.sample(state(i)).readings[0].distance);
  assert.ok(distances.every(x => x>=0 && x<=3));
  assert.ok(distances.includes(0) && distances.includes(3));
});

test('zero-mass base IMU and static part named floor above the ground',() => {
  const s=state();
  s.parts[0].mass=0;
  s.parts.push({...part('floor',[1,2,1]),mass:0});
  s.bodies.push(body('floor',[1,2,1]));
  const down={...range,axis:[0,0,-1]};
  const r=rig([imu,down,{...down,id:'ground',offset:[2,0,0]}]);
  assert.equal(r.sample(s).readings[0].acceleration,null);
  s.time=1;
  const [fixed,target,ground]=r.sample(s).readings;
  close(fixed.angularVelocity,zero);
  close(fixed.acceleration,[0,0,10]);
  assert.deepEqual(target,{id:'r',type:'range',distance:1.5,hit:'floor',hitKind:'part'});
  assert.deepEqual(ground,{id:'ground',type:'range',distance:3,hit:'floor',hitKind:'floor'});
});

test('reject negative and nonfinite part masses',() => {
  for (const mass of [-Number.MIN_VALUE,NaN,Infinity,-Infinity]) {
    const s=state();
    s.parts[0].mass=mass;
    assert.throws(() => rig([imu]).sample(s),RangeError);
  }
});

test('static support and free fall in rotated part axes',() => {
  const r=rig([imu]);
  const read=s => r.sample(s).readings[0];
  assert.equal(read(state()).acceleration,null);
  close(read(state(1)).acceleration,[0,0,10]);
  const s=state(2);
  s.parts[0].orientation=[0,h,0,h];
  s.bodies[0].angularVelocity=[0,0,2];
  const m=read(s);
  close(m.angularVelocity,[-2,0,0]);
  close(m.acceleration,[-10,0,0]);
  s.time=2.25;
  s.bodies[0].velocity=[0,0,-2.5];
  close(read(s).acceleration,zero);
});

test('differentiate world velocity at offset from body COM before rotating',() => {
  const r=rig([{...imu,offset:[1,0,0]}]);
  const s=state();
  s.bodies[0].position=[0,2,3];
  s.bodies[0].angularVelocity=[0,0,Math.PI];
  r.sample(s); // point velocity (0,2pi,0)
  s.time=.5;
  s.parts[0].position=[0,3,3];
  s.parts[0].orientation=[0,0,h,h];
  // point velocity (-2pi,0,0), then inverse quarter turn
  close(r.sample(s).readings[0].acceleration,[-4*Math.PI,4*Math.PI,10]);
});

test('unwrapped encoder, ordered outputs, seeded replay and ownership',() => {
  assert.deepEqual(rig([encoder]).sample(state()),{time:0,
    readings:[{id:'e',type:'encoder',angle:19.75,speed:-2}]});
  const configs=[{...encoder,angleNoiseStd:.1,speedNoiseStd:.2},
    {...imu,gyroNoiseStd:.1,accelNoiseStd:.3}];
  const a=rig(configs,0), b=rig(configs,0);
  const first=b.sample(state()), out=a.sample(state());
  assert.deepEqual(out,first);
  assert.notDeepEqual(out,rig(configs,1).sample(state()));
  assert.deepEqual(out.readings.map(x => x.id),['e','i']);
  out.readings[1].angularVelocity[0]=99;
  out.readings.shift();
  assert.deepEqual(a.sample(state()),first);
  const second=b.sample(state(1));
  assert.deepEqual(a.sample(state(1)),second);
  a.reset();
  assert.deepEqual(a.sample(state()),first);
  assert.deepEqual(a.sample(state(1)),second);
});

test('invalid configs',() => {
  for (const sensors of [[range,range],Array.from({length:17},(_,i) => ({...imu,id:'i'+i})),
    [{...imu,id:''}],[{...imu,part:'../x'}],[{...encoder,joint:3}],
    [{...range,extra:true}],[{...range,axis:zero}],[{...range,maxRange:1001}],
    [{...range,maxRange:0}],[{...imu,offset:[0,Infinity,0]}],[{...imu,gyroNoiseStd:-1}],
    [{...encoder,angleNoiseStd:NaN}],[{...range,type:'camera'}],[{id:'x',type:'imu'}]])
    assert.throws(() => rig(sensors));
  assert.throws(() => rig([imu],1.2));
  assert.throws(() => createSensorRig({gravity:[0,0],sensors:[]}));
});

test('validate even cached snapshots and roll back failed samples',() => {
  const sensors=[{...encoder,speedNoiseStd:1},imu,range];
  const a=rig(sensors), b=rig(sensors);
  a.sample(state());
  b.sample(state());
  for (const corrupt of [
    s => s.joints.pop(), s => s.joints[0].speed=Infinity,
    s => s.parts[0].orientation=[0,0,0,0], s => s.parts[0].dimensions[2]=-1,
    s => s.parts.push(s.parts[0]), s => s.bodies[0].partIds.push('p'),
    s => s.bodies[0].velocity=[1,2], s => s.bodies.pop(),
    s => s.parts[0].id=s.bodies[0].partIds[0]='other',
    s => s.time=NaN, s => s.time=-1
  ]) {
    const s=state();
    corrupt(s);
    assert.throws(() => a.sample(s));
  }
  const tiny=state(Number.MIN_VALUE);
  tiny.bodies[0].velocity=[1,0,0];
  assert.throws(() => a.sample(tiny));
  assert.deepEqual(a.sample(state(1)),b.sample(state(1)));
  assert.throws(() => a.sample(state(.5)));
  assert.deepEqual(a.sample(state(2)),b.sample(state(2)));
});

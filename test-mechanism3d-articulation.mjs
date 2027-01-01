import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createMechanicalWorld,DT} from './dist/mechanism3d.mjs';

const zero = [0,0,0], gravity = [0,0,-9.81];
const cube = d => [d,d,d];
const part = (id,position,mass=1,dimensions=cube(.1),rotation=zero) =>
  ({id,position,mass,dimensions,rotation});
const world = (parts,extra={}) => createMechanicalWorld({
  parts,links:[],gravity:zero,friction:0,restitution:0,collisions:true,...extra
});
const near = (a,b,tol=1e-9) => assert.ok(Math.abs(a-b)<=tol,`${a} != ${b}`);
const anchor = [0,0,2];
const arm = [part('a',anchor,0),part('b',[.5,0,2],1,[1,.08,.08])];
const joint = {id:'j',a:'a',b:'b',anchor,axis:[0,0,2],speed:3,maxTorque:4};

test('inactive extensions keep legacy shape and positive mass requirement', () => {
  const options = {collisions:false,joints:[]};
  assert.deepEqual(Object.keys(world([arm[1]],options).snapshot()),
    ['time','parts','bodies','energy','contacts']);
  assert.throws(() => world(arm,options));
});

test('rotated parallel bars have overlapping AABBs but separate along a face axis', () => {
  const bar = (id,x,y) => part(id,[x,y,2],1,[1,.05,.05],[0,0,Math.PI/4]);
  const w = world([bar('a',0,0),bar('b',-.05,.05)]);
  assert.deepEqual(w.step().bodyContacts,[]);
});

test('skew rods separate on an edge cross axis and meet at a single point', () => {
  const rods = z => world([part('a',anchor,1,[1,.1,.1],[.4,0,0]),
    part('b',[0,0,2+z],1,[1,.1,.1],[.5,.3,1.2])]);
  assert.equal(rods(.15).snapshot().bodyContacts.length,0);
  const w = rods(.14);
  const {bodyContacts:h} = w.snapshot();
  assert.equal(h.length,1);
  const [x,y,z] = h[0].normal;
  near(x,0);
  near(y*Math.cos(.3)*Math.sin(1.2)-z*Math.sin(.3),0);
  near(Math.hypot(x,y,z),1);
  assert.ok(z>0);
  near(h[0].point[0],.03079,1e-5);
  w.applyImpulse('b',[0,0,-1]);
  assert.ok(w.step().bodies[0].velocity[2]<0);
});

test('elastic 1 cm cubes exchange velocity, including a million-to-one mass ratio', () => {
  for (const mass of [1e-6,1]) {
    const w = world([part('a',anchor,1e-6,cube(.01)),part('b',[.02,0,2],mass,cube(.01))],
      {restitution:1});
    w.applyImpulse('a',[1e-6,0,0]);
    const before = w.snapshot().energy.kinetic;
    const {bodies:[a,b],energy} = w.step(12);
    near(a.velocity[0],(a.mass-b.mass)/(a.mass+b.mass),1e-6);
    near(b.velocity[0],2*a.mass/(a.mass+b.mass),1e-9);
    near(a.mass*a.velocity[0]+b.mass*b.velocity[0],1e-6,1e-12);
    near(energy.kinetic/before,1,.01);
  }
});

test('gravity-loaded motor stays anchored through multiple turns, fixed base ignores impulses', () => {
  const w = world(arm,{joints:[joint],gravity});
  const base = w.snapshot().bodies[0];
  w.applyImpulse('a',[1,2,3],[5,6,7]);
  let peak = 0;
  for (let i=0;i<2400;i++) {
    const s = w.step(), j = s.joints[0];
    assert.deepEqual(s.bodies[0],base);
    assert.equal(s.bodyContacts.length,0);
    assert.ok(Math.abs(j.motorTorque)<=4+1e-12);
    if (!i) {
      near(j.motorTorque,4);
      near(j.speed,4*DT/((1+.08**2)/12+.25),1e-5);
    }
    peak = Math.max(peak,j.anchorError);
  }
  const [j] = w.snapshot().joints;
  assert.ok(peak<.001);
  near(j.speed,3,.15);
  assert.ok(j.angle>29 && j.angle<30);
  w.setMotor('j',-3,0);
  near(w.step().joints[0].motorTorque,0);
  assert.ok(w.snapshot().joints[0].speed>2.9);
});

test('two dynamic rotors share equal opposite angular impulses about an oblique axis', () => {
  const w = world([part('a',anchor),part('b',anchor,1e-6)],
    {collisions:false,joints:[{...joint,axis:[1,2,3]}]});
  const {bodies:[a,b],joints:[j]} = w.step(100);
  near(j.speed,3);
  for (let i=0;i<3;i++) {
    near(a.angularVelocity[i]+1e-6*b.angularVelocity[i],0);
    near(b.angularVelocity[i]-a.angularVelocity[i],3*(i+1)/Math.sqrt(14));
  }
});

test('arm transfers impulse to a movable cube and reverses', () => {
  const w = world([...arm,part('c',[.8,.3,2],.1)],{joints:[joint],friction:.3});
  let struck = false;
  for (let i=0;i<120;i++) {
    const {bodyContacts:h} = w.step();
    struck ||= h.some(c => c.b==='c' && c.normalImpulse>0);
  }
  assert.ok(struck);
  const s = w.snapshot();
  assert.ok(s.bodies[2].velocity[1]>.5);
  w.setMotor('j',-2,5);
  const [j] = w.step(240).joints;
  near(j.speed,-2,.1);
  assert.ok(j.angle<s.joints[0].angle);
});

test('per-part compound contacts, snapshot isolation and tick batching', () => {
  const parts = [part('z',[.5,0,2]),part('a',anchor),part('c',[.5,.1,2]),part('d',[.25,0,2])];
  const options = {links:[{a:'z',b:'a'}]};
  const w = world(parts,options), other = world([...parts].reverse(),options);
  const h = w.snapshot().bodyContacts;
  assert.equal(h.length,4);
  for (const c of h) {
    assert.equal(c.a,'a');
    assert.equal(c.b,'c');
    near(c.normal[1],1);
    near(c.point[1],.05);
  }
  h[0].point.fill(42);
  h[0].normal.fill(0);
  assert.deepEqual(w.snapshot(),other.snapshot());
  for (const t of [w,other]) t.applyImpulse('c',[0,-1,0]);
  for (let i=0;i<50;i++) w.step();
  const s = other.step(50);
  assert.deepEqual(w.snapshot(),s);
  assert.ok(s.bodies[0].angularVelocity[2]<0);
});

test('resting stack shares load across floor and face, friction slows sliding', () => {
  const parts = [part('a',[0,0,.05]),part('b',[0,0,.15])];
  const w = world(parts,{gravity,friction:.5});
  const s = w.step(480);
  assert.equal(s.contacts,4);
  assert.equal(s.bodyContacts.length,4);
  assert.ok(s.energy.kinetic<1e-8);
  near(s.bodies[1].position[2],.15,.0001);
  near(s.bodyContacts.reduce((a,c) => a+c.normalImpulse,0),9.81*DT/2,1e-5);
  const slide = world([{...parts[0],mass:0},parts[1]],{gravity,friction:.5});
  slide.applyImpulse('b',[.1,0,0]);
  assert.ok(slide.step().bodies[1].velocity[0]<.1);
});

test('invalid extensions and atomic commands', () => {
  const parts = [...arm,part('c',anchor)];
  for (const bad of [{collisions:1},{joints:null},{links:[{a:'a',b:'b'}]},
    {links:[{a:'b',b:'c'}],joints:[{...joint,a:'c'}]},
    {joints:[joint,{...joint,b:'c'}]},{joints:[joint,{...joint,id:'k'}]},
    ...[{axis:zero},{axis:[1,NaN,2]},{anchor:[]},{a:'b'},{b:'missing'},{id:''},
      {speed:Infinity},{maxTorque:-1}].map(p => ({joints:[{...joint,...p}]}))])
    assert.throws(() => world(parts,bad));
  const w = world(arm,{joints:[joint]}), control = world(arm,{joints:[joint]});
  for (const args of [['x',1,2],['j',NaN,4],['j',-3,-1],['j',-2,Infinity]])
    assert.throws(() => w.setMotor(...args));
  assert.throws(() => w.applyImpulse('b',[1,2,3],[1,NaN,0]));
  assert.deepEqual(w.step(100),control.step(100));
});

test('a first-substep rebound remains observable for one tick', () => {
  const w = world([part('a',anchor),part('b',[.101,0,2])],{restitution:1});
  w.applyImpulse('a',[1,0,0]);
  const h = w.step().bodyContacts;
  assert.equal(h.length,4);
  near(h.reduce((sum,c) => sum+c.normalImpulse,0),1);
  assert.deepEqual(w.step().bodyContacts,[]);
});

test('passive hinge arrests off-axis rotation but allows axial spin', () => {
  const w = world(arm,{joints:[{...joint,maxTorque:0}]});
  w.applyImpulse('b',[0,0,.1],[.5,.03,2]);
  w.applyImpulse('b',[0,.2,0],[1,0,2]);
  const {bodies:[,b],joints:[j]} = w.step(120);
  near(b.angularVelocity[0],0);
  near(b.angularVelocity[1],0);
  near(j.speed,.2/((1+.08**2)/12+.25),.001);
  near(j.motorTorque,0);
  assert.ok(j.anchorError<.001);
});

test('accepts a fixed-base serial chain with two comparable links', () => {
  const parts = [...arm,part('c',[1.5,0,2],1,[1,.08,.08])];
  const second = {...joint,id:'k',a:'b',b:'c',anchor:[1,0,2]};
  const w = world(parts,{gravity,collisions:false,joints:[joint,second]});
  const {joints} = w.step();
  assert.equal(joints.length,2);
  for (const j of joints) assert.ok(Number.isFinite(j.speed) && j.anchorError<.001);
});

test('rejects a two-hinge chain with a 1 mg link and 1 kg payload at creation', () => {
  const parts = [arm[0],{...arm[1],mass:1e-6},part('c',[1,0,2],1)];
  const second = {...joint,id:'k',a:'b',b:'c',anchor:[1,0,2]};
  for (const joints of [[joint,second],[second,joint]]) {
    assert.throws(() => world(parts,{gravity,collisions:false,joints}),RangeError);
  }
});

test('rejects shared fixed bases and different part IDs on one welded body', () => {
  const parts = [...arm,part('c',[2,0,2]),part('d',[3,0,2])];
  for (const b of ['a','c']) {
    const joints = [joint,{...joint,id:'k',a:'d',b}];
    assert.throws(() => world(parts,{links:[{a:'b',b:'c'}],joints}),RangeError);
  }
});

test('disjoint fixed-base hinges drive independently under gravity', () => {
  const parts = [...arm,part('c',[3,0,2],0),part('d',[3.5,0,2])];
  const second = {...joint,id:'k',a:'c',b:'d',anchor:[3,0,2],speed:-2};
  const w = world(parts,{gravity,joints:[joint,second]});
  const [j,k] = w.step(240).joints;
  near(j.speed,3,.01);
  near(k.speed,-2,.01);
  assert.ok(j.anchorError<.001 && k.anchorError<.001);
  w.setMotor('k',1,4);
  const [first,next] = w.step(240).joints;
  near(first.speed,3,.01);
  near(next.speed,1,.01);
});

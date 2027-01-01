import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DT, createMechanicalWorld as world} from './dist/mechanism3d.mjs';

const zero = [0,0,0];
const part = (id='a',position=[0,0,10],extra={}) =>
  ({id,position,mass:2,dimensions:[1,1,1],rotation:zero,...extra});
const spec = (parts=[part()],extra={}) =>
  ({parts,links:[],gravity:zero,friction:0,restitution:0,...extra});
const earth = {gravity:[0,0,-9.81]};
const near = (a,b,tol=1e-10) => assert.ok(Math.abs(a-b)<=tol,`${a} != ${b}`);
const vector = (a,b,tol) => {
  assert.equal(a.length,b.length);
  a.forEach((x,i) => near(x,b[i],tol));
};
const body = w => w.snapshot().bodies[0];

test('ballistic COM, linear momentum and energy', () => {
  assert.equal(DT,1/240);
  const w = world(spec(undefined,earth));
  w.applyImpulse('a',[4,-2,0]);
  const s = w.step(240);
  assert.equal(s.time,1);
  vector(s.parts[0].position,[2,-1,10-9.81/2]);
  vector(body(w).velocity,[2,-1,-9.81]);
  vector(body(w).angularVelocity,zero);
  near(s.energy.total,196.2+5);
  near(s.energy.kinetic,5+9.81**2);
  assert.equal(s.contacts,0);
});

test('rotated tensor with nonzero xy products and a pure torque couple', () => {
  const w = world(spec([part('a',undefined,{mass:12,dimensions:[1,2,3],rotation:[0,0,Math.PI/4]})]));
  w.applyImpulse('a',[0,0,1],[0,1,10]);
  w.applyImpulse('a',[0,0,-1]);
  // L = (1,0,0), moments 13,10,5 in principal axes.
  vector(body(w).angularVelocity,[(1/13+1/10)/2,(1/13-1/10)/2,0]);
  vector(body(w).velocity,zero);
  near(w.snapshot().energy.kinetic,(1/13+1/10)/4);
  vector(w.snapshot().parts[0].orientation,[0,0,Math.sin(Math.PI/8),Math.cos(Math.PI/8)]);
});

function momentum({angularVelocity,orientation:[x,y,z,h]},moments) {
  const R = [[1-2*y*y-2*z*z,2*x*y-2*h*z,2*x*z+2*h*y],
    [2*x*y+2*h*z,1-2*x*x-2*z*z,2*y*z-2*h*x],
    [2*x*z-2*h*y,2*y*z+2*h*x,1-2*x*x-2*y*y]];
  const localL = moments.map((I,i) => I*R.reduce((v,row,j) => v+row[i]*angularVelocity[j],0));
  return R.map(row => row.reduce((v,r,i) => v+r*localL[i],0));
}

test('free asymmetric top precesses while conserving angular momentum', () => {
  const w = world(spec([part('a',undefined,{mass:12,dimensions:[1,2,3]})]));
  w.applyImpulse('a',[0,0,10],[-1,1,10]);
  const s = w.step(240);
  assert.ok(Math.abs(body(w).angularVelocity[2]) > .01);
  vector(momentum(body(w),[13,10,5]),[10,10,0]);
  near(s.energy.kinetic,100/24+50/13+5,1e-4);
});

test('slender free rotor conserves energy and world momentum for five seconds', () => {
  const w = world(spec([part('a',[0,0,10],{mass:1,dimensions:[1,.05,.05]})]));
  w.applyImpulse('a',[0,0,5/6],[.5,.025,10]);
  w.applyImpulse('a',[0,0,-5/6]);
  const moments = [.005/12,1.0025/12,1.0025/12];
  const L = [1/48,-5/12,0];
  const energy = L.reduce((sum,x,i) => sum+x*x/(2*moments[i]),0);
  for (let i=0;i<1200;i++) {
    const s = w.step();
    near(s.energy.kinetic/energy,1,.01);
    vector(momentum(s.bodies[0],moments),L);
    near(Math.hypot(...s.bodies[0].orientation),1);
  }
  assert.ok(Math.abs(body(w).angularVelocity[2]) > .01);
});

test('thin plate uses only four bottom corners after deep penetration', () => {
  for (const restitution of [0,.5]) {
    const w = world(spec([part('a',[0,0,1],{dimensions:[1,1,.01]})],
      {...earth,friction:.6,restitution}));
    const ticks = Math.ceil(Math.sqrt(2*.995/9.81)/DT);
    assert.ok(1-9.81*(ticks*DT)**2/2 < -.005);
    assert.equal(w.step(ticks-1).contacts,0);
    assert.equal(w.step().contacts,4);
    vector(body(w).position,[0,0,.005]);
    vector(body(w).velocity,[0,0,restitution*9.81*ticks*DT]);
    vector(body(w).angularVelocity,zero);
    assert.equal(w.step().contacts,restitution ? 0 : 4);
    assert.equal(w.step(1200).contacts,4);
    vector(body(w).velocity,zero);
  }
});

test('welded COM, parallel axis inertia, rigid offsets and isolated overlapping body', () => {
  const w = world(spec([part('z',[3,0,10],{mass:1}),part('a',[0,0,10],{mass:3}),part('b')],
    {links:[{a:'z',b:'a'}]}));
  assert.deepEqual(body(w).partIds,['a','z']);
  vector(body(w).position,[.75,0,10]);
  const I = 4/6+3*.75**2+2.25**2;
  w.applyImpulse('a',[0,I,0],[1.75,0,10]);
  vector(body(w).angularVelocity,[0,0,1]);
  const {parts:[a,b,z]} = w.step(480);
  vector(z.position.map((v,i) => v-a.position[i]),[3*Math.cos(2),3*Math.sin(2),0]);
  vector(a.orientation,[0,0,Math.sin(1),Math.cos(1)]);
  vector(z.orientation,a.orientation);
  vector(b.position,[0,0,10]);
});

test('tiny inertia and stable narrow support', () => {
  const w = world(spec([part('a',undefined,{mass:1e-7,dimensions:[.001,.001,.001]})]));
  w.applyImpulse('a',[0,1e-10,0],[.0005,0,10]);
  vector(body(w).angularVelocity,[0,0,3]);
  const rest = world(spec([part('a',[0,0,.05],{mass:.001,dimensions:[.01,.01,.1]})],
    {...earth,friction:.6,restitution:.8}));
  assert.equal(rest.step(1200).contacts,4);
  vector(body(rest).velocity,zero);
  vector(body(rest).position,[0,0,.05]);
});

test('tilted falling box stays above floor and settles', () => {
  const w = world(spec([part('a',[0,0,2],{dimensions:[.4,.6,.8],rotation:[.3,.6,.7]})],
    {...earth,friction:.6,restitution:.2}));
  for (let i=0;i<1200;i++) {
    const p = w.step().parts[0];
    const [x,y,z,h] = p.orientation;
    near(Math.hypot(...p.orientation),1);
    const extent = .2*Math.abs(2*(x*z-h*y))+.3*Math.abs(2*(y*z+h*x))+.4*Math.abs(1-2*x*x-2*y*y);
    assert.ok(p.position[2] >= extent-1e-10);
  }
  assert.ok(w.snapshot().energy.kinetic < 1e-6);
});

test('normal restitution and sliding Coulomb friction', () => {
  for (const friction of [0,.25]) {
    const w = world(spec([part('a',[0,0,.5])],{friction,restitution:.5}));
    w.applyImpulse('a',[10,0,-4]);
    w.step();
    vector(body(w).velocity,[5-3*friction,0,1],1e-6);
  }
});

test('fixed tick batching and defensive copies', () => {
  const s = spec([part('a',[0,0,1],{rotation:[.2,.3,.4]})],{gravity:[0,0,-10],friction:.4});
  const a = world(s), b = world(s);
  s.gravity.fill(0);
  s.parts[0].dimensions.fill(9);
  s.parts[0].position.fill(9);
  const snap = a.snapshot();
  snap.bodies[0].orientation.fill(9);
  snap.parts[0].dimensions.fill(8);
  snap.bodies[0].velocity.fill(1);
  assert.deepEqual(a.step(0),b.snapshot());
  for (let i=0;i<300;i++) a.step();
  assert.deepEqual(a.snapshot(),b.step(300));
});

test('reject malformed inputs without partial impulses', () => {
  for (const bad of [null,spec([]),spec([part(),part()]),spec(Array.from({length:129},(_,i)=>part(String(i)))),
    spec([part('')]),spec([part('a',[0,0,.51],{rotation:[Math.PI/4,0,0]})]),
    ...[{mass:0},{mass:Infinity},{dimensions:[1,-1,1]},{rotation:[0,NaN,0]},{position:[1,2]}]
      .map(p => spec([{...part(),...p}])),
    ...[{gravity:Array(3)},{friction:-1},{restitution:1.1},{links:[{a:'a',b:'x'}]}].map(p => spec(undefined,p))])
    assert.throws(() => world(bad));
  const w = world(spec());
  for (const n of [-1,1.5,Infinity,NaN]) assert.throws(() => w.step(n));
  assert.throws(() => w.applyImpulse('x',zero));
  assert.throws(() => w.applyImpulse('a',[1,2,Infinity]));
  assert.throws(() => w.applyImpulse('a',[1,2,3],[]));
  vector(body(w).velocity,zero);
});

test('Euler order, transitive links, cycles and canonical IDs', () => {
  const angles = [Math.PI/2,Math.PI/2,Math.PI/2];
  const parts = [part('z'),part('10',undefined,{rotation:angles}),part('2')];
  const links = [{a:'z',b:'2'},{a:'10',b:'z'}];
  const w = world(spec(parts,{links}));
  const s = w.snapshot();
  assert.equal(s.bodies.length,1);
  assert.equal(body(w).id,'10');
  assert.deepEqual(body(w).partIds,['10','2','z']);
  near(body(w).mass,6);
  // At pitch pi/2 equal roll and yaw cancel.
  vector(s.parts[0].orientation,[0,Math.SQRT1_2,0,Math.SQRT1_2]);
  assert.deepEqual(world(spec([...parts].reverse(),{links:[...links,{a:'2',b:'10'}]})).snapshot(),s);
});

test('extreme free spin stays finite and deterministic across tick batches', () => {
  const s = spec([part('a',undefined,{mass:1e-12,dimensions:[1,.05,.03]})]);
  const a = world(s), b = world(s);
  for (const w of [a,b]) {
    w.applyImpulse('a',[0,0,1e6],[.5,.025,10]);
    w.applyImpulse('a',[0,0,-1e6]);
  }
  const energy = a.snapshot().energy.kinetic;
  for (let i=0;i<10;i++) {
    const state = a.step();
    near(state.energy.kinetic/energy,1,.01);
    near(Math.hypot(...state.bodies[0].orientation),1);
    assert.ok(state.bodies[0].angularVelocity.every(Number.isFinite));
  }
  assert.deepEqual(a.snapshot(),b.step(10));
});

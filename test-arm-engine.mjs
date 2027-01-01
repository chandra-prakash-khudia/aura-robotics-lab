import assert from 'node:assert/strict';
import {createMechanicalWorld as world,DT} from './dist/mechanism3d.mjs';

const near = (x,y,tol) => assert.ok(Math.abs(x-y)<=tol,`${x} vs ${y} ± ${tol}`);
const part = (id,mass,x,z=3,dimensions=[1,.1,.1]) =>
  ({id,mass,position:[x,0,z],dimensions,rotation:[0,0,0]});
function spec(n=2,g=9.81) {
  const parts = [part('0',0,0,3,[.1,.1,.1])], joints = [];
  for (let i=0;i<n;i++) {
    parts.push(part(String(i+1),1,i+.5));
    joints.push({id:String(i),a:String(i),b:String(i+1),anchor:[i,0,3],
      axis:[0,1,0],speed:0,maxTorque:0});
  }
  return {parts,joints,links:[],gravity:[0,0,-g],friction:.3,restitution:0,collisions:true};
}

const H = DT/2;
// Free-fall displacement per half step, divided by the .6 correction
// fraction. Allow another such displacement for centripetal acceleration.
const sag = 9.81*H*H/1.2;
function exercise(n) {
  const w = world(spec(n));
  const base = w.snapshot().bodies[0];
  const targets = [-.5,.8,-.4].slice(0,n);
  const command = angles => angles.forEach((a,i) => w.setServo(String(i),a,80));
  function run(ticks) {
    let s;
    for (let t=0;t<ticks;t++) {
      s = w.step();
      assert.ok(Number.isFinite(s.energy.total));
      assert.deepEqual(s.bodies[0],base);
      for (const j of s.joints) {
        assert.ok(Math.abs(j.motorTorque)<=80+1e-12);
        assert.ok(j.anchorError<2*sag);
      }
    }
    return s;
  }
  command(targets.map(() => 0));
  const horizontal = run(1200);
  horizontal.joints.forEach((j,i) => {
    // k unit masses at distances .5, 1.5, ..., k-.5 m.
    near(j.motorTorque,-9.81*(n-i)**2/2,1e-8);
    near(j.angle,0,1e-10);
    near(j.speed,0,1e-10);
  });
  command(targets);
  const settled = run(720);
  settled.joints.forEach((j,i) => {
    assert.equal(j.mode,'position');
    assert.equal(j.targetAngle,targets[i]);
    // After the slew, >20 proportional time constants have elapsed.
    near(j.angle,targets[i],1e-7);
    near(j.speed,0,1e-6);
    const pivot = settled.bodies[i+1].position[0] -
      .5*Math.cos(targets.slice(0,i+1).reduce((a,b) => a+b));
    const lever = settled.bodies.slice(i+1).reduce((r,b) => r+b.position[0]-pivot,0);
    near(j.motorTorque,-9.81*lever,1e-6);
  });
  return settled;
}
assert.deepEqual(exercise(2),exercise(2));
exercise(3);

// Air, zero gravity. First tick from rest with a saturated shoulder:
// M q'' = [1,0]. I = (length² + thickness²)/12 about each COM.
// First half step establishes the anchor velocity, second adds another
// impulse. The geometry change is O(H²), allow 1e-4 relative error.
{
  const w = world(spec(2,0));
  w.setServo('0',1,1);
  w.setServo('1',-1,0);
  const [a,b] = w.step().joints;
  const I = 1.01/12, A = 2*I+2.5, B = I+.75, C = I+.25;
  const det = A*C-B*B;
  near(a.motorTorque,1,1e-12);
  near(b.motorTorque,0,0);
  near(a.speed,DT*C/det,1e-6);
  near(b.speed,-DT*B/det,3e-6);
  w.applyImpulse('2',[0,0,-1]);
  assert.ok(w.step().joints[1].speed>0);
}

// An unpowered servo cannot hold the load. Invalid commands leave both
// visible state and subsequent motion unchanged.
{
  const w = world(spec()), control = world(spec());
  for (const sim of [w,control]) {
    sim.setServo('0',-.2,0);
    sim.setServo('1',.4,20,.5);
  }
  const before = w.snapshot();
  for (const args of [['?',0,1],['1',Math.PI+.01,1],['1',-4,1],
    ['1',NaN,1],['1',0,-1],['1',0,Infinity],['1',0,1,-1],['1',0,1,NaN]])
    assert.throws(() => w.setServo(...args),RangeError);
  assert.throws(() => w.setMotor('1',1,-1),RangeError);
  assert.deepEqual(w.snapshot(),before);
  const s = w.step(60);
  assert.deepEqual(s,control.step(60));
  assert.ok(s.joints[0].angle>.1);
  near(s.joints[0].motorTorque,0,0);
  near(s.joints[1].speed,.5,1e-8);
  w.setMotor('1',-.4,30);
  const j = w.step(30).joints[1];
  assert.equal(j.mode,'velocity');
  assert.equal(j.targetAngle,null);
  near(j.speed,-.4,1e-8);
}

// The distal link stalls on a fixed box. At first contact the top
// corner (.95,-.25) relative to the elbow is .05 m below the link axis.
{
  const s = spec();
  s.parts.push(part('stop',0,1.8,2.6,[.3,.3,.3]));
  const w = world(s);
  w.setServo('0',0,60);
  w.setServo('1',.8,10);
  const state = w.step(480), elbow = state.joints[1];
  assert.ok(state.bodyContacts.some(c => c.b==='stop' && c.normalImpulse>0));
  near(.25*Math.cos(elbow.angle)-.95*Math.sin(elbow.angle),.05,4*sag);
  near(elbow.motorTorque,10,1e-9);
  near(elbow.speed,0,1e-6);
  assert.ok(elbow.anchorError<4*sag);
}

// With the shoulder .6 m above the floor the lower distal edge stops
// when the vertical projections of length and half thickness sum to .6.
{
  const s = spec();
  for (const p of s.parts) p.position[2] = .6;
  for (const j of s.joints) j.anchor[2] = .6;
  const w = world(s);
  w.setServo('0',0,60);
  w.setServo('1',1,10);
  const state = w.step(480);
  const {angle,speed,anchorError} = state.joints[1];
  assert.ok(state.contacts>0 && anchorError<4*sag);
  near(Math.sin(angle)+.05*Math.cos(angle),.6,4*sag);
  near(speed,0,1e-6);
}

// Welded payload, reversed elbow, nonparallel wrist and shuffled specs.
{
  const s = spec(3);
  s.parts.push(part('payload',.5,3,3,[.1,.1,.1]));
  s.links.push({a:'3',b:'payload'});
  Object.assign(s.joints[1],{a:'2',b:'1'});
  s.joints[2].axis = [0,0,1];
  s.joints.reverse();
  const w = world(s);
  for (const j of s.joints) w.setServo(j.id,.2,100);
  const state = w.step(720);
  assert.equal(state.bodies[3].mass,1.5);
  for (const j of state.joints) {
    near(j.angle,.2,1e-6);
    assert.ok(j.anchorError<2*sag);
  }
}

// Only paths with a single grounded end and 2..3 moving bodies.
// Exercise mass [.01,100] kg, 100:1 spread, Frobenius inertia bounds
// (500, inverse 1e6, product 1e5), and min(3 m, 6 RMS radii) offsets.
function reject(change,pattern,n=2) {
  const s = spec(n);
  change(s);
  assert.throws(() => world(s),pattern);
}
reject(s => s.parts[1].mass=1e-6,/mass conditioning/);
reject(s => s.parts[2].mass=101,/mass conditioning/);
reject(s => {s.parts[1].mass=.1; s.parts[2].mass=11},/mass conditioning/);
reject(s => s.parts[1].dimensions=[1,.0001,.0001],/inertia conditioning/);
reject(s => s.parts[1].dimensions=[1,.002,.002],/inertia conditioning/);
reject(s => s.parts[1].dimensions=[100,1,1],/inertia conditioning/);
reject(s => s.joints[0].anchor[0]=-2,/anchor conditioning/);
reject(s => s.parts[0].mass=1,/serial chain/);
reject(s => s.parts[2].mass=0,/serial chain/);
reject(s => s.joints[1].a='0',/serial chain/);
reject(s => s.joints[2].a='1',/serial chain/,3);
reject(s => s.joints[2].b='0',/cycle/,3);
reject(s => s.joints[1].b='0',/loop/);
reject(() => {},/serial chain/,4);

// Legacy paths. Singletons retain unrestricted mass ratios, including
// floating pairs. With no extensions the exact ballistic path has no
// joint or body-contact keys.
{
  const s = spec(1,0);
  s.parts[0].mass = 1e-6;
  assert.doesNotThrow(() => world(s));
  s.parts[0].mass = 0;
  const w = world(s);
  w.setMotor('0',1,10);
  near(w.step(60).joints[0].speed,1,1e-10);
  w.setServo('0',-.2,10);
  near(w.step(480).joints[0].angle,-.2,1e-6);
  const free = world({...spec(0),parts:[part('box',1,0)],collisions:false});
  const state = free.step(120);
  near(state.parts[0].position[2],3-9.81*.5**2/2,1e-12);
  assert.ok(!('joints' in state || 'bodyContacts' in state));
  near(free.step(240).parts[0].position[2],.05,1e-10);
}
console.log('Arm dynamics, servos, contacts, validation and compatibility passed');

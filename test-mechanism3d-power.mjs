import test from 'node:test';
import assert from 'node:assert/strict';
import {createMechanicalWorld,DT} from './dist/mechanism3d.mjs';

const position = [0,0,3], z = [0,0,1];
const row = (id,impulseNms) => ({id,impulseNms});
const near = (x,y) => assert.ok(Math.abs(x-y)<=1e-10*Math.max(1,Math.abs(y)),x+' != '+y);

// Unit cubes of mass six have unit inertia about every centroidal axis.
function world(secondAxis) {
  const part = (id,mass) => ({id,mass,position,dimensions:[1,1,1],rotation:[0,0,0]});
  const hinge = (id,a,b,axis) => ({id,a,b,axis,anchor:position,speed:7,maxTorque:0});
  const parts = [part('a',0),part('b',6)];
  const joints = [hinge('root','a','b',z)];
  if (secondAxis) {
    parts.push(part('c',6));
    joints.push(hinge('end','b','c',secondAxis));
  }
  return createMechanicalWorld({parts,joints,links:[],gravity:[0,0,0],friction:0,restitution:0});
}

function verify(w,rows) {
  const before = w.snapshot();
  const probe = w.probeJointImpulses(rows);
  assert.deepEqual(w.snapshot(),before);
  const result = w.applyJointImpulses(rows);
  assert.deepEqual(result,probe);
  const after = w.snapshot();
  assert.equal(after.time,before.time);
  assert.deepEqual(after.parts,before.parts);
  assert.deepEqual(after.bodies[0],before.bodies[0]);
  after.bodies.forEach((b,i) => assert.deepEqual(b.velocity,before.bodies[i].velocity));
  const delta = after.energy.kinetic-before.energy.kinetic;
  near(result.kineticDeltaJ,delta);
  near(result.totalWorkJ,delta);
  near(result.joints.reduce((sum,j) => sum+j.workJ,0),delta);
  for (const {id,impulseNms,speedBefore,speedAfter,workJ} of result.joints) {
    assert.equal(impulseNms,rows.find(r => r.id===id).impulseNms);
    near(speedBefore,before.joints.find(j => j.id===id).speed);
    near(speedAfter,after.joints.find(j => j.id===id).speed);
    near(workJ,impulseNms*(speedBefore+speedAfter)/2);
  }
  return result;
}

test('grounded hinge adds and removes kinetic energy without advancing time',() => {
  const w = world();
  assert.deepEqual(verify(w,[]),{joints:[],kineticDeltaJ:0,totalWorkJ:0});
  for (const J of [2,-2,1e4,-1e4]) {
    const start = verify(w,[row('root',J)]);
    near(start.joints[0].speedAfter,J);
    near(start.totalWorkJ,J*J/2);
    near(verify(w,[row('root',-J)]).totalWorkJ,-J*J/2);
  }
});

test('shared link receives both kicks simultaneously in either input order',() => {
  const a = world(z), b = world(z);
  const rows = Object.freeze([row('root',2),row('end',-1)]);
  const report = verify(a,rows);
  assert.deepEqual(report,verify(b,[...rows].reverse()));
  assert.deepEqual(a.snapshot(),b.snapshot());
  assert.deepEqual(report.joints,[
    {...row('end',-1),speedBefore:0,speedAfter:-4,workJ:2},
    {...row('root',2),speedBefore:0,speedAfter:3,workJ:3}
  ]);
  assert.deepEqual(a.snapshot().bodies.map(body => body.angularVelocity[2]),[0,3,-1]);
  near(verify(a,[row('end',1),row('root',-2)]).totalWorkJ,-5);
});

test('distal axis follows a quarter turn of the parent',() => {
  const w = world([1,0,0]);
  w.applyJointImpulses([row('root',Math.PI)]);
  const before = w.step(1/DT);
  verify(w,[row('end',1)]);
  const after = w.snapshot();
  for (const i of [1,2]) {
    const delta = after.bodies[i].angularVelocity.map((x,k) => x-before.bodies[i].angularVelocity[k]);
    near(delta[0],0);
    near(delta[1],i===1 ? -1 : 1);
    near(delta[2],0);
  }
});

function rejects(w,rows) {
  const before = w.snapshot();
  for (const call of [w.probeJointImpulses,w.applyJointImpulses]) {
    assert.throws(() => call(rows),RangeError);
    assert.deepEqual(w.snapshot(),before);
  }
}

test('invalid batches are atomic even after a valid first row',() => {
  const w = world(z), good = row('root',1);
  w.applyJointImpulses([good]);
  for (const rows of [null,{},new Array(129),[good,,], [good,null],[good,good],
    [good,row('unknown',0)],[good,{id:'end'}],[good,row(1,0)]]) rejects(w,rows);
  for (const x of [NaN,Infinity,-Infinity,10001,-10001,'2',null])
    rejects(w,[good,row('end',x)]);
});

test('any armed motor or servo blocks both methods, even for empty input',() => {
  const w = world(z);
  for (const set of [w.setMotor,w.setServo]) {
    set('end',0,1);
    rejects(w,[]);
    rejects(w,[row('root',1)]);
    set('end',1,0);
    verify(w,[row('root',1)]);
  }
});

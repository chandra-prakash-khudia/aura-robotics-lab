import assert from 'node:assert/strict';
import test from 'node:test';
import {createMechanicalWorld, DT} from './dist/mechanism3d.mjs';

// Explicit rejection option. Nearest-turn sampling is ambiguous at pi
// radians per 1/480 s. 1500 rad/s is just below that threshold, 1600
// exceeds it. Chain commands reserve half the range (pi/2 per sample).
// External impulses can still drive actual motion beyond the sampling limit.
const limit = Math.PI/DT;
function rotors() {
  const parts = ['base','first','second'].map((id,i) => ({
    id, mass:i ? .01 : 0, dimensions:[.0323,.0323,.0323],
    position:[0,i*.04,1], rotation:[0,0,0]
  }));
  const joints = ['shoulder','elbow'].map((id,i) => ({
    id, a:parts[i].id, b:parts[i+1].id, anchor:[0,i*.04+.02,1],
    axis:[0,1,0], speed:0, maxTorque:10
  }));
  return {parts,joints,links:[],gravity:[0,0,0],friction:0,restitution:0};
}

for (const [i,id] of ['shoulder','elbow'].entries()) {
  test(id + ' rejects excessive rates without changing the active drive', () => {
    for (const speed of [1500,-1500,1600,-1600,limit+.001,-limit-.001]) {
      const spec = rotors();
      spec.joints[i].speed = speed;
      assert.throws(() => createMechanicalWorld(spec),RangeError);

      const world = createMechanicalWorld(rotors());
      const control = createMechanicalWorld(rotors());
      for (const w of [world,control]) w.setMotor(id,-4,10);
      assert.throws(() => world.setServo(id,1,0,Math.abs(speed)),RangeError);
      assert.deepEqual(world.snapshot(),control.snapshot());
      assert.deepEqual(world.step(),control.step());

      for (const w of [world,control]) w.setServo(id,1,10);
      assert.throws(() => world.setMotor(id,speed,0),RangeError);
      assert.deepEqual(world.snapshot(),control.snapshot());
      const state = world.step();
      assert.deepEqual(state,control.step());
      assert.ok(Math.abs(state.joints[i].speed-2)<1e-10);
    }
  });
}

test('accepted boundary winds continuously in both directions', () => {
  const spec = rotors();
  spec.joints[0].speed = limit;
  const world = createMechanicalWorld(spec);
  world.setServo('elbow',0,10,limit);
  for (const speed of [limit,-limit]) {
    if (speed<0) world.setMotor('shoulder',speed,10);
    // The first halfstep drifts before the motor impulse.
    let previous = world.step().joints[0];
    for (let i=0;i<16;i++) {
      const current = world.step().joints[0];
      assert.ok(Math.abs(current.speed-speed)<1e-9);
      assert.ok(Math.abs(current.angle-previous.angle-speed*DT)<1e-10);
      previous = current;
    }
  }
});

test('a singleton in the same world retains its velocity range', () => {
  const spec = rotors();
  spec.parts.push(...spec.parts.slice(0,2).map(p => ({...p,id:p.id+'2'})));
  spec.joints.push({...spec.joints[0],id:'pair',a:'base2',b:'first2',speed:1600});
  const world = createMechanicalWorld(spec);
  assert.ok(Math.abs(world.step().joints[2].speed-1600)<1e-9);
  world.setMotor('pair',-1600,10);
  assert.ok(Math.abs(world.step().joints[2].speed+1600)<1e-9);
  world.setMotor('pair',1e6,10);
  assert.throws(() => world.setMotor('pair',1e6+1,10),RangeError);
});

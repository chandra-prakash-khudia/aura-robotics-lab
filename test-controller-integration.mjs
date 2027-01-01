import assert from 'node:assert/strict';
import {createMechanicalWorld} from './dist/mechanism3d.mjs';
import {demoProject, createSimulation} from './dist/articulation-project.mjs';
import {createSensorRig} from './dist/robot-sensors.mjs';
import {createController} from './dist/robot-controller.mjs';

const physicsHz = 240, controlHz = 60, period = physicsHz / controlHz;
const project = demoProject();
assert.deepEqual(project.spec.gravity,[0,0,-9.80665]);
const jointIds = project.spec.joints.map(j => j.id);
assert.deepEqual(jointIds,['shoulder','elbow']);
const encoder = {type:'encoder',id:'arm',joint:'shoulder',angleNoiseStd:0,speedNoiseStd:0};
const sensors = [
  encoder,
  {...encoder,id:'noisy',angleNoiseStd:.001,speedNoiseStd:.01},
  {type:'range',id:'sky',part:'pedestal',offset:[0,0,.51],axis:[0,0,1],maxRange:2,noiseStd:0}
];
const lift = {op:'position',joint:'shoulder',target:-.6,maxTorque:16,maxSpeed:2};
const reached = {op:'until',sensor:'arm',field:'angle',comparison:'<=',threshold:-.2,timeoutCycles:90};
const bend = {op:'velocity',joint:'elbow',target:1,maxTorque:5};
const hold = {op:'wait',cycles:6};
const end = {op:'end'};
const mission = [lift,reached,bend,hold,end];

function start(steps) {
  const engine = createSimulation(project,createMechanicalWorld);
  const rig = createSensorRig({gravity:project.spec.gravity,sensors,seed:317});
  // Observe command timing while forwarding every call to the actual engine.
  const commands = [];
  const world = {
    snapshot: () => engine.snapshot(),
    step: n => engine.step(n),
    setServo: (...args) => engine.setServo(...args),
    setMotor(...args) {
      commands.push([engine.snapshot().time,...args]);
      return engine.setMotor(...args);
    }
  };
  const controller = createController({world,rig,jointIds,sensorIds:sensors.map(s => s.id),
    program:{schema:'aura-controller-v1',steps}});
  return {controller,commands,engine};
}

function near(actual,expected,tolerance = 1e-12) {
  assert.ok(Math.abs(actual-expected) <= tolerance,
    'expected ' + expected + ' ± ' + tolerance + ', got ' + actual);
}
const shoulder = frame => frame.state.joints.find(j => j.id === 'shoulder');
const upper = frame => frame.state.parts.find(p => p.id === 'upper');

function coast(run,terminal,steps) {
  const time = terminal.ticks / physicsHz;
  near(terminal.state.time,time);
  assert.deepEqual(run.commands.slice(-2),jointIds.map(id => [terminal.state.time,id,0,0]));

  // Compare free motion with an independent replay explicitly zeroing both
  // torque limits. A stale servo would continue to accelerate the arm.
  const replay = start(steps);
  assert.deepEqual(replay.controller.step(terminal.ticks),terminal);
  for (const id of jointIds) replay.engine.setMotor(id,0,0);
  const count = run.commands.length;
  for (let i = 1; i <= 12; i++) {
    replay.engine.step(1);
    const frame = run.controller.step();
    near(frame.state.time,time+i/physicsHz);
    assert.equal(frame.status,terminal.status);
    assert.equal(frame.fault,terminal.fault);
    assert.deepEqual(frame.state,replay.engine.snapshot());
  }
  assert.equal(run.commands.length,count);
}

const run = start(mission);
const initial = run.controller.snapshot();
near(shoulder(initial).angle,0);
near(upper(initial).position[2],.95);
assert.ok(initial.state.bodies.some(b => b.partIds.includes('upper')));
let previous = initial, crossing;
for (let tick = 1; tick <= reached.timeoutCycles * period; tick++) {
  const frame = run.controller.step();
  assert.equal(frame.ticks,tick);
  near(frame.state.time,tick/physicsHz);
  assert.equal(frame.status,'running',frame.fault ?? 'mission ended early');
  if (tick % period) {
    assert.deepEqual(frame.readings,previous.readings);
  } else {
    const [measured,noisy] = frame.readings;
    near(measured.angle,shoulder(frame).angle);
    near(measured.speed,shoulder(frame).speed);
    assert.notEqual(noisy.angle,measured.angle);
    near(noisy.angle,measured.angle,Math.sqrt(3)*.001);
    if (measured.angle <= reached.threshold) {
      assert.ok(previous.readings[0].angle > reached.threshold);
      assert.equal(frame.pc,3);
      assert.deepEqual(run.commands.at(-1),[frame.state.time,'elbow',1,5]);
      crossing = frame;
      break;
    }
  }
  assert.equal(frame.pc,1);
  assert.equal(run.commands.length,2); // only constructor disarm
  previous = frame;
}
assert.ok(crossing);
assert.ok(crossing.ticks >= 20 && crossing.ticks <= 180);
assert.ok(shoulder(crossing).speed < 0);
assert.ok(upper(crossing).position[2] > .98);
assert.notDeepEqual(upper(crossing).orientation,upper(initial).orientation);
const duration = period * hold.cycles;
assert.equal(run.controller.step(duration-1).status,'running');
const done = run.controller.step();
assert.equal(done.ticks,crossing.ticks+duration);
assert.equal(done.status,'completed');
assert.equal(done.fault,null);
coast(run,done,mission);

const batched = start(mission);
const chunks = [7,0,3,13,1,2,9];
for (let i = 0, tick = 0; tick < done.ticks; i++) {
  const n = Math.min(chunks[i%chunks.length],done.ticks-tick);
  batched.controller.step(n);
  tick += n;
}
assert.deepEqual(batched.controller.snapshot(),done);
assert.deepEqual(batched.commands,run.commands);

for (const condition of [
  {...reached,threshold:-10,timeoutCycles:5},
  {...reached,sensor:'sky',field:'distance',threshold:1,timeoutCycles:5}
]) {
  const steps = [lift,condition,bend,end];
  const trial = start(steps);
  const deadline = period * condition.timeoutCycles;
  assert.equal(trial.controller.step(deadline-1).status,'running');
  const failed = trial.controller.step();
  assert.equal(failed.readings[2].distance,null);
  assert.equal(failed.ticks,deadline);
  assert.equal(failed.status,'fault');
  assert.match(failed.fault,/timeout/i);
  assert.equal(failed.pc,1);
  assert.equal(trial.commands.length,4);
  coast(trial,failed,steps);
}
console.log('Controller integration PASS at 240/60 Hz, crossing tick',crossing.ticks,
  'angle (rad)',shoulder(crossing).angle,'completion tick',done.ticks);

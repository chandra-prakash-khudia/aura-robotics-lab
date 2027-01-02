import assert from 'node:assert/strict';
import {validateProgram, createController} from './dist/robot-controller.mjs';

const end = {op:'end'};
const wait = cycles => ({op:'wait', cycles});
const velocity = {op:'velocity', joint:'a', target:-240*Math.PI, maxTorque:1e12};
const position = {op:'position', joint:'b', target:Math.PI, maxTorque:5, maxSpeed:240*Math.PI};
const off = {op:'off', joint:'a'};
const until = {op:'until', sensor:'r', field:'distance', comparison:'<', threshold:2, timeoutCycles:2};
const program = (...steps) => ({schema:'aura-controller-v1', steps});
const validate = p => validateProgram(p, ['a','b'], ['r','e']);
const valid = program(position, velocity, off, wait(36000), until, end);
const copy = validate(valid);
assert.deepEqual(copy, valid);
for (const [i,s] of valid.steps.entries()) {
  assert.notEqual(copy.steps[i], s);
  const extra = structuredClone(valid);
  extra.steps[i].script = 'x';
  assert.throws(() => validate(extra));
  for (const key of Object.keys(s)) {
    const missing = structuredClone(valid);
    delete missing.steps[i][key];
    assert.throws(() => validate(missing));
  }
}
validate(program(...Array(127).fill(wait(1)), end));
validate(program({...position,target:-Math.PI,maxSpeed:0,maxTorque:0}, {...velocity,target:240*Math.PI},
  {...until,timeoutCycles:36000},end));
for (const p of [null, {}, {...valid,schema:'v2'}, {...valid,extra:1}, program(), program(off),
  program(end,end), program(end,off), program(null,end), program({op:'loop'},end),
  program(...Array(128).fill(off),end), {...valid,steps:Array(2)}, {...valid,[Symbol()]:1}])
  assert.throws(() => validate(p));
for (const [s, key, values] of [
  [off,'joint',['missing',1]], [position,'target',[Math.PI+.001,-3.2]],
  [velocity,'target',[755,-755]], [position,'maxSpeed',[-1,755]],
  [velocity,'maxTorque',[-1,1e12+1]], [position,'maxTorque',[-1,1e12+1]],
  [wait(1),'cycles',[0,1.5,36001]], [until,'timeoutCycles',[0,.5,36001]],
  [until,'sensor',['missing']], [until,'field',['hit','imu']], [until,'comparison',['==','constructor']],
  [until,'threshold',[]]
]) {
  for (const value of [...values, null, undefined, '1', NaN, Infinity, -Infinity, true, {}])
    assert.throws(() => validate(program({...s,[key]:value},end)));
}
let accessed = false;
assert.throws(() => validate(program({...off,get joint(){ accessed=true; return 'a'; }},end)));
assert.equal(accessed,false);

// Deliberately share mutable state and frame objects to detect aliasing.
function fixture(frame = tick => [{id:'r',type:'range',distance:tick,hit:true,hitKind:'body'}]) {
  const state = {time:0, drives:{a:[1], b:[1]}};
  const events = [], samples = [];
  let tick = 0, resets = 0, lastFrame;
  function command(kind, id, args, size) {
    assert.ok(['a','b'].includes(id));
    assert.equal(args.length,size);
    assert.ok(args.every(Number.isFinite));
    events.push([tick,kind,id,...args]);
    state.drives[id] = args;
  }
  const world = {
    snapshot(...args) { assert.equal(args.length,0); return state; },
    step(...args) { assert.deepEqual(args,[1]); state.time = ++tick / 240; },
    setMotor(id,...args) { command('motor',id,args,2); },
    setServo(id,...args) { command('servo',id,args,3); }
  };
  const rig = {
    reset(...args) { assert.equal(args.length,0); resets++; },
    sample(...args) {
      assert.equal(resets,1);
      assert.deepEqual(args,[state]);
      assert.equal(state.time,tick/240);
      if (!tick) assert.deepEqual(state.drives,{a:[0,0],b:[0,0]});
      samples.push(tick);
      lastFrame = frame(tick);
      return {time:state.time, readings:lastFrame};
    }
  };
  return {events,samples,world,rig,frame:()=>lastFrame,resets:()=>resets,
    start:(p,options={}) => createController({world,rig,program:p,jointIds:['a','b'],sensorIds:['r','e'],...options})};
}

const invalid = fixture();
for (const value of [0,-1,1.5,Infinity,NaN,2**53,'4',null])
  assert.throws(() => invalid.start(valid,{periodTicks:value}));
for (const options of [{jointIds:['a','a','b']},{sensorIds:[1,'r']},{jointIds:'ab'},
  {sensorIds:null},{world:{...invalid.world,setServo:null}},{rig:{...invalid.rig,reset:null}}])
  assert.throws(() => invalid.start(valid,options));
assert.throws(() => invalid.start(program(velocity,wait(0),end)));
assert.deepEqual(invalid.events,[]);
assert.equal(invalid.resets(),0);

const stop = t => [[t,'motor','a',0,0],[t,'motor','b',0,0]];
const drive = t => [t,'motor','a',velocity.target,velocity.maxTorque];
const sequence = program(velocity,position,wait(2),off,wait(1),end);
const f = fixture();
const source = structuredClone(sequence), jointIds = ['a','b'];
const c = f.start(source,{jointIds});
source.steps[0].target = 1;
jointIds.pop();
const initial = c.snapshot();
assert.deepEqual(initial,{state:{time:0,drives:{a:[0,0],b:[0,0]}},readings:f.frame(),
  pc:0,status:'ready',fault:null,ticks:0});
initial.state.drives.a[0] = 8;
initial.readings[0].distance = 88;
f.frame()[0].distance = 99;
for (const count of [-1,.5,NaN,Infinity,null,'1',1_000_001,2**53])
  assert.throws(() => c.step(count),RangeError);
assert.equal(c.step(0).status,'ready');
assert.equal(c.snapshot().readings[0].distance,0);
assert.deepEqual(c.snapshot().state.drives.a,[0,0]);
assert.deepEqual(f.events,stop(0));
const one = c.step();
assert.equal(one.status,'running');
assert.equal(one.pc,2);
assert.equal(one.state.time,1/240);
assert.equal(c.step(2).readings[0].distance,0);
assert.equal(c.step().readings[0].distance,4);
assert.equal(c.step(3).pc,2);
assert.equal(c.step().pc,4);
assert.equal(c.step(4).status,'completed');
const final = c.step(7);
assert.equal(one.state.time,1/240);
assert.equal(final.ticks,19);
assert.equal(final.state.time,19/240);
assert.equal(final.pc,5);
assert.equal(final.fault,null);
assert.deepEqual(final.state.drives,{a:[0,0],b:[0,0]});
assert.deepEqual(f.samples,[0,4,8,12,16]);
assert.deepEqual(f.events,[...stop(0),drive(0),[0,'servo','b',Math.PI,5,240*Math.PI],
  [8,'motor','a',0,0],...stop(12)]);
const batch = fixture();
assert.deepEqual(batch.start(sequence).step(19),final);
assert.deepEqual(batch.events,f.events);
assert.deepEqual(batch.samples,f.samples);

for (const [comparison,value] of [['<',1],['<=',2],['>',3],['>=',2]]) {
  const g = fixture(() => [{id:'e',type:'encoder',angle:value,speed:value}]);
  const condition = {...until,sensor:'e',comparison};
  const result = g.start(program({...condition,field:'speed'},{...condition,field:'angle'},velocity,end)).step();
  assert.equal(result.status,'completed');
  assert.deepEqual(g.events,[...stop(0),drive(0),...stop(0)]);
}
for (const distance of [null,undefined,NaN,Infinity,-Infinity,'1',false]) {
  const g = fixture(t => t === 6 ? [] : [{id:'r',type:'range',distance,hit:false,hitKind:null}]);
  const ctrl = g.start(program(velocity,until,position,end),{periodTicks:3});
  assert.equal(ctrl.step(5).status,'running');
  const failed = ctrl.step();
  assert.equal(failed.pc,1);
  assert.equal(failed.status,'fault');
  assert.match(failed.fault,/timeout/i);
  assert.deepEqual(failed.readings,[]);
  assert.deepEqual(failed.state.drives,{a:[0,0],b:[0,0]});
  assert.equal(ctrl.step(4).fault,failed.fault);
  assert.deepEqual(g.samples,[0,3,6,9]);
  assert.deepEqual(g.events,[...stop(0),drive(0),...stop(6)]);
}
// Enter after a wait, pass on the last allowed sample, then lose the
// reading entirely. The next condition must use its own deadline.
function deadline(counts) {
  const g = fixture(t => t > 6 ? [] : [{id:'r',type:'range',distance:t === 6 ? 1 : 2}]);
  const ctrl = g.start(program(wait(1),until,velocity,{...until,comparison:'>'},end),{periodTicks:2});
  for (const count of counts) ctrl.step(count);
  assert.deepEqual(g.events,[...stop(0),drive(6),...stop(10)]);
  assert.deepEqual(g.samples,[0,2,4,6,8,10,12]);
  assert.equal(ctrl.snapshot().status,'fault');
  assert.equal(ctrl.snapshot().pc,3);
  return ctrl.snapshot();
}
assert.deepEqual(deadline([13]),deadline([0,1,4,1,0,3,4]));

for (const method of ['reset','sample']) {
  const g = fixture();
  g.rig[method] = () => { throw new Error('startup'); };
  assert.throws(() => g.start(sequence),new RegExp(method + '.*startup'));
  assert.deepEqual(g.events,[...stop(0),...stop(0)]);
}
{
  const g = fixture();
  const motor = g.world.setMotor;
  g.world.setMotor = (id,...args) => {
    if (id === 'a') throw new Error('stuck');
    motor(id,...args);
  };
  assert.throws(() => g.start(sequence),/disarm failed for a.*stuck/i);
  assert.deepEqual(g.events,[stop(0)[1]]);
  assert.equal(g.resets(),0);
}

for (const [method,tick,pattern] of [
  ['step',2,/world.step/], ['snapshot',2,/world.snapshot/], ['sample',4,/rig.sample/],
  ['setServo',4,/position/], ['setMotor',4,/velocity/], ['end',4,/disarm/i],
  ['timeout',4,/timeout/i]
]) {
  const g = fixture(() => []);
  const action = method === 'setMotor' ? velocity : position;
  const ctrl = g.start(method === 'timeout'
    ? program(velocity,{...until,timeoutCycles:1},end)
    : program(velocity,wait(1),...(method === 'end' ? [] : [action,wait(2)]),end));
  ctrl.step(2);
  const live = g.world.snapshot();
  const attempts = [];
  let calls = 0, steps = 0;
  for (const obj of [g.world,g.rig]) {
    for (const [name,fn] of Object.entries(obj)) {
      obj[name] = (...args) => {
        calls++;
        if (name === 'step') steps++;
        if (name === 'setMotor' && args[2] === 0) {
          attempts.push(args[0]);
          if (args[0] === 'a') throw new Error('jammed');
        } else if (method === name) {
          live.time = NaN;
          throw new Error('broken');
        }
        return fn(...args);
      };
    }
  }
  const failed = ctrl.step(100);
  assert.equal(failed.status,'fault');
  assert.match(failed.fault,pattern);
  if (!['end','timeout'].includes(method)) assert.match(failed.fault,/broken/);
  assert.match(failed.fault,/disarm failed for a.*jammed/i);
  assert.deepEqual(attempts,['a','b']);
  assert.equal(steps,tick === 2 ? 1 : 2);
  assert.equal(failed.ticks,tick);
  assert.equal(failed.state.time,tick/240);
  const before = calls;
  const saved = structuredClone(failed);
  failed.state.time = 99;
  assert.deepEqual(ctrl.step(50),saved);
  assert.deepEqual(ctrl.snapshot(),saved);
  assert.equal(calls,before);
}
{
  const g = fixture();
  const ctrl = g.start(sequence);
  g.rig.sample = () => { throw new Error('offline'); };
  const failed = ctrl.step(50);
  assert.equal(failed.status,'fault');
  assert.match(failed.fault,/offline/);
  assert.deepEqual(g.events.slice(-2),stop(4));
  assert.deepEqual(ctrl.step(20),failed);
  assert.equal(g.world.snapshot().time,4/240);
}
console.log('Robot controller: validation, scheduling, isolation, sensor deadlines and runtime disarm PASS');

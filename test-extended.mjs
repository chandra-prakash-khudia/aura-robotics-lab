// AURA regression extensions derived from the delegated Business-account validation review.
import assert from 'node:assert/strict';
import {Simulation, WORLD_PRESETS, geometry, ROBOT_RADIUS, PLAN_CLEARANCE, WHEELBASE} from './dist/engine.mjs';

const rect = (x,y,w,h) => ({x,y,w,h});
function custom(start, goal, obstacles=[]) {
  const s = new Simulation('open');
  s.world = { id:'custom',name:'Regression fixture',width:22,height:14,start,goal,obstacles };
  s.goal = {...goal}; s.reset();
  s.setConfig({sensorNoise:0,sensorRange:9,maxSpeed:1,maxOmega:2});
  return s;
}
function tick(s, seconds, control, dt=.04) {
  for(let i=0;i<Math.round(seconds/dt);i++) s.step(dt,control);
}
function near(v, e, eps=1e-5){ assert.ok(Math.abs(v-e)<=eps, `expected ${e}, got ${v}`); }

// T01: distinguish an impassable 0.8 m gap from a 1.6 m corridor.
for(const gap of [.8,1.6]) {
  const s=custom({x:2,y:7,theta:0},{x:20,y:7},[rect(10,0,2,7-gap/2),rect(10,7+gap/2,2,7-gap/2)]);
  assert.equal(s.plan(),gap===1.6);
  for(let i=1;i<s.path.length;i++) assert.ok(geometry.lineClear(s.world,s.path[i-1],s.path[i],PLAN_CLEARANCE));
}
console.log('T01 planner obstacle clearance PASS');

// T02: contact blocks penetration even when a coarse public timestep is supplied.
{
  const s=custom({x:4,y:7,theta:0},{x:3,y:7},[rect(5,0,.2,14)]);
  for(let i=0;i<6;i++){s.step(.5,{mode:'manual',throttle:1,steer:0});assert.ok(s.state.x<=5-ROBOT_RADIUS+.001);}
  assert.ok(s.state.collisions>0);
}
console.log('T02 collision and coarse-step protection PASS');

// T03: screen-coordinate wheel polarity and zero translation during in-place spin.
for(const direction of [-1,1]) {
  const s=custom({x:11,y:7,theta:0},{x:15,y:7});
  tick(s,1,{mode:'manual',throttle:0,steer:direction/2});
  near(s.state.theta,direction); near(s.state.x,11); near(s.state.y,7);
  near(s.state.left, direction*WHEELBASE/2); near(s.state.right,-direction*WHEELBASE/2);
}
console.log('T03 wheel polarity PASS');

// T04: compare engine motion with an analytic straight line and circular arc.
{
  let s=custom({x:5,y:5,theta:0},{x:15,y:7});
  tick(s,2,{mode:'manual',throttle:1,steer:0}); near(s.state.x,7);near(s.state.y,5);near(s.state.theta,0);
  s=custom({x:5,y:5,theta:0},{x:15,y:7});
  tick(s,1,{mode:'manual',throttle:.46,steer:.5});
  near(s.state.x,5+.46*Math.sin(1)); near(s.state.y,5+.46*(1-Math.cos(1))); near(s.state.theta,1);
}
console.log('T04 analytic differential-drive arc PASS');

// T05/T06: known geometry with zero noise, exact ray count, and observed occupancy.
{
  const s=custom({x:10,y:7,theta:0},{x:11,y:7},[rect(13,0,.2,14)]);
  assert.equal(s.lidar.length,72);
  const nearestAngle=(angle)=>s.lidar.reduce((a,b)=>Math.abs(b.angle-angle)<Math.abs(a.angle-angle)?b:a);
  near(nearestAngle(0).dist,3); near(nearestAngle(Math.PI/6).dist,3/Math.cos(Math.PI/6));
  near(nearestAngle(-Math.PI/6).dist,3/Math.cos(Math.PI/6));
  assert.equal(s.grid.cols,55);assert.equal(s.grid.rows,35);
  const cell=(x,y)=>s.grid.values[Math.floor(y/s.grid.cell)*s.grid.cols+Math.floor(x/s.grid.cell)];
  assert.equal(cell(11,7),0);assert.equal(cell(13.1,7),1);
  assert.equal(cell(18,7),-1);
}
console.log('T05 exact LiDAR and T06 occupancy PASS');

// T07: a newly inserted obstacle invalidates a straight route; replanning detours.
{
  const s=custom({x:2,y:7,theta:0},{x:20,y:7});
  assert.equal(s.path.length,2);
  s.world.obstacles.push(rect(9,5,2,4)); assert.ok(s.plan());assert.ok(s.path.length>2);
  for(let i=1;i<s.path.length;i++) assert.ok(geometry.lineClear(s.world,s.path[i-1],s.path[i],PLAN_CLEARANCE));
  for(let i=0;i<7500&&!s.state.reached;i++)s.step(.04,{mode:'auto'});
  assert.ok(s.state.reached);assert.equal(s.state.collisions,0);
}
console.log('T07 dynamic replanning PASS');

// T08: a deliberately stalled controller cannot be reported as mission completed.
for(const p of WORLD_PRESETS){
  const s=new Simulation(p.id);
  tick(s,30,{mode:'manual',throttle:0,steer:0},.1);
  assert.equal(s.state.reached,false);near(s.state.t,30,1e-5);near(s.state.distance,0);
}
console.log('T08 stalled mission noncompletion PASS');
console.log('PASS: all 8 extended regression cases (engine-level, not browser benchmark UI)');

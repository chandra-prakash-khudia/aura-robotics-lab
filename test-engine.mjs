import assert from 'node:assert/strict';
import {Simulation,WORLD_PRESETS,geometry,ROBOT_RADIUS,PLAN_CLEARANCE,WHEELBASE} from './dist/engine.mjs';

for(const p of WORLD_PRESETS){
  const sim=new Simulation(p.id);
  assert.ok(sim.path.length>=2,p.id+' planner failed');
  for(let i=1;i<sim.path.length;i++)assert.ok(geometry.lineClear(sim.world,sim.path[i-1],sim.path[i],PLAN_CLEARANCE),p.id+' obstructed path');
  assert.equal(sim.lidar.length,72);assert.ok(sim.grid.values.some(x=>x===0));assert.ok(sim.grid.values.some(x=>x===1));
  for(let i=0;i<12000&&!sim.state.reached;i++){
    sim.step(1/30,{mode:'auto'});
    assert.ok(geometry.pointClear(sim.world,sim.state.x,sim.state.y,ROBOT_RADIUS),p.id+' collision penetration');
  }
  assert.ok(sim.state.reached,p.id+' failed to reach goal');
  assert.equal(sim.state.collisions,0,p.id+' unexpected contact');
  assert.ok(Math.hypot(sim.state.odomX-sim.state.x,sim.state.odomY-sim.state.y)<.1,p.id+' odometry drift');
  console.log(p.id, 'goal reached at',sim.state.t.toFixed(1),'s, distance',sim.state.distance.toFixed(1),'m, collision-free');
}
{
  const sim=new Simulation('open');
  const initial={x:sim.state.x,y:sim.state.y};
  sim.step(.25,{mode:'manual',throttle:1,steer:0});
  assert.ok(sim.state.x>initial.x&&Math.abs(sim.state.y-initial.y)<1e-6);
  assert.equal(sim.state.left,sim.state.right);
  sim.step(.25,{mode:'manual',throttle:0,steer:1});
  assert.ok(sim.state.theta>0);assert.ok(Math.abs((sim.state.left-sim.state.right)-sim.state.omega*WHEELBASE)<1e-8);
  const start={...sim.goal};assert.equal(sim.setGoal(4.8,7),false);assert.deepEqual(sim.goal,start);
  assert.ok(sim.toggleObstacle(3,3));assert.ok(sim.world.obstacles.some(o=>3>=o.x&&3<=o.x+o.w&&3>=o.y&&3<=o.y+o.h));
  assert.ok(sim.toggleObstacle(3,3));assert.ok(!sim.world.obstacles.some(o=>3>=o.x&&3<=o.x+o.w&&3>=o.y&&3<=o.y+o.h));
  sim.setConfig({sensorRange:2,sensorNoise:0});assert.ok(sim.lidar.every(r=>r.dist<=2));
  sim.reset();
  for(let i=0;i<180;i++)sim.step(.05,{mode:'manual',throttle:1,steer:0});
  assert.ok(sim.state.collisions>0);
  assert.ok(geometry.pointClear(sim.world,sim.state.x,sim.state.y,ROBOT_RADIUS));
  sim.reset();assert.equal(sim.state.collisions,0);
}
console.log('PASS: all deterministic engine tests');

import assert from 'node:assert/strict'
import {createMechanicalWorld, DT} from './dist/mechanism3d.mjs'
import {createElectricalState, solveElectricalSlice} from './dist/electrical-drive.mjs'
import {createPoweredWorld} from './dist/powered-world.mjs'

function near(x,y,tol=1e-10) {
  assert.ok(Math.abs(x-y)<=tol, x+' vs '+y)
}

// Coaxial overlapping boxes, collisions disabled, above floor. Only inertial
// loading. Principal-axis rotation keeps passive projection work negligible
// here. The hook's kinetic delta covers the kick alone in general.
const I = 1.5*(0.2**2+0.2**2)/12
function rig({pair=false, mass=1.5, resistance=0.08, cutoff=3, limit=20}={}) {
  const ids = pair ? ['a','b'] : ['a']
  const position = [0,0,2]
  const world = createMechanicalWorld({
    gravity:[0,0,0], friction:0, restitution:0, links:[], collisions:false,
    parts:['ground',...ids].map(id => ({id,position,rotation:[0,0,0],
      dimensions:[0.2,0.2,0.1],mass:id==='ground'?0:mass})),
    joints:ids.map((id,i) => ({id,a:i?'a':'ground',b:id,anchor:position,
      axis:[0,0,1],speed:0,maxTorque:0}))
  })
  const config = {
    battery:{cells:3,capacityAh:1,internalResistance:resistance,initialSOC:1,cutoffPerCell:cutoff},
    drives:ids.map(id => ({id,resistance:2,torqueConstant:0.1,ratio:5,
      efficiency:0.8,currentLimit:limit,positionGain:4,speedGain:0.1}))
  }
  const kicks = [], probes = []
  // Observe both real hooks without changing their inputs or responses.
  for (const [name,log] of [['probeJointImpulses',probes],['applyJointImpulses',kicks]]) {
    const hook = world[name]
    world[name] = rows => {
      const before = world.snapshot()
      const result = hook(rows)
      log.push(result)
      if (log===kicks) near(world.snapshot().energy.kinetic-before.energy.kinetic,result.totalWorkJ)
      else assert.deepEqual(world.snapshot(),before)
      return result
    }
  }
  return {world,config,kicks,probes,w:createPoweredWorld({world,config})}
}

function audit(p,work) {
  const s = p.state
  assert.equal(p.trip,null)
  assert.ok(p.busV < p.meanOCV && p.batteryA > 0)
  near(p.meanOCV-p.busV,0.08*p.batteryA)
  near(s.chemicalJ,s.internalJ+s.terminalJ)
  near(s.terminalJ,s.copperJ+s.regulatorJ+s.gearJ+s.outputJ)
  near(p.actualWorkJ,work)
  near(p.workResidualJ,work-s.outputJ)
  near(p.workResidualJ,0,1e-9)
}
for (const pair of [false,true]) {
  for (const sign of pair?[1]:[-1,1]) {
    function start() {
      const r = rig({pair})
      r.w.setMotor('a',sign*80,5)
      if (pair) r.w.setMotor('b',-80,0.4)
      return r
    }
    const {w,kicks} = start()
    let work = 0
    for (let n=1;n<=12;n++) {
      const {power:p,joints,energy} = w.step()
      assert.equal(kicks.length,n)
      const kick = kicks.at(-1)
      assert.equal(kick.joints.length,pair?2:1)
      for (const [i,j] of kick.joints.entries()) {
        const d = p.drives[i], direction = i?-1:sign
        assert.equal(j.id,d.id)
        assert.ok(direction*j.impulseNms>0 && direction*joints[i].angle>0)
        assert.ok(d.currentA>0 && j.workJ>0)
        near(j.impulseNms,d.torqueNm*DT)
        near(d.torqueNm,direction*0.4*d.currentA)
        near(j.workJ,j.impulseNms*(j.speedBefore+j.speedAfter)/2)
        near(j.workJ,d.outputJ)
        work += j.workJ
      }
      audit(p,work)
      near(energy.kinetic,work,1e-8)
      if (n===1) {
        // Full duty, first tick. Include midpoint back EMF, supply
        // depletion, and the second rotor's reaction (+0.4 Nm).
        const rs = 0.08+1.8*DT/3600
        const k = 0.5*DT/(2*I)
        const amps = (12.6-(pair?rs+0.4*k:0))/(2+rs+0.4*k)
        near(p.drives[0].currentA,amps)
        const omega = (sign*0.4*amps+(pair?0.4:0))*DT/I
        near(joints[0].speed,omega,1e-7)
        near(joints[0].angle,omega*DT,1e-7)
        if (pair) near(joints[1].speed,-0.4*DT/I-omega,1e-7)
      }
    }
    const batched = start().w
    for (const count of [3,4,5]) batched.step(count)
    const result = w.snapshot()
    assert.deepEqual(batched.snapshot(),result)
    const {power:p,joints,energy} = result
    console.log({sign,pair,ticks:12,busV:p.busV,amps:p.drives.map(d=>d.currentA),
      Nm:p.drives.map(d=>d.torqueNm),angles:joints.map(j=>j.angle),
      workJ:work,kineticJ:energy.kinetic,residualJ:p.workResidualJ})
  }
}

{
  const {w,kicks} = rig({limit:2})
  w.setMotor('a',30,5)
  near(w.step().power.drives[0].currentA,2)
  w.setMotor('a',30,0.2)
  const running = w.step()
  near(running.power.drives[0].torqueNm,0.2)
  near(running.power.batteryA,0.5)
  w.setServo('a',1,5,0)
  const off = w.step(4)
  assert.deepEqual(off.power.state,running.power.state)
  assert.equal(off.power.batteryA,0)
  near(off.joints[0].speed,running.joints[0].speed)
  for (const kick of kicks.slice(2)) near(kick.joints[0].impulseNms,0)
}
{
  const {w,world,config,kicks} = rig({resistance:1})
  w.setMotor('a',30,0.2)
  const running = w.step()
  w.setMotor('a',30,5)
  const stopped = w.step()
  assert.equal(stopped.power.trip,'brownout')
  assert.deepEqual(stopped.power.state,{...running.power.state,trip:'brownout'})
  assert.equal(stopped.power.batteryA,0)
  w.setMotor('a',30,0.2)
  assert.deepEqual(w.step(6).power,stopped.power)
  assert.equal(kicks.length,1)
  const fresh = createPoweredWorld({world,config})
  assert.deepEqual(fresh.snapshot().power.state,createElectricalState(config))
  fresh.setMotor('a',30,0.2)
  assert.ok(fresh.step().power.batteryA>0)
}
{
  // Preload both joints to +2 rad/s. Drive b slows the shared link,
  // lowering a's EMF enough to cross cutoff only on the midpoint trial.
  const {w,world,config,kicks,probes} = rig({pair:true,resistance:1,cutoff:9.999/3})
  world.applyJointImpulses([{id:'a',impulseNms:6*I},{id:'b',impulseNms:4*I}])
  w.setMotor('a',4,5)
  w.setMotor('b',30,1)
  const before = w.snapshot()
  const predictor = solveElectricalSlice(config,before.power.state,
    before.joints.map(({id,speed},i)=>({id,speed,direction:1,duty:i?1:0.2,maxTorque:i?1:5})),DT)
  assert.equal(predictor.trip,null)
  const {power:p} = w.step()
  assert.equal(probes.length,1)
  assert.equal(p.trip,'brownout')
  assert.ok(p.attempted.busV<9.999 && predictor.busV>=9.999)
  assert.equal(kicks.length,1) // preload only
  assert.deepEqual(p.state,{...before.power.state,trip:'brownout'})
  assert.equal(p.actualWorkJ,0)
  console.log({predictorV:predictor.busV,trialV:p.attempted.busV})
}
{
  // Very low inertia makes the half-relaxed iteration unstable.
  const {w,kicks,probes} = rig({mass:0.00015})
  w.setMotor('a',30,5)
  const before = w.snapshot()
  assert.throws(()=>w.step(),/did not converge/)
  assert.ok(probes.length>1)
  assert.equal(kicks.length,0)
  assert.deepEqual(w.snapshot(),before)
}

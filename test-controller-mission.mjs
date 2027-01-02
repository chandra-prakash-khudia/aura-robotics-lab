import assert from 'node:assert/strict'
import {createMissionStore,limit,parse} from './dist/controller-mission.mjs'

// Pass a directory containing the two published modules for isolated checkout QA.
const base = process.argv[2] || './dist'
const project = await import(base + '/articulation-project.mjs')
const sensors = await import(base + '/robot-sensors.mjs')

export function dependencies() {
  return {...project,...sensors,
    createMechanicalWorld(spec) {
      const state = {time:0,
        parts:spec.parts.map(p => ({...p,orientation:[0,0,0,1]})),
        bodies:spec.parts.map(p => ({id:p.id,position:p.position,partIds:[p.id],
          velocity:[0,0,0],angularVelocity:[0,0,0]})),
        joints:spec.joints.map(j => ({id:j.id,angle:0,speed:0}))}
      return {setServo(){},setMotor(){},snapshot:() => structuredClone(state)}
    },
    validateProgram(value,joints,ids) {
      assert.equal(value.schema,'aura-controller-v1')
      assert.equal(value.steps.at(-1).op,'end')
      for (const step of value.steps) {
        if ('joint' in step) assert.ok(joints.includes(step.joint))
        if ('sensor' in step) assert.ok(ids.includes(step.sensor))
      }
      return structuredClone(value)
    },
    createController({world,rig}) {
      let ticks = 0
      function snapshot() {
        const state = world.snapshot()
        state.time = ticks/240
        return {state,ticks,readings:rig.sample(state).readings,pc:0,
          status:ticks >= 30 ? 'completed' : ticks ? 'running' : 'ready',fault:null}
      }
      return {snapshot,step(n){ ticks += n; return snapshot() }}
    }
  }
}

const store = createMissionStore(dependencies())
const demo = store.demo()
const {design,sensors:config} = demo.mission
assert.equal(demo.frame.readings.length,2)
assert.deepEqual(Object.keys(demo.mission),['schema','design','sensors','program'])
assert.equal(store.open(demo.json).json,demo.json)
const transfer = {schema:'aura-controller-transfer-v1',design,sensors:config}
for (const m of [store.open(JSON.stringify(design)),store.open(JSON.stringify(transfer),true)])
  assert.deepEqual(m.mission.program.steps,[{op:'end'}])
assert.throws(() => store.open(JSON.stringify({...transfer,extra:true}),true))
assert.throws(() => store.open(JSON.stringify(transfer)))
assert.throws(() => parse('é'.repeat(limit)))
assert.throws(() => store.open('{'))
for (const change of [
  v => v.extra = true, v => v.schema = '', v => v.design.spec.parts[0].mass = -1,
  v => v.sensors[0].joint = 'absent', v => v.sensors[0].extra = true,
  v => v.sensors.push(v.sensors[0]), v => v.program.steps.pop(),
  v => v.program.steps[0].joint = 'missing', v => v.sensors = []
]) {
  const value = JSON.parse(demo.json)
  change(value)
  assert.throws(() => store.open(JSON.stringify(value)))
}
console.log('Mission checks passed with injected world and controller')

import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {validateElectricalConfig} from './dist/electrical-drive.mjs'
import {createMissionStore,parse,limit} from './dist/controller-mission.mjs'

export function fixtures(trip = 'brownout') {
  return {
    demoProject:() => ({schema:'aura-articulation-v1',spec:{
      gravity:[0,-9.81,0],joints:[{id:'shoulder'},{id:'elbow'}]}}),
    validateProject(design) {
      assert.equal(design.schema,'aura-articulation-v1')
      return structuredClone(design)
    },
    createMechanicalWorld(spec) {
      const joints = spec.joints.map(({id}) => ({id,angle:0}))
      return {snapshot:() => ({time:0,parts:[],joints:structuredClone(joints)})}
    },
    createSimulation(design, factory) {
      return {...factory(design.spec),legacy:true}
    },
    createSensorRig({sensors}) {
      return {reset(){},sample({joints}) {
        return {readings:sensors.map(({id,joint}) => ({id,angle:joints.find(j => j.id === joint).angle}))}
      }}
    },
    validateProgram(value) {
      assert.equal(value.steps.at(-1).op,'end')
      return structuredClone(value)
    },
    validateElectricalConfig,
    createPoweredWorld({world,config}) {
      assert.equal(world.legacy,true)
      assert.deepEqual(config.drives.map(d => d.id).sort(),world.snapshot().joints.map(j => j.id).sort())
      let tick = 0
      return {
        step() { tick++; config.battery.initialSOC = 0 },
        snapshot() {
          const tripped = tick >= 2
          const delivered = Math.min(tick,1)
          const current = tick === 1 ? 1.25 : 0
          return {...world.snapshot(),time:tick/240,power:{
            busV:tick === 1 ? 11 : 12,batteryA:current,trip:tripped ? trip : null,
            attempted:tripped && trip !== 'empty' ? {batteryA:99,busV:6,chargeC:.4125} : null,
            drives:config.drives.map(({id}) => ({id,torqueNm:current/2,currentA:current})),
            state:{soc:.75,chargeC:delivered*.08,internalJ:delivered*.1,chemicalJ:delivered,terminalJ:delivered*.9,copperJ:delivered*.1,
              regulatorJ:delivered*.2,gearJ:delivered*.1,outputJ:delivered*.5},
            actualWorkJ:delivered*.48,workResidualJ:-delivered*.02
          }}
        }
      }
    },
    createController({world,rig}) {
      function snapshot() {
        const state = world.snapshot()
        return {state,readings:rig.sample(state).readings,pc:0,status:'ready'}
      }
      return {snapshot,step(){world.step?.(); return snapshot()}}
    }
  }
}

function checks(deps) {
  const store = createMissionStore(deps)
  const ideal = createMissionStore({...deps,createPoweredWorld:undefined,validateElectricalConfig:undefined})
  const demo = ideal.demo()
  const {design,sensors} = demo.mission
  assert.equal(demo.frame.readings.length,2)
  assert.equal(demo.mission.schema,'aura-controlled-robot-v1')
  assert.deepEqual(Object.keys(demo.mission),['schema','design','sensors','program'])
  assert.equal(store.open(demo.json).json,demo.json)
  const transfer = JSON.stringify({schema:'aura-controller-transfer-v1',design,sensors})
  for (const m of [ideal.open(JSON.stringify(design)),ideal.open(transfer,true)])
    assert.deepEqual(m.mission.program.steps,[{op:'end'}])
  assert.throws(() => ideal.open(transfer))
  assert.throws(() => parse('é'.repeat(limit)))
  const active = store.poweredDemo()
  const saved = JSON.parse(active.json)
  assert.equal(saved.schema,'aura-powered-robot-v1')
  assert.deepEqual(Object.keys(saved),['schema','design','sensors','program','power'])
  assert.equal(store.open(active.json).json,active.json)
  assert.throws(() => ideal.open(active.json),/Power/)
  assert.equal(active.frame.state.power.batteryA,0)
  assert.ok(active.controller.step(1).state.power)
  for (const change of [
    m => m.schema = 'aura-powered-robot-v2', m => m.schema = demo.mission.schema,
    m => m.runtime = {}, m => delete m.power, m => m.power.battery.capacityAh = -1,
    m => m.power.battery.initialSoc = 1, m => delete m.power.battery.cells,
    m => m.power.drives[0].kt = .025, m => delete m.power.drives[0].speedGain,
    m => m.power.drives.pop(), m => m.power.drives[0].id = 'missing',
    m => m.power.drives[1].id = m.power.drives[0].id,
    m => m.power.drives = Array(9).fill(m.power.drives[0]),
    m => m.design.schema = '', m => m.sensors[0].joint = 'absent', m => m.program.steps.pop()
  ]) {
    const candidate = structuredClone(saved)
    change(candidate)
    assert.throws(() => store.open(JSON.stringify(candidate)))
    assert.deepEqual(active.mission,saved)
  }
  return active
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  checks(fixtures())
  console.log('Injected mission checks passed')
  // --unit explicitly selects isolated checks. Default QA requires the public modules.
  if (!process.argv.includes('--unit')) {
    const deps = Object.assign({}, ...await Promise.all([
      import('./dist/articulation-project.mjs'), import('./dist/mechanism3d.mjs'),
      import('./dist/robot-sensors.mjs'), import('./dist/robot-controller.mjs'),
      import('./dist/electrical-drive.mjs'), import('./dist/powered-world.mjs')
    ]))
    const {json} = checks(deps)
    const controller = createMissionStore(deps).open(json).controller
    const replay = createMissionStore(deps).open(json).controller
    assert.deepEqual(replay.snapshot(),controller.snapshot())
    let moved = false
    for (let i=0; i<1200; i++) {
      const frame = controller.step(1)
      assert.deepEqual(replay.step(1),frame)
      assert.equal(frame.state.power.trip,null)
      if (frame.readings.find(r => r.id === 'elbow_enc').angle >= .4) moved = true
      if (frame.status === 'completed') break
      assert.notEqual(frame.status,'fault')
    }
    assert.ok(moved)
    assert.equal(controller.snapshot().status,'completed')
    console.log('Integrated powered arm checks passed')
  }
}

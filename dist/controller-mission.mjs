export const limit = 512 * 1024
export const schema = 'aura-controlled-robot-v1'
export const poweredSchema = 'aura-powered-robot-v1'
const transferSchema = 'aura-controller-transfer-v1'
const program = (...steps) => ({schema:'aura-controller-v1', steps:[...steps, {op:'end'}]})

export function parse(text) {
  if (typeof text !== 'string' || text.length > limit || new TextEncoder().encode(text).length > limit)
    throw new RangeError('Expected JSON up to 512 KiB')
  return JSON.parse(text)
}

function exact(value, name, keys) {
  if (value?.schema !== name || Object.keys(value).length !== keys.length ||
      !keys.every(k => Object.hasOwn(value,k)))
    throw new TypeError('Expected ' + name + ' with fields ' + keys.join(', '))
}

function checked(label, action) {
  try { return action() }
  catch (error) { throw new Error(label + ': ' + error.message, {cause:error}) }
}

function checkCount(drives) {
  if (!Array.isArray(drives) || drives.length < 1 || drives.length > 8)
    throw new RangeError('Battery mode requires 1–8 revolute joints and one drive per joint')
}

export function defaultPower(design) {
  checkCount(design.spec.joints)
  return {
    battery:{cells:3,capacityAh:2,internalResistance:.08,initialSOC:1,cutoffPerCell:3},
    drives:design.spec.joints.map(({id}) => ({
      id,resistance:2,torqueConstant:.025,ratio:10,efficiency:.85,
      currentLimit:3,positionGain:4,speedGain:.5
    }))
  }
}

export function createMissionStore({validateProject, demoProject, createSimulation,
  createMechanicalWorld, createSensorRig, validateProgram, createController,
  createPoweredWorld, validateElectricalConfig}) {
  function build(value) {
    const powered = value?.schema === poweredSchema
    const keys = ['schema','design','sensors','program']
    if (powered) keys.push('power')
    exact(value, powered ? poweredSchema : schema, keys)
    const design = checked('Design', () => validateProject(value.design))
    const jointIds = design.spec.joints.map(j => j.id)
    const power = powered && checked('Power', () => {
      checkCount(jointIds)
      checkCount(value.power?.drives)
      if (value.power.drives.length !== jointIds.length)
        throw new Error('Expected one drive per joint')
      if (typeof validateElectricalConfig !== 'function') throw new Error('Battery mode unavailable')
      const config = structuredClone(value.power)
      validateElectricalConfig(structuredClone(config))
      return config
    })
    const mechanical = checked('Physics', () => createSimulation(design, createMechanicalWorld))
    const world = powered ? checked('Power', () =>
      createPoweredWorld({world:mechanical,config:structuredClone(power)})) : mechanical
    const sensors = structuredClone(value.sensors)
    const rig = checked('Sensors', () => {
      const rig = createSensorRig({gravity:design.spec.gravity, sensors})
      rig.sample(world.snapshot())
      rig.reset()
      return rig
    })
    const sensorIds = sensors.map(s => s.id)
    const canonical = checked('Program', () => validateProgram(value.program, jointIds, sensorIds))
    const mission = {schema:value.schema, design, sensors, program:canonical}
    if (powered) mission.power = power
    const json = JSON.stringify(mission)
    parse(json)
    const controller = createController({world, rig, program:structuredClone(canonical), jointIds, sensorIds})
    return {mission, json, controller, frame:controller.snapshot()}
  }

  function open(text, transfer = false) {
    const value = parse(text)
    if (transfer) {
      exact(value, transferSchema, ['schema','design','sensors'])
      return build({schema, design:value.design, sensors:value.sensors, program:program()})
    }
    if (value?.schema === 'aura-articulation-v1')
      return build({schema, design:value, sensors:[], program:program()})
    return build(value)
  }

  const encoders = joints => joints.map(joint => ({
    type:'encoder', id:joint + '_enc', joint, angleNoiseStd:0, speedNoiseStd:0
  }))
  const until = (sensor,comparison,threshold) => ({
    op:'until', sensor, field:'angle', comparison, threshold, timeoutCycles:240
  })
  function demo() {
    const move = (joint,target,maxTorque) => ({op:'position', joint, target, maxTorque, maxSpeed:1})
    return build({schema, design:demoProject(), sensors:encoders(['shoulder','elbow']), program:program(
      move('elbow',0,5), move('shoulder',-.8,16), until('shoulder_enc','<=',-.45),
      move('elbow',1.2,5), until('elbow_enc','>=',.8), {op:'wait', cycles:60}
    )})
  }
  function poweredDemo() {
    const design = structuredClone(demoProject())
    // Isolate motor work from gravity in the floating arm demonstration.
    design.spec.gravity = [0,0,0]
    return build({schema:poweredSchema, design, power:defaultPower(design),
      sensors:encoders(['shoulder','elbow']), program:program(
        {op:'velocity',joint:'elbow',target:1,maxTorque:1},
        until('elbow_enc','>=',.4), {op:'off',joint:'elbow'}, {op:'wait',cycles:20}
      )})
  }
  return {build, open, demo, poweredDemo}
}

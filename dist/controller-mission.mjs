export const limit = 512 * 1024
const schema = 'aura-controlled-robot-v1'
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

export function createMissionStore({validateProject, demoProject, createSimulation,
  createMechanicalWorld, createSensorRig, validateProgram, createController}) {
  // Prepare the complete replacement before the caller swaps out a running mission.
  function build(value) {
    exact(value, schema, ['schema','design','sensors','program'])
    const design = checked('Design', () => validateProject(value.design))
    const world = checked('Physics', () => createSimulation(design, createMechanicalWorld))
    const sensors = structuredClone(value.sensors)
    const rig = checked('Sensors', () => {
      const rig = createSensorRig({gravity:design.spec.gravity, sensors})
      rig.sample(world.snapshot())
      rig.reset()
      return rig
    })
    const jointIds = design.spec.joints.map(j => j.id)
    const sensorIds = sensors.map(s => s.id)
    const canonical = checked('Program', () => validateProgram(value.program, jointIds, sensorIds))
    const mission = {schema, design, sensors, program:canonical}
    const json = JSON.stringify(mission)
    parse(json) // Also bound the normalized download, including expanded numbers.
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

  function demo() {
    const sensors = ['shoulder','elbow'].map(joint => ({
      type:'encoder', id:joint + '_enc', joint, angleNoiseStd:0, speedNoiseStd:0
    }))
    const move = (joint,target,maxTorque) => ({op:'position', joint, target, maxTorque, maxSpeed:1})
    const until = (sensor,comparison,threshold) => ({
      op:'until', sensor, field:'angle', comparison, threshold, timeoutCycles:240
    })
    return build({schema, design:demoProject(), sensors, program:program(
      move('elbow',0,5), move('shoulder',-.8,16), until('shoulder_enc','<=',-.45),
      move('elbow',1.2,5), until('elbow_enc','>=',.8), {op:'wait', cycles:60}
    )})
  }
  return {build, open, demo}
}

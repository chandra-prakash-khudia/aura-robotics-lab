import assert from 'node:assert/strict'
import {createMechanicalWorld} from './dist/mechanism3d.mjs'
import {assembly, endpoint, lift, DT} from './dist/arm-app.mjs'

const world = createMechanicalWorld(assembly())
const caps = {shoulder:16, elbow:5}
const ids = Object.keys(caps)
const start = endpoint(world.snapshot())
const distance = (a,b) => Math.hypot(...a.map((v,i)=>v-b[i]))
assert(distance(start,[.8,.08,.95]) < 1e-8)

function finite(value) {
  if (typeof value === 'number') assert(Number.isFinite(value))
  else if (value && typeof value === 'object') Object.values(value).forEach(finite)
}

let ticks = 0
function exercise(degrees, count) {
  const targets = new Map()
  const active = new Set()
  ids.forEach((id,i)=>{
    if (degrees) {
      const angle = degrees[i]*Math.PI/180
      targets.set(id,angle)
      world.setServo(id,angle,caps[id],2)
    } else world.setMotor(id,0,0)
  })
  let s
  for (let i=0; i<count; i++) {
    s = world.step(1)
    finite(s)
    assert(Math.abs(s.time - ++ticks*DT)<1e-8)
    assert.equal(s.parts.length,3)
    assert.equal(s.joints.length,2)
    assert(endpoint(s).every(Number.isFinite))
    for (const id of ids) {
      const j = s.joints.find(j=>j.id===id)
      assert.equal(j.mode,degrees ? 'position' : 'velocity')
      if (degrees) assert(Number.isFinite(j.targetAngle) && Math.abs(j.targetAngle-targets.get(id))<1e-10)
      else assert.equal(j.targetAngle,null)
      assert([j.angle,j.speed,j.motorTorque,j.anchorError].every(Number.isFinite))
      assert(j.anchorError>=0 && j.anchorError<.002, id+' drift at tick '+ticks)
      assert(Math.abs(j.motorTorque)<=(degrees ? caps[id] : 0)+1e-7,id+' torque at tick '+ticks)
      if (Math.abs(j.motorTorque)>.01) active.add(id)
      if (degrees && i===count-1)
        assert(Math.abs(j.angle-targets.get(id))<.08,id+' failed to settle at '+j.targetAngle)
    }
  }
  if (degrees) assert.equal(active.size,2)
  return endpoint(s)
}

const raised = exercise(lift,960)
assert(raised[2]>start[2]+.1)
assert(distance(raised,start)>.15)
const home = exercise([0,0],960)
assert(distance(home,start)<.07)
const falling = exercise(null,48)
assert(falling[2]<home[2]-.02)
console.log('Arm integration passed with mechanism3d')

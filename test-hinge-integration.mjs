// Requires the actual mechanics candidate. Never substitute the UI mock.
import assert from 'node:assert/strict'
import {assembly, DT} from './dist/hinge-app.mjs'

const engine = new URL('./dist/mechanism3d.mjs',import.meta.url)
const {createMechanicalWorld} = await import(engine.href).catch(error=>{
  if (error.code !== 'ERR_MODULE_NOT_FOUND' || error.url !== engine.href) throw error
  console.error('PENDING: dist/mechanism3d.mjs is absent. Re-run with the engine candidate.')
  process.exit(1)
})

assert.equal(DT,1/240)
const position = (s,id) => s.parts.find(p=>p.id===id).position
const distance = (a,b) => Math.hypot(...a.map((n,i)=>n-b[i]))
const spec = assembly()
const world = createMechanicalWorld(spec)
const initial = structuredClone(world.snapshot())
assert.equal(initial.time,0)
assert.equal(initial.joints[0].angle,0)
assert.equal(initial.bodyContacts.length,0)
const origin = position(initial,'pedestal')
const start = position(initial,'cube')
let impact = false, pushed = false, moved = false, ticks = 0
function step() {
  world.step(DT)
  const s = world.snapshot()
  assert.ok(Math.abs(s.time - ++ticks*DT)<1e-8,'fixed timestep')
  assert.deepEqual(position(s,'pedestal'),origin)
  const [j] = s.joints
  assert.equal(j.id,'pivot')
  assert.ok(j.anchorError>=0 && j.anchorError<.01,'anchor drift')
  assert.ok(Math.abs(j.motorTorque)<=4.00001,'torque bound')
  const [x,y,z] = position(s,'arm')
  assert.ok(Math.abs(Math.hypot(x,y)-.4)<.015 && Math.abs(z-.17)<.015,'arm orbit')
  assert.ok(Math.hypot(x-.4*Math.cos(j.angle),y-.4*Math.sin(j.angle))<.02,
    'joint angle must track physical arm')
  return s
}
world.setMotor('pivot',2,4)
let s
for (let i=0;i<240;i++) {
  s = step()
  const cube = position(s,'cube')
  moved ||= position(s,'arm')[1]>.12 && s.joints[0].speed>1
  if (s.bodyContacts.some(c=>c.normalImpulse>1e-5)) impact = true
  if (!impact) assert.ok(distance(cube,start)<.02,'cube moved before impact')
  if (impact && cube[1]>start[1]+.04) pushed = true
}
assert.ok(moved,'arm did not sweep forward')
assert.ok(impact,'no body impulse')
assert.ok(pushed,'impact did not transfer motion to cube')
const before = s.joints[0].angle
const arm = [...position(s,'arm')]
world.setMotor('pivot',-2,4)
for (let i=0;i<240;i++) s = step()
assert.ok(s.joints[0].speed < -1 && s.joints[0].angle < before-.5,'reverse drive')
assert.ok(distance(position(s,'arm'),arm)>.15,'physical arm did not reverse')
world.setMotor('pivot',-2,0)
assert.equal(Math.abs(step().joints[0].motorTorque),0)
const reset = createMechanicalWorld(assembly())
assert.deepEqual(reset.snapshot(),initial,'fresh world must restore initial state')
console.log('Hinge integration PASS (real engine)')

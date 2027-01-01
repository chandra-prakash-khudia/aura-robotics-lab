import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {mount, endpoint, DT} from './dist/arm-app.mjs'

// UI-only mocks. No dynamics are simulated here.
const html = readFileSync(new URL('./dist/arm.html',import.meta.url),'utf8')
const elements = new Map()
for (const [,id] of html.matchAll(/ id="([^"]+)"/g)) {
  assert(!elements.has(id))
  elements.set(id,{get valueAsNumber(){return Number(this.value)}})
}
const get = id => { assert(elements.has(id),id); return elements.get(id) }
const doc = {getElementById:get,addEventListener(name,fn){this[name]=fn}}
let callback, scene, specs, ticks, zoom
const clock = {performance:{now:()=>0},requestAnimationFrame(fn){callback=fn; return 1},
  cancelAnimationFrame(id){assert.equal(id,1); callback=null}}
const camera = {draw(parts){scene=parts},reset(){zoom=1},magnify(k){zoom*=k}}
const calls = []
function mockWorld(spec) {
  specs = spec
  ticks = 0
  const parts = spec.parts.map(p=>({...p,orientation:[0,0,0,1]}))
  const joints = spec.joints.map(j=>({...j,angle:.1,anchorError:.0002,motorTorque:-1.2}))
  function drive(id,targetAngle,torque,speed) {
    calls.push([id,targetAngle,torque,speed])
    joints.find(j=>j.id===id).targetAngle = targetAngle
  }
  return {
    setServo:drive,
    setMotor(id,speed,torque){drive(id,null,torque,speed)},
    snapshot:()=>({parts,joints,time:ticks*DT}),
    step(n){ticks+=n; return this.snapshot()}
  }
}
mount(doc,mockWorld,()=>camera,clock)
assert.deepEqual(calls,[['shoulder',0,16,2],['elbow',0,5,2]])
assert.deepEqual(specs.parts.map(p=>p.mass),[0,1,1])
assert.deepEqual(specs.joints.map(j=>j.axis),[[0,1,0],[0,1,0]])
assert.equal(get('x').textContent,'0.8000')
const q = Math.SQRT1_2
scene[2].orientation = [0,q,0,q]
assert.deepEqual(endpoint({parts:scene}).map(v=>v.toFixed(2)),['0.60','0.08','0.75'])
assert.equal(get('shoulder-angle').textContent,'5.73°')
assert.equal(get('elbow-torque').textContent,'-1.200 N·m')
assert.equal(get('elbow-error').textContent,'0.2000 mm')
const click = id => get(id).onclick()
click('lift')
assert.equal(get('shoulder-target').textContent,'-50.0°')
assert.equal(get('elbow-target').textContent,'70.0°')
click('return')
for (const id of ['shoulder','elbow']) {
  get(id+'-goal').value = 90
  get(id+'-goal').oninput()
  get(id+'-limit').value = 4
  get(id+'-limit').oninput()
  assert.deepEqual(calls.at(-1),[id,Math.PI/2,4,2])
  get(id+'-enabled').checked = false
  get(id+'-enabled').oninput()
  assert.deepEqual(calls.at(-1),[id,null,0,0])
  assert.equal(get(id+'-target').textContent,'Off')
}
click('step')
assert.equal(ticks,1)
click('run')
assert(get('step').disabled)
callback(50)
assert.equal(ticks,13)
callback(2000)
assert.equal(ticks,37)
click('run')
assert.equal(callback,null)
click('run')
doc.hidden=true
doc.visibilitychange()
assert.equal(callback,null)
click('near')
assert.equal(zoom,1.25)
click('far')
assert.equal(zoom,1)
click('reset')
assert.equal(ticks,0)
assert.equal(get('shoulder-enabled').checked,true)
assert.equal(get('elbow-target').textContent,'0.0°')
console.log('Arm UI passed with mock world, viewport, clock and DOM')

// Manual acceptance with the assembled distribution:
// • Check phone and desktop layout, arm clearance and cube placement.
// • Drag, use focused arrow keys, wheel and ±, then fit and resize.
// • Run through impact, pause, step once, reverse, disable and re-enable.
//   Compare measured speed with target and check reset restores the view.
// • Hide the running tab, return and verify it stays paused.
import assert from 'node:assert/strict'
import {readFileSync, existsSync} from 'node:fs'
import {assembly, mount} from './dist/hinge-app.mjs'

const page = new URL('./dist/hinge.html', import.meta.url)
const ids = 'scene time angle velocity effort error contacts peak energy state run step toggle drive mass reset reverse in out home'
const html = existsSync(page) ? readFileSync(page,'utf8') :
  ids.split(' ').map(id=>'<div id="'+id+'"></div>').join('') +
  '<input id="speed" min="-6" max="6"><input id="torque" min="0" max="12">'
const controls = {}
for (const [tag,id] of html.matchAll(/<[^>]* id="([^"]+)"[^>]*>/g)) {
  assert.ok(!controls[id], 'duplicate '+id)
  controls[id] = {
    get valueAsNumber() { return this.value === '' ? NaN : Number(this.value) },
    checkValidity() {
      return this.valueAsNumber >= Number(tag.match(/min="([^"]+)"/)[1]) &&
        this.valueAsNumber <= Number(tag.match(/max="([^"]+)"/)[1])
    }
  }
}
const doc = {
  getElementById:id=>controls[id],
  addEventListener(name, fn) { this[name] = fn }
}
let now = 0, next = 0
const pending = new Map()
const clock = {
  performance:{now:()=>now},
  requestAnimationFrame(fn) { pending.set(++next,fn); return next },
  cancelAnimationFrame(id) { pending.delete(id) }
}
function tick(ms) {
  now += ms
  assert.equal(pending.size,1)
  const [[id,fn]] = pending
  pending.delete(id)
  fn(now)
}

let steps, motor, builds = 0, resets = 0, zoom = 1, rendered
function mock(spec) {
  const {parts, ...config} = spec
  assert.deepEqual(config,{
    gravity:[0,0,-9.81], friction:.3, restitution:.05, collisions:true, links:[],
    joints:[{id:'pivot', a:'pedestal', b:'arm', anchor:[0,0,.13],
      axis:[0,0,1], speed:2, maxTorque:4}]
  })
  assert.deepEqual(parts.map(p=>[p.id,p.mass]),[['pedestal',0],['arm',1],['cube',.4]])
  builds++
  steps = 0
  return {
    setMotor(...args) { motor = args },
    step(dt) { assert.equal(dt,1/240); steps++ },
    snapshot() {
      return {parts,time:steps/240,energy:{total:3.5},contacts:[{}],
        bodyContacts:steps===2 ? [{normalImpulse:.75}] : [],
        joints:[{id:'pivot',angle:steps/10,speed:-.5,motorTorque:-1,anchorError:.0002}]}
    }
  }
}
mount(doc,mock,canvas=>{
  assert.equal(canvas,controls.scene)
  return {
    draw(parts) { rendered = parts },
    reset() { resets++; zoom = 1 },
    magnify(k) { zoom *= k }
  }
},clock)
const click = id => controls[id].onclick()
const read = id => controls[id].textContent
function input(id,value) {
  controls[id].value = value
  controls[id].oninput()
}
assert.deepEqual(rendered,assembly().parts)
assert.equal(read('state'),'Paused')
assert.equal(read('mass'),'1.40 kg')
assert.equal(read('energy'),'3.500 J')
assert.deepEqual(motor,['pivot',2,4])
click('step')
assert.equal(steps,1)
assert.equal(read('angle'),'0.100 rad')
assert.equal(read('velocity'),'-0.500 rad/s')
assert.equal(read('effort'),'-1.000 N·m')
assert.equal(read('error'),'0.2000 mm')
click('run')
assert.equal(controls.step.disabled,true)
tick(4)
assert.equal(steps,1)
tick(1)
assert.equal(read('contacts'),'1 / 1')
tick(95)
assert.equal(steps,25)
assert.equal(read('peak'),'0.750 N·s')
assert.equal(read('contacts'),'0 / 1')
tick(60000)
assert.equal(steps,49)
tick(5)
assert.equal(steps,50)
click('run')
assert.equal(pending.size,0)
now += 5000
click('run')
tick(100)
assert.equal(steps,74)
doc.hidden = true
doc.visibilitychange()
assert.equal(pending.size,0)
doc.hidden = false
doc.visibilitychange()
assert.equal(read('state'),'Paused')
assert.equal(controls.step.disabled,false)
input('speed',1.75)
input('torque',2.5)
click('reverse')
assert.deepEqual(motor,['pivot',-1.75,2.5])
click('toggle')
input('speed',-3)
assert.deepEqual(motor,['pivot',-3,0])
click('toggle')
assert.deepEqual(motor,['pivot',-3,2.5])
for (const bad of ['',-1,13,Infinity]) {
  input('torque',bad)
  assert.equal(motor[2],0)
}
input('torque',0)
assert.deepEqual(motor,['pivot',-3,0])
input('torque',5)
input('speed',7)
assert.equal(motor[2],0)
click('in')
assert.ok(zoom>1)
click('out')
assert.equal(zoom,1)
click('home')
assert.equal(resets,2)
click('run')
click('reset')
assert.equal(builds,2)
assert.equal(resets,3)
assert.equal(pending.size,0)
assert.equal(read('time'),'0.000 s')
assert.equal(read('peak'),'0.000 N·s')
assert.deepEqual(motor,['pivot',2,4])
console.log('Hinge UI PASS (mock engine, viewport, DOM and clock)')

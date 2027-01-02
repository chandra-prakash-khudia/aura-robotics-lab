import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {dependencies} from './test-controller-mission.mjs'
import {mount,formatReading} from './dist/controller-app.mjs'

const html = readFileSync(new URL('./dist/controller.html',import.meta.url),'utf8')
assert.match(html,/<canvas[^>]*id="view"[^>]*tabindex="0"/)
function elements() {
  return Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id]) => [id,{}]))
}
function setup(transfer, deps = dependencies()) {
  const ui = elements()
  let now = 0, callback, saved, visibility, instances = 0
  const draws = [], camera = []
  const doc = {
    getElementById:id => ui[id],
    addEventListener(name,fn){ assert.equal(name,'visibilitychange'); visibility = fn }
  }
  const host = {
    performance:{now:() => now},
    requestAnimationFrame(fn){ assert.ok(!callback); callback = fn; return 0 },
    cancelAnimationFrame(id){ assert.equal(id,0); callback = null },
    sessionStorage:{
      getItem(key){ assert.equal(key,'aura:controller:transfer:v1'); return transfer },
      removeItem(key){ assert.equal(key,'aura:controller:transfer:v1'); transfer = null }
    }
  }
  mount(doc, deps, canvas => {
    assert.equal(canvas,ui.view)
    instances++
    return {
      draw(parts,selected){ draws.push({parts,selected}) },
      reset(){ camera.push('fit') },
      magnify(k){ camera.push(k) }
    }
  }, host, json => { saved = json })
  return {ui, draws, camera, instances:() => instances, pending:() => !!callback,
    saved:() => saved, transfer:() => transfer, time:() => Number(ui.time.textContent),
    hidden(value){ doc.hidden = value; visibility() },
    frame(ms){ now += ms; const fn = callback; callback = null; fn?.(now) },
    open(text,size=text.length){ return ui.file.onchange({target:{files:[{
      size,name:'<test>.json',text:async () => text
    }]}}) }}
}
const lab = setup()
const {ui,frame,time,open} = lab
const first = lab.draws[0]
assert.equal(first.selected,null)
assert.deepEqual(first.parts.map(p => p.id),JSON.parse(ui.design.textContent).spec.parts.map(p => p.id))
assert.ok(first.parts.every(p => p.orientation.length === 4))
assert.match(ui.readings.textContent,/shoulder_enc[\s\S]*rad\)[\s\S]*rad\/s/)
ui.fit.onclick()
ui['zoom-in'].onclick()
ui['zoom-out'].onclick()
assert.deepEqual(lab.camera,['fit',1.25,.8])
ui.run.onclick()
ui.run.onclick()
frame(1)
assert.equal(time(),0)
frame(24)
assert.equal(time(),6/240)
assert.equal(lab.draws.length,2)
assert.notEqual(lab.draws[1].parts,first.parts)
lab.hidden(true)
assert.equal(lab.pending(),false)
assert.equal(ui.status.textContent,'paused')
lab.hidden(false)
frame(500)
assert.equal(time(),6/240)
ui.run.onclick()
frame(1)
ui.pause.onclick()
frame(500)
assert.equal(time(),6/240)
ui.step.onclick()
assert.equal(time(),.029167)
ui.reset.onclick()
assert.equal(time(),0)
ui.run.onclick()
frame(2000)
assert.equal(time(),24/240)
frame(100)
frame(100)
assert.equal(time(),30/240)
assert.equal(ui.status.textContent,'completed')
function checkStopped(lab) {
  const count = lab.draws.length
  assert.ok(lab.ui.run.disabled && lab.ui.step.disabled)
  lab.ui.run.onclick()
  lab.ui.step.onclick()
  lab.frame(100)
  assert.equal(lab.pending(),false)
  assert.equal(lab.draws.length,count)
}
checkStopped(lab)
ui.program.value = '{'
ui.program.oninput()
ui.build.onclick()
assert.match(ui.error.textContent,/program JSON/)
assert.ok(ui.save.disabled)
ui.reset.onclick()
ui.program.value = JSON.stringify({schema:'aura-controller-v1',steps:[{op:'end'}]})
ui.sensors.value = JSON.stringify([{type:'range',id:'sky',part:'upper',
  offset:[0,0,0],axis:[0,0,1],maxRange:1,noiseStd:0}])
ui.sensors.oninput()
ui.build.onclick()
assert.equal(ui.error.textContent,'')
assert.match(ui.readings.textContent,/sky[\s\S]*Distance \(m\): null/)
assert.match(formatReading({id:'beam',distance:1.25,hit:'arm_2'}),/1\.25\n  Hit: arm_2/)
assert.match(formatReading({id:'imu_A',gyro:[0,1,2],acceleration:null}),
  /imu_A[\s\S]*rad\/s\): \[0, 1, 2\][\s\S]*m\/s²\): null/)
ui.save.onclick()
const json = lab.saved()
ui.demo.onclick()
await open(json)
assert.equal(ui.source.textContent,'Imported · <test>.json')
assert.deepEqual(JSON.parse(ui.program.value).steps,[{op:'end'}])
await open('bad')
assert.ok(ui.error.textContent)
await open('{}',1e6)
assert.match(ui.error.textContent,/512/)
ui.save.onclick()
assert.equal(lab.saved(),json)
const {design,sensors} = JSON.parse(json)
await open(JSON.stringify(design))
assert.deepEqual(JSON.parse(ui.sensors.value),[])
assert.equal(lab.instances(),1)
assert.equal(setup('bad').transfer(),'bad')
const imported = setup(JSON.stringify({schema:'aura-controller-transfer-v1',design,sensors}))
assert.equal(imported.transfer(),null)
assert.deepEqual(JSON.parse(imported.ui.sensors.value),sensors)
const fault = setup(undefined, {...dependencies(),createController(options) {
  const c = dependencies().createController(options)
  return {...c,step:n => ({...c.step(n),status:'fault',fault:'timeout'})}
}})
fault.ui.run.onclick()
fault.frame(100)
assert.equal(fault.time(),.004167)
assert.equal(fault.ui.error.textContent,'timeout')
checkStopped(fault)

// Exercise the browser entry point with the published modules and a canvas double.
const page = elements()
const observed = []
const clears = []
const noop = () => {}
const context = new Proxy({clearRect(...args){ clears.push(args) }},{
  get(target,key){ return target[key] ?? noop }
})
Object.assign(page.view,{clientWidth:517,clientHeight:331,getContext:() => context})
const globals = {
  window:{}, document:{getElementById:id => page[id]}, devicePixelRatio:2,
  ResizeObserver:class { observe(canvas){ observed.push(canvas) } }
}
const original = Object.getOwnPropertyDescriptors(globalThis)
try {
  Object.assign(globalThis,globals)
  await import('./dist/controller-app.mjs?startup')
  assert.equal(page.error.textContent,'')
  assert.deepEqual(observed,[page.view])
  assert.deepEqual(clears.at(-1),[0,0,517,331])
  assert.equal(page.view.width,1034)
  assert.equal(page.view.height,662)
  const before = clears.length
  page.view.onkeydown({key:'ArrowLeft',preventDefault:noop})
  page['zoom-in'].onclick()
  page.fit.onclick()
  page.step.onclick()
  assert.equal(page.error.textContent,'')
  assert.equal(clears.length,before+4)
  assert.equal(observed.length,1)
} finally {
  for (const key of Object.keys(globals)) {
    if (original[key]) Object.defineProperty(globalThis,key,original[key])
    else delete globalThis[key]
  }
}
console.log('Controller UI checks passed')

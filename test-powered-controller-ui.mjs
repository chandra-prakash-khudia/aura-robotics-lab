import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fixtures} from './test-powered-mission.mjs'
import {mount,formatReading} from './dist/controller-app.mjs'

const html = readFileSync(new URL('./dist/controller.html',import.meta.url),'utf8')
const ui = Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id]) =>
  [id,{value:'',textContent:'',disabled:false}]))
const doc = {getElementById:id => ui[id]}
let saved,draws = 0
const viewport = () => ({draw(){draws++},reset(){},magnify(){}})
mount(doc,fixtures(),viewport,{},json => saved = json)
assert.match(formatReading({id:'sensor',angle:.1}),/Angle \(rad\): 0.1/)
assert.equal(ui.mode.value,'ideal')
assert.equal(ui.telemetry.textContent,'Not powered')
ui.save.onclick()
assert.ok(!('power' in JSON.parse(saved)))
const original = saved
function select(mode) {
  ui.mode.value = mode
  ui.mode.onchange()
}
const program = ui.program.value += ' '
ui.program.oninput()
const sensors = ui.sensors.value
select('battery')
assert.equal(ui['power-panel'].hidden,false)
assert.equal(ui.program.value,program)
assert.equal(ui.sensors.value,sensors)
assert.match(ui.notice.textContent,/Unbuilt.*Ideal/)
assert.ok(ui.save.disabled && ui.run.disabled && ui.step.disabled)
assert.deepEqual(JSON.parse(ui.power.value).drives.map(d => d.id),['shoulder','elbow'])
ui.power.value = '{'
ui.power.oninput()
ui.build.onclick()
assert.match(ui.error.textContent,/power JSON/)
assert.equal(ui.telemetry.textContent,'Not powered')
select('ideal')
select('battery')
assert.equal(ui.power.value,'{')
ui.defaults.onclick()
ui.build.onclick()
assert.equal(ui.error.textContent,'')
assert.match(ui.notice.textContent,/Applied mode: Battery/)
assert.match(ui.telemetry.textContent,/12 V.*0 A.*75 %/)
ui.save.onclick()
const initial = saved
ui.step.onclick()
assert.match(ui.telemetry.textContent,/elbow  0.625 N·m  1.25 A/)
for (const word of ['chemical','internal','terminal','copper','regulator','gear','output','Actual mechanical work','Work residual'])
  assert.ok(ui.telemetry.textContent.includes(word))
ui.step.onclick()
assert.match(ui.trip.textContent,/brownout/)
assert.match(ui.telemetry.textContent,/12 V.*0 A/)
assert.match(ui.telemetry.textContent,/Work residual  -0.02 J/)
assert.match(ui.trip.textContent,/Rejected attempt .*bus 6 V, battery 99 A, charge 0.4125 C/)
assert.match(ui.telemetry.textContent,/Cumulative charge drawn  0.08 C/)
assert.match(ui.telemetry.textContent,/internal  0.1 J/)
assert.doesNotMatch(ui.telemetry.textContent,/99 A/)
ui.save.onclick()
assert.equal(saved,initial)
const bad = JSON.parse(saved)
bad.power.drives[0].id = 'absent'
async function open(json) {
  await ui.file.onchange({target:{files:[{size:json.length,name:'test.json',text:async () => json}]}})
}
await open(JSON.stringify(bad))
assert.match(ui.error.textContent,/Power/)
assert.match(ui.trip.textContent,/brownout/)
ui.reset.onclick()
assert.match(ui.trip.textContent,/none/)
select('ideal')
ui.build.onclick()
ui.save.onclick()
assert.equal(saved,original)
assert.equal(ui.trip.textContent,'')
await open(initial)
assert.equal(ui.mode.value,'battery')
ui.demo.onclick()
assert.equal(ui.mode.value,'ideal')
ui['powered-demo'].onclick()
assert.equal(ui.mode.value,'battery')
assert.ok(draws > 5)
for (const trip of ['empty','insufficient-charge']) {
  mount(doc,fixtures(trip),viewport,{})
  ui['powered-demo'].onclick()
  ui.step.onclick()
  ui.step.onclick()
  assert.ok(ui.trip.textContent.startsWith('Trip: ' + trip))
  assert.equal(ui.trip.textContent.includes('Rejected attempt'),trip === 'insufficient-charge')
}
console.log('Injected Controller Lab UI checks passed')

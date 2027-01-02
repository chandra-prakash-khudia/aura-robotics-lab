import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {mount,DT} from './dist/articulation-app.mjs'
import {validateAssembly} from './dist/assembly.mjs'
import {createArmAssembly} from './dist/robot-journey.mjs'

const read=name=>readFileSync(new URL('./dist/'+name,import.meta.url),'utf8')
const starter=validateAssembly(createArmAssembly())
assert.equal(starter.parts.find(p=>p.id==='base').type,'chassis')
assert.equal(starter.parts.find(p=>p.id==='arm').type,'long-link')
assert.ok(starter.connections.some(({a,b})=>a.port==='mount' && b.port==='mount' &&
  [a.part,b.part].sort().join(',')==='arm,base'))
assert.match(read('workbench.html'),/<button id="starter" title="Load arm starter">Arm starter<\/button>/)
assert.match(read('workbench.html'),/id="articulation"[^>]*>Open Articulation Workspace/)
// Exercise the existing replacement guard without starting the SVG renderer.
const workbench=read('workbench-app.mjs')
const binding=workbench.slice(workbench.indexOf('function replace(next)'),workbench.indexOf("$('clear').onclick"))
const button={}, events=[]
const initialView={x:0,y:0,k:1800,w:800,h:600}, fittedView={...initialView,k:2400}
const catalog=new Map()
let accept=false, invalid=false
const context={
  $:id=>{assert.equal(id,'starter');return button},
  journey:{createArmAssembly}, assembly:{parts:[{id:'unsaved'}]},
  model:{validateAssembly(next){
    events.push('validate')
    if(invalid) throw Error('Invalid starter')
    return validateAssembly(next)
  }},
  confirm(){events.push('confirm');return accept},
  commit(next){events.push('commit');assert.deepEqual(next,starter);context.assembly=next},
  report(message){events.push(message)},
  fitted:false,view:initialView,catalog,
  fit(view,parts,types){
    events.push('fit')
    assert.equal(view,initialView)
    assert.equal(parts,context.assembly.parts)
    assert.equal(types,catalog)
    return fittedView
  },
  mode(...args){events.push(['mode',...args])}
}
runInNewContext(binding.replace("import('./robot-journey.mjs')",'journey'),context)
await button.onclick()
assert.deepEqual(events.splice(0),['validate','confirm'])
assert.equal(context.fitted,false)
assert.equal(context.view,initialView)
accept=true
invalid=true
await button.onclick()
assert.deepEqual(events.splice(0),['validate','Could not load arm starter. Invalid starter'])
assert.equal(context.fitted,false)
assert.equal(context.view,initialView)
invalid=false
await button.onclick()
assert.deepEqual(events,['validate','confirm','commit','fit',['mode',false,null]])
assert.equal(context.fitted,true)
assert.equal(context.view,fittedView)

assert.match(read('index.html'),/href=".\/controller.html">Controller Lab/)
assert.match(read('controller.html'),/value="battery">Battery/)
const html=read('articulation.html')
assert.match(html,/id="program"[^>]*>Program this robot/)
const nodes=new Map()
function node(tag) {
  return {
    tagName:tag.toUpperCase(), value:'', selectedIndex:0,
    set id(id){nodes.set(id,this)},
    get valueAsNumber(){return this.value===''?NaN:Number(this.value)},
    append(child){if(tag==='select' && !this.value) this.value=child.value},
    replaceChildren(){this.value=''},
    insertRow(){return {insertCell:()=>({})}},
    click(){}
  }
}
for(const [,tag,id] of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) node(tag).id=id
const get=id=>nodes.get(id)
const doc={getElementById:get,createElement:node,addEventListener(){}}
const initial={gravity:[0,0,-9.81],friction:.5,restitution:0,parts:[],links:[],joints:[]}
let saved,simulation,transfer
const engine=Symbol(), assembly={}
const model={
  demoProject:()=>({spec:initial,drives:[]}),
  validateProject(p){
    if(p.spec.friction===.33) throw Error('Injected validation failure')
    return structuredClone(p)
  },
  readProject(text,module){assert.equal(module,assembly);return JSON.parse(text)},
  writeProject(p){saved=structuredClone(p);return JSON.stringify(p)},
  createSimulation(p,factory){
    assert.equal(factory,engine)
    simulation=p
    let time=0
    return {snapshot:()=>({time}),step(n){time+=n*DT;return {time}}}
  }
}
const instruments={
  sensors:[],setDesign(spec,replace){if(replace)this.sensors=[]},reset(){},sample(){}
}
const clock={
  sessionStorage:{getItem:()=>null,setItem(key,text){transfer=JSON.parse(text)}},
  location:{assign(url){assert.equal(url,'./controller.html')}},
  setTimeout(fn){fn()}
}
const renderer={viewport:()=>({draw(){}}),quaternion:()=>[0,0,0,1]}
mount(doc,model,engine,renderer,assembly,clock,instruments)
const click=id=>get(id).onclick({preventDefault(){}})
const apply=()=>get('world').onsubmit({preventDefault(){}})
const fields=['gravityX','gravityY','gravityZ','friction','restitution']
const values=()=>fields.map(id=>get(id).valueAsNumber)
assert.deepEqual(values(),[0,0,-9.81,.5,0])
get('file').files=[{text:async()=>JSON.stringify({
  spec:{...initial,gravity:[1,2,3],friction:.7,restitution:.1},drives:[]
})}]
await get('file').onchange()
assert.deepEqual(values(),[1,2,3,.7,.1])
click('add')
instruments.sensors.push({id:'imu',part:'part1'})
click('step')
assert.notEqual(get('time').textContent,'0.0000 s')
const valid=[-1000,0,1000,0,1]
fields.forEach((id,i)=>get(id).value=valid[i])
apply()
assert.equal(get('time').textContent,'0.0000 s')
assert.deepEqual(values(),valid)
click('save')
assert.deepEqual(saved.spec.gravity,valid.slice(0,3))
assert.equal(saved.spec.friction,0)
assert.equal(saved.spec.restitution,1)
assert.equal(saved.spec.parts[0].id,'part1')
assert.deepEqual(simulation,saved)
const current=simulation
click('step')
const elapsed=get('time').textContent
for(const [id,bad] of [['gravityX',-1001],['gravityY',''],['gravityZ',1001],
  ['friction',-.1],['restitution',1.1],['friction',.33]]) {
  get(id).value=bad
  apply()
  assert.ok(get('notice').textContent)
  assert.equal(simulation,current)
  assert.equal(get('time').textContent,elapsed)
  click('save')
  assert.deepEqual(saved,current)
  get(id).value=valid[fields.indexOf(id)]
}
click('program')
assert.deepEqual(transfer.design,current)
assert.deepEqual(transfer.sensors,[{id:'imu',part:'part1'}])
click('demo')
assert.deepEqual(values(),[0,0,-9.81,.5,0])
assert.deepEqual(instruments.sensors,[])
console.log('Robot workflow UI passed')

import assert from 'node:assert/strict'
import {controller,DT,mount} from './dist/articulation-app.mjs'
import {readFileSync} from 'node:fs'

const assembly={}
const engine=Symbol()
const model={
  demoProject:()=>({spec:{parts:[],links:[],joints:[]},drives:[]}),
  validateProject(p) {
    if (p.spec.parts.some(x => x.mass<0)) throw Error('mass')
    for (const {a,b} of p.spec.links) {
      if (p.spec.parts.some(x => (x.id===a || x.id===b) && x.mass===0))
        throw Error('Cannot weld a fixed part')
    }
    return structuredClone(p)
  },
  createSimulation(p,factory) {
    assert.equal(factory,engine)
    if (!p.spec.parts.length) throw Error('empty')
    let time=0
    return {snapshot:()=>({time}),step(n){time+=n*DT;return {time}}}
  },
  writeProject:JSON.stringify,
  readProject(text,module){assert.equal(module,assembly);return JSON.parse(text)},
  fromWorkbench(text,module){return this.readProject(text,module)}
}
const app=controller(model,engine,assembly)
assert.throws(app.reset,/empty/)
const a=app.add(0), b=app.add(1)
assert.deepEqual([a,b],['part1','part2'])
app.edit(s => {s.parts[1].position=[1,2,3]})
app.weld(a,b)
assert.throws(()=>app.weld(b,a))
assert.throws(()=>app.revolute(b,a),/already connected/)
const id=app.convert(0)
assert.deepEqual(app.project.spec.joints[0].anchor,[.5,1,1.525])
assert.equal(app.project.spec.links.length,0)
app.joint(id,[1,2,3],[1,0,0],{mode:'velocity',target:2,maxTorque:3,maxSpeed:4})
assert.equal(app.project.drives[0].target,2)
const saved=app.save()
assert.equal(app.step(12).time,12/240)
assert.throws(()=>app.edit(s => {s.parts[0].mass=-1}),/mass/)
assert.throws(()=>app.read('{'))
assert.equal(app.save(),saved)
assert.equal(app.step(12).time,24/240)
app.deleteJoint(id)
assert.equal(app.project.drives.length,0)
assert.equal(app.step(1).time,DT)
app.read(saved)
app.deletePart(a)
assert.deepEqual(app.project.spec.joints,[])
assert.deepEqual(app.project.drives,[])
assert.equal(app.add(0),a)
const base=app.add(2)
const before=app.save()
assert.throws(()=>app.weld(base,b),/fixed/)
for (const pair of [[a,a],['',b],[a,'missing'],[undefined,b]]) {
  assert.throws(()=>app.revolute(...pair),/distinct/)
  assert.throws(()=>app.weld(...pair),/distinct/)
}
assert.equal(app.save(),before)
const shoulder=app.revolute(base,b)
assert.deepEqual(app.project.spec.joints,[
  {id:shoulder,a:base,b,anchor:[.5,1,1.75],axis:[0,1,0],speed:0,maxTorque:0}
])
assert.deepEqual(app.project.drives,[{id:shoulder,mode:'off',target:0,maxTorque:5,maxSpeed:2}])
const connected=app.save()
assert.throws(()=>app.revolute(base,b),/already connected/)
assert.throws(()=>app.revolute(b,base),/already connected/)
assert.throws(()=>app.weld(b,base),/already connected/)
assert.equal(app.save(),connected)
const key='aura:articulation:transfer:v1'
let raw='{', mounted=false
const storage={
  getItem(k){assert.equal(k,key);return raw},
  removeItem(k){assert.equal(k,key);assert.ok(mounted);raw=null}
}
assert.throws(()=>app.transfer(storage,assert.fail),SyntaxError)
assert.equal(raw,'{')
raw=saved
assert.throws(()=>app.transfer(storage,()=>{throw Error('mount')}),/mount/)
assert.equal(raw,saved)
app.transfer(storage,()=>{assert.equal(app.save(),saved);mounted=true})
assert.equal(raw,null)
app.empty()
assert.throws(()=>app.step(1),/empty/)
console.log('Articulation controller passed')

// Exercise the page bindings against the IDs actually declared in the markup.
const nodes=new Map()
function node(tag) {
  return {
    tagName:tag.toUpperCase(),value:'',selectedIndex:0,
    set id(id){nodes.set(id,this)},
    append(child){if (tag==='select' && !this.value) this.value=child.value},
    replaceChildren(){this.value=''},
    get valueAsNumber(){return Number(this.value)},
    insertRow(){return {insertCell:()=>({})}}
  }
}
const html=readFileSync(new URL('./dist/articulation.html',import.meta.url),'utf8')
for (const [,tag,id] of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) node(tag).id=id
const get=id=>nodes.get(id)
const doc={createElement:node,getElementById:get,addEventListener(){}}
let tick, drawn, preview
const clock={sessionStorage:storage,performance:{now:()=>0},
  requestAnimationFrame(fn){tick=fn},cancelAnimationFrame(){tick=null}}
const renderer={viewport:()=>({draw(parts){drawn=parts},reset(){}}),quaternion:()=>[0,0,0,1]}
const orientation=[0,1,0,0]
const previewModel={...model,createSimulation(p){
  preview=p
  if (p.spec.parts.length!==1) throw Error('unsupported')
  let time=0
  const snapshot=()=>({time,parts:[{...p.spec.parts[0],orientation}],joints:[]})
  return {snapshot,step(n){time+=n*DT;return snapshot()}}
}}
mount(doc,previewModel,engine,renderer,assembly,clock)
const click=id=>get(id).onclick({preventDefault(){}})
assert.equal(get('state').textContent,'Draft')
click('add')
assert.equal(get('revolute').disabled,true)
assert.deepEqual(drawn[0].orientation,orientation)
click('run')
tick(50)
assert.equal(get('time').textContent,'0.0500 s')
click('run')
assert.equal(tick,null)
click('step')
assert.equal(get('time').textContent,'0.0542 s')
click('reset')
assert.equal(get('time').textContent,'0.0000 s')
click('add')
assert.match(get('problem').textContent,/unsupported/)
assert.deepEqual(drawn[1].orientation,[0,0,0,1])
get('a').value='part1'
get('b').value='part2'
click('weld')
click('convert')
assert.equal(get('joint').value,'joint1')
assert.equal(get('hinge').hidden,false)
get('shape').selectedIndex=2
click('add')
assert.equal(get('mass').valueAsNumber,0)
get('a').value='part3'
get('b').value='part2'
assert.equal(get('revolute').disabled,false)
click('weld')
assert.match(get('notice').textContent,/fixed/)
click('revolute')
assert.equal(get('notice').textContent,'')
assert.equal(get('joint').value,'joint2')
assert.equal(get('hinge').hidden,false)
assert.equal(get('anchorZ').valueAsNumber,.275)
assert.equal(get('mode').value,'off')
assert.equal(get('target').disabled,true)
assert.deepEqual(preview.spec.links,[])
assert.deepEqual(preview.spec.joints.map(({id,a,b})=>[id,a,b]),[
  ['joint1','part1','part2'],['joint2','part3','part2']
])
get('a').value='part2'
get('b').value='part3'
click('revolute')
assert.match(get('notice').textContent,/already connected/)
assert.equal(get('joint').value,'joint2')
console.log('Articulation mount passed')

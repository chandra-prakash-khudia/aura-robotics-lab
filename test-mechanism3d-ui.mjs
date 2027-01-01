import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {demo,lab,validate,readProject,saveProject} from './dist/mechanism3d-app.mjs'
import {corners,project as projection,quaternion,viewport} from './dist/mechanism3d-render.mjs'

const initial=demo()
assert.deepEqual(readProject(saveProject(initial)),initial)
const preview=lab()
preview.load(initial)
assert.deepEqual(preview.state.parts,initial.parts)
assert.throws(()=>preview.play(),/requires/)
for(const change of [
  s=>s.parts[0].mass=0,s=>s.parts[0].dimensions[0]=-1,
  s=>s.parts[0].rotation[1]=Math.PI/2,s=>s.parts[0].position[0]=Infinity,
  s=>s.parts[0].id='Board',s=>s.links[0].a='missing',
  s=>s.gravity=[],s=>s.restitution=1.01,s=>s.friction=-1,
  s=>s.parts=Array(129).fill(s.parts[0]),
  s=>delete s.gravity[1],s=>delete s.links[0]
]){
  const s=demo();change(s)
  assert.throws(()=>validate(s))
}

const previous=preview.state
for(const change of [
  s=>s.gravity[2]=1001,s=>s.gravity[0]=-1001,
  s=>s.parts[0].mass=1e-13,s=>s.parts[0].mass=100001,
  s=>s.parts[0].dimensions[0]=1e-7,s=>s.parts[0].dimensions[1]=101,
  s=>s.parts[0].position[0]=-10001,s=>s.parts[0].position[2]=10001,
  s=>s.parts[0].rotation[2]=-1000001,s=>s.parts[0].rotation[2]=1000001,
  s=>{s.parts[0].id=s.links[0].a='x'.repeat(257)},
  s=>s.links=Array(16385).fill(s.links[0])
]){
  const s=demo();change(s)
  assert.throws(()=>preview.load(s),String(change))
  assert.throws(()=>readProject(saveProject(s)),String(change))
  assert.equal(preview.state,previous)
}

// An identity quaternion used to hide the pitched chassis crossing the floor.
const conflict=demo()
conflict.parts[0].rotation[1]=Math.PI/2
conflict.parts[0].orientation=[0,0,0,1]
assert.throws(()=>readProject(saveProject(conflict)),/Euler/)
assert.throws(()=>preview.load(conflict),/Euler/)
conflict.parts[0].position[2]=1
assert.throws(()=>readProject(saveProject(conflict)),/Euler/)
assert.equal(preview.state,previous)

const limits=demo()
limits.gravity=[-1000,0,1000]
limits.parts[0].id=limits.links[0].a='x'.repeat(256)
limits.parts[0].mass=1e-12
limits.parts[1].mass=1e5
limits.parts[0].dimensions=[1e-6,100,1]
limits.parts[0].position=[-1e4,1e4,1e4]
limits.parts[0].rotation=[-1e6,0,1e6]
limits.links=Array(16384).fill(limits.links[0])
preview.load(limits)
assert.deepEqual(preview.design,limits)

const source={
  schema:'aura-workbench-v1',
  parts:['b','a','c'].map(id=>({id,type:'box',x:2,y:-1,angle:.43})),
  connections:['mount','wire'].map((port,i)=>({
    id:String(i),a:{part:'b',port},b:{part:i?'c':'a',port}
  }))
}
const data=JSON.stringify(source)
assert.throws(()=>readProject(data),/assembly/)
let validated=false
const project=readProject(data,{
  deserializeAssembly(text){validated=true;return JSON.parse(text)},
  CATALOG:{box:{id:'box',mass:1,dimensions:[1,2,.2],ports:[
    {id:'mount',kind:'mechanical'},{id:'wire',kind:'electrical'}
  ]}}
})
assert.ok(validated)
assert.deepEqual(project.links,[{a:'b',b:'a'}])
assert.deepEqual(project.parts[0].position,[2,-1,.02+.1])
assert.deepEqual(project.parts[0].rotation,[0,0,.43])

let impulse
const DT=1/240
const sim=lab({DT,createMechanicalWorld(spec){
  let ticks=0
  const snapshot=()=>({time:ticks*DT,parts:spec.parts,bodies:[
    {id:'a',partIds:['a','b']},{id:'c',partIds:['c']}
  ]})
  return {snapshot,step(n){assert.ok(Number.isInteger(n));ticks+=n;return snapshot()},
    applyImpulse(...args){impulse=args}}
}})
sim.load(project)
project.parts[0].mass=3
assert.equal(sim.design.parts[0].mass,1)
sim.play()
sim.advance(DT*.5)
assert.equal(sim.state.time,0)
sim.advance(DT*3.5)
sim.pause()
sim.advance(1)
assert.equal(sim.state.time,4*DT)
sim.step()
assert.equal(sim.state.time,5*DT)
sim.kick('b',[0,1,0],[2,1,1])
assert.deepEqual(impulse,['a',[0,1,0],[2,1,1]])
sim.kick('c',[1,0,0])
assert.equal(impulse[2],undefined)
assert.equal(sim.editing,false)
assert.throws(()=>sim.load({...demo(),parts:[]}))
assert.equal(sim.state.time,5*DT)
sim.reset()
assert.equal(sim.state.time,0)
assert.ok(sim.editing)

const half=Math.PI/2
const box={position:[0,0,0],dimensions:[2,4,6],orientation:quaternion([half,half,half])}
assert.deepEqual(corners(box)[7].map(Math.round),[3,2,-1])
assert.deepEqual(projection([2,3,4],0,0),[2,-4,-3])

// Exercise drawing without browser dependencies.
globalThis.ResizeObserver=class {observe(){}}
globalThis.devicePixelRatio=1
let visible=0
const context={
  setTransform(){},clearRect(){},beginPath(){},closePath(){},stroke(){},fillText(){},
  lineTo(x,y){assert.ok(Number.isFinite(x)&&Number.isFinite(y))},
  fill(){if(this.fillStyle.startsWith('hsl'))visible++}
}
const canvas={clientWidth:640,clientHeight:420,getContext:()=>context}
const view=viewport(canvas)
view.draw([box])
assert.equal(visible,3)
canvas.onkeydown({key:'ArrowUp',preventDefault(){}})
view.magnify(2)
view.reset()
assert.equal(visible,12)
const html=readFileSync(new URL('./dist/mechanism3d.html',import.meta.url),'utf8')
const app=readFileSync(new URL('./dist/mechanism3d-app.mjs',import.meta.url),'utf8')
for(const [,id] of app.matchAll(/\$\('([a-z]+)'\)/g))assert.ok(html.includes('id="'+id+'"'),id)
console.log('Mechanical lab headless checks passed')

import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {instrumentation,mountInstrumentation} from './dist/articulation-instrumentation.mjs'

const spec={gravity:[0,0,-9.81],parts:[{id:'post'}],joints:[{id:'hinge'}]}
const imu={id:'inertial',type:'imu',part:'post',offset:[0,0,0],gyroNoiseStd:0,accelNoiseStd:0}
const encoder={id:'rotation',type:'encoder',joint:'hinge',angleNoiseStd:0,speedNoiseStd:0}
const range={id:'probe',type:'range',part:'post',offset:[0,0,0],axis:[1,0,0],maxRange:5,noiseStd:0}

test('sample once per time, reset history and prune only detached instruments',()=>{
  const calls=[]
  const api=instrumentation(({sensors,gravity})=>{
    assert.deepEqual(gravity,spec.gravity)
    return {
      reset(){calls.push('reset')},
      sample(state){calls.push(state);return {time:state.time,readings:[]}}
    }
  })
  api.setDesign(spec)
  api.add(imu)
  api.add(encoder)
  assert.throws(()=>api.add(imu),/Duplicate/)
  api.sample(null)
  const a={time:0}, b={time:1}
  assert.equal(api.sample(a),api.sample({...a}))
  api.sample(b)
  api.sample(a)
  api.reset()
  api.sample(a)
  assert.deepEqual(calls,[a,b,'reset',a,'reset',a])
  assert.deepEqual(api.setDesign({...spec,joints:[]}),[encoder])
  assert.equal(api.result,undefined)
  assert.deepEqual(api.sensors,[imu])
  assert.throws(()=>api.add(encoder),/existing/)
  for(let i=1;i<16;i++) api.add({...range,id:'r'+i})
  assert.throws(()=>api.add(range),/16/)
  assert.equal(api.setDesign(spec,true).length,16)
  assert.deepEqual(api.sensors,[])
})

function panelDocument(path) {
  const html=readFileSync(new URL(path,import.meta.url),'utf8')
  const nodes=new Map()
  function node(tag) {
    return {
      tagName:tag.toUpperCase(),value:'',children:[],selectedIndex:0,
      set id(id){nodes.set(id,this)},
      get valueAsNumber(){return Number(this.value)},
      append(...items){
        this.children.push(...items)
        if(tag==='select' && !this.value) this.value=items[0].value
      },
      replaceChildren(){this.value='';this.children=[]},
      insertRow(){return {insertCell:()=>({})}},
      setAttribute(){}
    }
  }
  for(const [,tag,id] of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) node(tag).id=id
  const get=id=>nodes.get(id)
  get('instrumentType').value='range'
  return {getElementById:get,createElement:node,addEventListener(){}}
}

test('range labels distinguish ground, a part named floor, misses and legacy hits',()=>{
  const doc=panelDocument('./integration-articulation-sensors/articulation.html')
  const get=doc.getElementById
  const panel=mountInstrumentation(doc,({sensors})=>({
    sample:state=>({readings:sensors.map(s=>({...s,...state}))})
  }))
  panel.setDesign(spec)
  get('instrumentForm').onsubmit({preventDefault(){}})
  const label=()=>get('instruments').children[0].children[2].textContent
  panel.sample({time:0,distance:1,hit:'floor',hitKind:'floor'})
  assert.equal(label(),'1.0000 m · ground')
  panel.sample({time:1,distance:1,hit:'floor',hitKind:'part'})
  assert.equal(label(),'1.0000 m · part: floor')
  panel.sample({time:2,distance:null,hit:null,hitKind:null})
  assert.equal(label(),'No hit')
  panel.sample({time:3,distance:1,hit:'floor'})
  assert.equal(label(),'1.0000 m · floor')
})

test('workspace panel samples successful snapshots only and discloses removals',async()=>{
  const {mount}=await import('./dist/articulation-app.mjs')
  const doc=panelDocument('./dist/articulation.html')
  const get=doc.getElementById
  const samples=[]
  const panel=mountInstrumentation(doc,({sensors})=>({
    reset(){},
    sample(state){
      samples.push(state)
      return {time:state.time,readings:sensors.map(s=>({...s,distance:1,hit:'floor',hitKind:state.time?'part':'floor',angle:1,speed:0,angularVelocity:[0,0,0],acceleration:null}))}
    }
  }))
  const model={
    demoProject:()=>({spec:{...spec,parts:[{id:'post',position:[0,0,1],rotation:[0,0,0],dimensions:[1,1,1],mass:0}],joints:[],links:[]},drives:[]}),
    validateProject:p=>structuredClone(p),
    createSimulation(p){
      if(p.spec.parts.length!==1) throw Error('unsupported')
      return {snapshot:()=>({time:0,parts:[]}),step:()=>({time:1,parts:[]})}
    }
  }
  mount(doc,model,null,{viewport:()=>({draw(){}}),quaternion:()=>[]},null,
    {sessionStorage:{getItem:()=>null}},panel)
  const click=id=>get(id).onclick({preventDefault(){}})
  const submit=()=>get('instrumentForm').onsubmit({preventDefault(){}})
  const rows=()=>get('instruments').children
  submit()
  assert.equal(rows()[0].children[2].textContent,'1.0000 m · ground')
  click('step')
  assert.equal(rows()[0].children[2].textContent,'1.0000 m · part: floor')
  click('reset')
  assert.deepEqual(samples.map(x=>x.time),[0,1,0])
  click('add')
  assert.match(rows()[0].children[2].textContent,/Awaiting/)
  get('instrumentType').value='imu'
  get('instrumentType').onchange()
  assert.ok(get('rangeGroup').disabled)
  submit()
  assert.equal(rows().length,2)
  rows()[1].children[1].onclick()
  assert.equal(rows().length,1)
  assert.equal(samples.length,3)
  get('part').value='post'
  click('delete')
  assert.match(get('instrumentNotice').textContent,/sensor1.*post/)
  assert.equal(rows().length,0)
  get('instrumentType').value='encoder'
  get('instrumentType').onchange()
  assert.ok(get('attach').disabled)
  click('add')
  get('a').value='part1'
  get('b').value='part2'
  click('revolute')
  assert.equal(get('attachment').value,'joint1')
  assert.equal(get('attach').disabled,false)
  submit()
  assert.match(rows()[0].children[0].textContent,/encoder · joint1/)
  assert.equal(samples.length,3)
  click('remove')
  assert.equal(rows().length,0)
  assert.match(get('instrumentNotice').textContent,/joint1/)
})

test('real world gravity, driven encoder and geometry-dependent range',async()=>{
  const {createMechanicalWorld}=await import('./dist/mechanism3d.mjs')
  const {demoProject,createSimulation}=await import('./dist/articulation-project.mjs')
  const {createSensorRig}=await import('./dist/robot-sensors.mjs')
  const project=structuredClone(demoProject())
  const part=(id,mass,position)=>({id,mass,position,dimensions:[.2,.2,.2],rotation:[0,0,0]})
  Object.assign(project.spec,{
    parts:[part('post',0,[0,0,1]),part('arm',1,[0,.4,1]),part('floor',0,[2,0,1])],
    links:[],joints:[{id:'hinge',a:'post',b:'arm',anchor:[0,.2,1],axis:[0,0,1],speed:0,maxTorque:0}]
  })
  project.drives=[{id:'hinge',mode:'velocity',target:1,maxTorque:5,maxSpeed:2}]
  const api=instrumentation(createSensorRig)
  api.setDesign(project.spec)
  const probe={...range,offset:[.15,0,0]}
  for(const sensor of [imu,encoder,probe,{...probe,id:'down',axis:[0,0,-1]},{...probe,id:'up',axis:[0,0,1]}]) api.add(sensor)
  const near=(x,y)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<1e-6,x+' vs '+y)
  function simulate(distance) {
    const world=createSimulation(project,createMechanicalWorld)
    const start=world.snapshot()
    const read=state=>Object.fromEntries(api.sample(state).readings.map(r=>[r.id,r]))
    const first=read(start)
    assert.equal(first.inertial.acceleration,null)
    assert.equal(first.probe.hit,'floor')
    assert.equal(first.probe.hitKind,'part')
    assert.equal(first.down.hit,'floor')
    assert.equal(first.down.hitKind,'floor')
    assert.equal(first.up.hitKind,null)
    assert.equal(first.up.distance,null)
    near(first.probe.distance,distance)
    const doc=panelDocument('./dist/articulation.html')
    const get=doc.getElementById
    const panel=mountInstrumentation(doc,createSensorRig)
    panel.setDesign(project.spec)
    get('offsetFields').children[0].children[0].value=.15
    const submit=()=>get('instrumentForm').onsubmit({preventDefault(){}})
    submit()
    const direction=get('directionFields').children
    direction[0].children[0].value=1
    direction[2].children[0].value=0
    submit()
    panel.sample(start)
    const rows=get('instruments').children
    assert.equal(rows[0].children[2].textContent,'1.0000 m · ground')
    assert.equal(rows[1].children[2].textContent,distance.toFixed(4)+' m · part: floor')
    const state=world.step(12)
    const {inertial,rotation,probe}=read(state)
    near(probe.distance,distance)
    near(Math.hypot(...inertial.angularVelocity),0)
    const gravity=project.spec.gravity
    const g=Array.isArray(gravity)?Math.hypot(...gravity):Math.abs(gravity??9.81)
    assert.ok(g>0)
    near(inertial.acceleration[0],0)
    near(inertial.acceleration[1],0)
    near(inertial.acceleration[2],g)
    const joint=state.joints.find(j=>j.id==='hinge')
    near(rotation.angle,joint.angle)
    near(rotation.speed,joint.angularSpeed??joint.speed??joint.angularVelocity??joint.rate)
    assert.ok(Math.abs(rotation.angle-first.rotation.angle)>1e-6)
    assert.ok(Math.abs(rotation.speed)>1e-6)
    api.reset()
    assert.equal(read(start).inertial.acceleration,null)
  }
  simulate(1.75)
  project.spec.parts[2].position[0]=3
  assert.deepEqual(api.setDesign(project.spec),[])
  assert.equal(api.result,undefined)
  simulate(2.75)
})

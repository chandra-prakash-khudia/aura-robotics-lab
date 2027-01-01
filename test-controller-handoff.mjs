import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {mount,programRobot} from './dist/articulation-app.mjs'
import {mountInstrumentation} from './dist/articulation-instrumentation.mjs'

const html=readFileSync(new URL('./dist/articulation.html',import.meta.url),'utf8')
const key='aura:controller:transfer:v1'
const schema='aura-controller-transfer-v1'
const destination='./controller.html'
const design={
  schema:'aura-articulation-v1',drives:[],
  spec:{parts:[{id:'base',mass:1,position:[0,0,1],rotation:[0,0,0],dimensions:[1,1,1]}],links:[],joints:[]}
}
const sensor={id:'sensor1',type:'imu',part:'base',offset:[0,0,0],gyroNoiseStd:0,accelNoiseStd:0}

test('stores a detached transfer before navigating',()=>{
  const copy=structuredClone(design), sensors=[structuredClone(sensor)], calls=[]
  programRobot(copy,sensors,{setItem:(k,v)=>calls.push([k,v])},url=>calls.push(url))
  copy.spec.parts[0].position[0]=7
  sensors[0].offset[0]=8
  assert.equal(calls.length,2)
  assert.equal(calls[0][0],key)
  assert.deepEqual(JSON.parse(calls[0][1]),{schema,design,sensors:[sensor]})
  assert.equal(calls[1],destination)
})

test('failed writes stop navigation',()=>{
  const visits=[]
  assert.throws(()=>programRobot(design,[],{setItem(){throw Error('quota')}},url=>visits.push(url)),/quota/)
  assert.deepEqual(visits,[])
})

function workspace(withPanel=true) {
  const nodes={}, calls=[]
  function createElement(tag) {
    return {
      tagName:tag.toUpperCase(),value:'',
      get valueAsNumber(){return Number(this.value)},
      append(...children) {
        for (const child of children) {
          if (child.id) nodes[child.id]=child
          if (child.tagName==='OPTION' && !this.value) this.value=child.value
        }
      },
      replaceChildren(){this.value=''},
      setAttribute(){}
    }
  }
  for (const [,tag,id] of html.matchAll(/<(\w+)\b[^>]*?\sid="([^"]+)"/g)) nodes[id]=createElement(tag)
  const doc={getElementById:id=>nodes[id],createElement,addEventListener(){}}
  const clock={
    sessionStorage:{getItem:()=>null,setItem:(k,v)=>calls.push([k,JSON.parse(v)])},
    location:{assign:url=>calls.push(url)},
    performance:{now:()=>0},requestAnimationFrame:()=>42,
    cancelAnimationFrame:id=>calls.push(['cancel',id])
  }
  const model={
    demoProject:()=>design, validateProject:value=>structuredClone(value),
    createSimulation:()=>({snapshot:()=>({time:3,parts:[{id:'base',position:[99,0,0]}]})})
  }
  nodes.instrumentType.value='imu'
  const panel=withPanel ? mountInstrumentation(doc,()=>({sample:()=>({readings:[]}),reset(){}})) : undefined
  mount(doc,model,null,{viewport:()=>({draw(){}})},null,clock,panel)
  return {nodes,clock,calls,panel}
}

test('one enabled button pauses and transfers applied edits and attached sensors',()=>{
  assert.equal(html.match(/Program this robot/g)?.length,1)
  assert.match(html,/<button id="program" type="button">Program this robot<\/button>/)
  const {nodes,calls,panel}=workspace()
  const event={preventDefault(){}}
  nodes.mass.value=2
  nodes.body.onsubmit(event)
  nodes.mass.value=9
  nodes.instrumentForm.onsubmit(event)
  panel.sensors[0].offset[0]=77
  assert.deepEqual(panel.sensors,[sensor])
  nodes.run.onclick()
  nodes.program.onclick()
  assert.equal(nodes.state.textContent,'Paused')
  const applied=structuredClone(design)
  applied.spec.parts[0].mass=2
  assert.deepEqual(calls,[['cancel',42],[key,{schema,design:applied,sensors:[sensor]}],destination])
  nodes.demo.onclick(event)
  nodes.program.onclick()
  assert.deepEqual(calls.slice(3),[[key,{schema,design,sensors:[]}],destination])
})

test('missing panel sends no sensors',()=>{
  const {nodes,calls}=workspace(false)
  nodes.program.onclick()
  assert.deepEqual(calls,[[key,{schema,design,sensors:[]}],destination])
})

test('blocked storage leaves workspace paused with an alert',()=>{
  const {nodes,clock,calls}=workspace()
  clock.sessionStorage.setItem=()=>{throw Error('quota exceeded')}
  nodes.run.onclick()
  nodes.program.onclick()
  assert.equal(nodes.notice.textContent,'quota exceeded')
  assert.equal(nodes.state.textContent,'Paused')
  Object.defineProperty(clock,'sessionStorage',{get(){throw Error('blocked')}})
  nodes.program.onclick()
  assert.equal(nodes.notice.textContent,'blocked')
  assert.deepEqual(calls,[['cancel',42]])
})

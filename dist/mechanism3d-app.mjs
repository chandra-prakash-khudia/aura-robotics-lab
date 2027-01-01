import {corners,viewport} from './mechanism3d-render.mjs'

const schema='aura-mechanism3d-v1'
const environment={gravity:[0,0,-9.81],friction:.55,restitution:.2}
export function demo(){
  return { ...structuredClone(environment),
    parts:[
      ['Chassis',2,[.8,.5,.12],[0,0,.25]],
      ['Board',.3,[.68,.4,.04],[0,0,.33]],
      ['Payload',1,[.28,.26,.22],[.13,0,.46]]
    ].map(([id,mass,dimensions,position])=>({id,mass,dimensions,position,rotation:[0,0,0]})),
    links:[{a:'Chassis',b:'Board'},{a:'Board',b:'Payload'}]}
}

function check(ok,message){if(!ok) throw Error(message)}
// Mirror mechanism3d.mjs input limits even when the engine is unavailable.
const bounded=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max
const vector=(v,max=Infinity,min=-max)=>Array.isArray(v)&&v.length===3&&
  [0,1,2].every(i=>bounded(v[i],min,max))
const partFields=new Set(['id','mass','dimensions','position','rotation'])
export function validate(spec){
  check(Array.isArray(spec?.parts)&&spec.parts.length>0&&spec.parts.length<=128,'Expected 1–128 parts.')
  const ids=new Set()
  for(const p of spec.parts){
    check(typeof p?.id==='string'&&p.id.trim()&&p.id.length<=256&&!ids.has(p.id),
      'Use unique nonempty part IDs of at most 256 characters.')
    ids.add(p.id)
    check(Object.keys(p).every(k=>partFields.has(k))&&!('orientation' in p),
      p.id+' has unsupported part fields. Use Euler rotation only.')
    check(bounded(p.mass,1e-12,1e5),p.id+' needs mass between 1e-12 and 100000 kg.')
    check(vector(p.dimensions,100,1e-6),p.id+' needs dimensions between 1e-6 and 100 m.')
    check(vector(p.position,1e4),p.id+' needs coordinates within ±10000 m.')
    check(vector(p.rotation,1e6),p.id+' needs rotations within ±1000000 radians.')
    const {dimensions,position,rotation}=p
    check(corners({dimensions,position,rotation}).every(c=>c.every(Number.isFinite)&&c[2]>=-1e-12),
      p.id+' has invalid geometry or extends below the floor. Raise Z.')
  }
  check(Array.isArray(spec.links)&&spec.links.length<=16384,'Expected at most 16384 links.')
  for(const l of spec.links)check(ids.has(l?.a)&&ids.has(l.b)&&l.a!==l.b,
    'Each link needs two distinct existing parts.')
  check(vector(spec.gravity,1000),'Enter three gravity components within ±1000 m/s².')
  check([spec.friction,spec.restitution].every(v=>bounded(v,0,1)),
    'Friction and restitution must be between 0 and 1.')
  return spec
}

export function readProject(text,assembly){
  const data=JSON.parse(text)
  if(data?.schema===schema)return validate(data.spec)
  check(data?.schema==='aura-workbench-v1','Choose an AURA workbench v1 or mechanical 3D v1 project.')
  check(assembly,'Workbench import needs assembly.mjs.')
  const source=assembly.deserializeAssembly(text)
  const catalog=Object.values(assembly.CATALOG)
  const types=new Map()
  const parts=source.parts.map(({id,type,x,y,angle})=>{
    const item=catalog.find(c=>c.id===type)
    check(item,'Unknown part type '+type)
    types.set(id,item)
    const dimensions=[...item.dimensions]
    return {id,mass:item.mass,dimensions,position:[x,y,.02+dimensions[2]/2],rotation:[0,0,angle]}
  })
  const mechanical=({part,port})=>types.get(part).ports.find(p=>p.id===port)?.kind==='mechanical'
  const links=source.connections.filter(({a,b})=>mechanical(a)&&mechanical(b))
    .map(({a,b})=>({a:a.part,b:b.part}))
  return validate({...structuredClone(environment),parts,links})
}
export const saveProject=spec=>JSON.stringify({schema,spec},null,2)

export function lab(engine){
  let world,state,design,running=false,remainder=0,editing=true
  function load(spec){
    const copy=structuredClone(validate(spec))
    const next=engine?.createMechanicalWorld(copy)
    const initial=next?.snapshot()??{parts:copy.parts,time:0}
    design=copy;world=next;state=initial;running=false;editing=true;remainder=0
  }
  function ready(){check(world,'Simulation requires mechanism3d.mjs.')}
  return {
    load, reset(){load(design)},
    get design(){return design},get state(){return state},
    get running(){return running},get editing(){return editing},
    play(){ready();running=true;editing=false},
    pause(){running=false},
    step(){ready();state=world.step(1);editing=false},
    advance(seconds){
      if(!running)return
      remainder+=Math.min(.1,seconds)
      const ticks=Math.floor(remainder/engine.DT)
      if(ticks){state=world.step(ticks);remainder-=ticks*engine.DT}
    },
    kick(id,J,point){
      ready()
      check(vector(J)&&(!point||vector(point)),'Enter finite impulse and point components.')
      const body=state.bodies.find(b=>b.partIds.includes(id))
      world.applyImpulse(body.id,J,point)
      state=world.snapshot();editing=false
    }
  }
}

async function start(){
  const $=id=>document.getElementById(id)
  const [engine,assembly]=await Promise.all([
    import('./mechanism3d.mjs').catch(()=>null),import('./assembly.mjs').catch(()=>null)
  ])
  $('availability').textContent=[
    !engine&&'Design preview only. Simulation requires mechanism3d.mjs.',
    !assembly&&'Workbench import requires assembly.mjs.'
  ].filter(Boolean).join(' ')
  const sim=lab(engine),view=viewport(document.querySelector('canvas'))
  const rad=Math.PI/180
  const fields={}
  for(const [key,names,unit] of [
    ['position',['X','Y','Z'],'m'],['rotation',['Roll','Pitch','Yaw'],'°'],
    ['gravity',['Gx','Gy','Gz'],'m/s²'],['surface',['Friction','Restitution'],'0–1'],
    ['impulse',['Jx','Jy','Jz'],'N·s'],['point',['X','Y','Z'],'m']
  ]){
    fields[key]=names.map(name=>{
      const label=document.createElement('label'),input=document.createElement('input')
      label.textContent=name+' ('+unit+')'
      Object.assign(input,{type:'number',required:true,step:'any',value:name==='Jz'?'3':'0'})
      if(key==='surface')Object.assign(input,{min:0,max:1})
      label.append(input);$(key).append(label)
      return input
    })
  }
  const metrics=['Time · s','Kinetic · J','Potential · J','Total · J','Contacts','Mass · kg'].map(name=>{
    const label=document.createElement('span'),value=document.createElement('output')
    label.textContent=name;label.append(value);$('metrics').append(label);return value
  })
  const read=k=>fields[k].map(f=>f.valueAsNumber)
  function write(k,v){fields[k].forEach((f,i)=>f.value=v[i])}
  const selected=()=>sim.design.parts.find(p=>p.id===$('part').value)
  let dirty=false
  function controls(){
    $('mode').textContent=dirty?'Edited':sim.editing?'Design':sim.running?'Running':'Paused'
    $('run').textContent=sim.running?'Pause':'Run'
    $('run').disabled=!engine||dirty
    $('step').disabled=$('kick').querySelector('button').disabled=!engine||dirty||sim.running
    $('part').disabled=$('save').disabled=dirty
    for(const f of $('design').querySelectorAll('input,button'))f.disabled=!sim.editing
    $('hint').textContent=dirty?'Apply to restart at zero or reset to discard edits.':
      sim.editing?'Apply restarts at zero.':'Reset to design to edit the initial pose.'
  }
  function draw(){
    const {parts,time,energy,contacts,bodies}=sim.state
    const id=$('part').value
    const body=bodies?.find(b=>b.partIds.includes(id))
    $('body').textContent=body?'Body '+body.id+' · '+body.mass.toFixed(3)+' kg · '+body.partIds.length+' part(s)':'Simulation unavailable'
    const values=[time,energy?.kinetic,energy?.potential,energy?.total,contacts,parts.reduce((s,p)=>s+p.mass,0)]
    values.forEach((v,i)=>metrics[i].value=v==null?'—':v.toFixed(i===4?0:3))
    view.draw(parts,id)
  }
  function populate(){
    const p=selected()
    write('position',p.position);write('rotation',p.rotation.map(n=>n/rad))
    write('gravity',sim.design.gravity);write('surface',[sim.design.friction,sim.design.restitution])
    $('mass').textContent=p.mass+' kg · '+p.dimensions.join(' × ')+' m'
    dirty=false;controls();draw()
  }
  function load(spec,keep=false){
    sim.load(spec)
    const id=$('part').value
    $('part').replaceChildren(...spec.parts.map(p=>new Option(p.id,p.id)))
    if(keep)$('part').value=id
    else view.reset()
    populate()
  }
  function fail(e){
    sim.pause();controls();$('error').textContent=e.message
  }
  const action=fn=>async e=>{
    e.preventDefault();$('error').textContent=''
    try{await fn()}catch(err){fail(err)}
  }
  $('design').oninput=e=>{if(e.target!==$('part')){dirty=true;controls()}}
  $('part').onchange=populate
  $('design').onsubmit=action(()=>{
    const spec=structuredClone(sim.design),p=spec.parts.find(p=>p.id===selected().id)
    p.position=read('position');p.rotation=read('rotation').map(n=>n*rad)
    spec.gravity=read('gravity')
    ;[spec.friction,spec.restitution]=read('surface')
    load(spec,true)
  })
  $('demo').onclick=action(()=>load(demo()))
  $('reset').onclick=action(()=>load(sim.design,true))
  $('run').onclick=action(()=>{sim.running?sim.pause():sim.play();controls()})
  $('step').onclick=action(()=>{sim.step();controls();draw()})
  $('custom').onchange=()=>{
    $('point').hidden=!$('custom').checked
    fields.point.forEach(f=>f.disabled=$('point').hidden)
  }
  $('custom').onchange()
  $('kick').onsubmit=action(()=>{
    sim.kick(selected().id,read('impulse'),$('custom').checked?read('point'):undefined)
    controls();draw()
  })
  $('open').onclick=()=>$('file').click()
  $('file').onchange=action(async()=>{
    const file=$('file').files[0]
    $('file').value=''
    if(file)load(readProject(await file.text(),assembly))
  })
  $('save').onclick=action(()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([saveProject(sim.design)],{type:'application/json'}))
    a.download='aura-mechanism.json';a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  })
  $('home').onclick=view.reset
  $('in').onclick=()=>view.magnify(1.25)
  $('out').onclick=()=>view.magnify(.8)
  load(demo())
  let last=performance.now()
  function frame(now){
    if(sim.running)try{sim.advance(Math.max(0,(now-last)/1000));draw()}catch(e){fail(e)}
    last=now;requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
if(typeof document!=='undefined')start().catch(e=>document.getElementById('error').textContent=e.message)

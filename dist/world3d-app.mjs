import {viewport} from './world3d-render.mjs'

const ball=(id,p,v=[0,0,0])=>({id,p,v,r:.5,m:1})
export function preset(name){
  const base={version:1,friction:.4,restitution:.5,boxes:[]}
  switch(name){
    case 'drop': return {...base,boxes:[{id:1,p:[0,0,.5],h:[2,1.5,.5]}],
      spheres:[ball(2,[0,0,5])]}
    case 'slide': return {...base,spheres:[ball(1,[-3,0,.5],[6,0,0])],
      boxes:[{id:2,p:[4,0,.6],h:[.25,2,.6]}]}
    case 'collision': return {...base,restitution:.9,friction:0,
      spheres:[ball(1,[-2,0,.5],[3,0,0]),ball(2,[2,0,.5],[-3,0,0])]}
    default: throw new TypeError('Unknown preset')
  }
}

export function energy(scene,snapshot){
  const masses=new Map(scene.spheres.map(s=>[s.id,s.m]))
  let kinetic=0,potential=0
  for(const {id,p,v} of snapshot.spheres){
    const m=masses.get(id)
    kinetic+=.5*m*(v[0]**2+v[1]**2+v[2]**2)
    potential+=9.81*m*p[2]
  }
  return {kinetic,potential}
}

export function prepare(engine,input){
  const scene=engine.validateScene(input)
  const world=engine.createWorld(scene)
  return {scene,world,snapshot:world.snapshot()}
}

export function withBody(scene,kind){
  const bodies=[...scene.boxes,...scene.spheres]
  if(scene[kind].length>=32) throw new TypeError('Limit of 32 '+kind+' reached.')
  let id=1
  while(bodies.some(b=>b.id===id)) id++
  // Search outward for an empty location using conservative bounding boxes.
  for(const z of [2,8,14,20]){
    for(let ring=0;ring<=20;ring++){
      for(let x=-ring;x<=ring;x++) for(let y=-ring;y<=ring;y++){
        if(Math.max(Math.abs(x),Math.abs(y))!==ring) continue
        const p=[x,y,z]
        if(bodies.some(b=>p.every((n,i)=>Math.abs(n-b.p[i])<(b.h?.[i]??b.r)+.5))) continue
        const item=kind==='boxes'?{id,p,h:[.5,.5,.5]}:ball(id,p)
        return {scene:{...scene,[kind]:[...scene[kind],item]},id}
      }
    }
  }
  throw new TypeError('No free location found. Move or delete a body first.')
}

export function advance(world,remaining,elapsed,dt){
  // Limit work after a suspended tab. Each engine step is exactly one tick.
  remaining+=Math.min(.1,Math.max(0,elapsed))
  const steps=Math.floor(remaining/dt)
  for(let i=0;i<steps;i++) world.step()
  return remaining-steps*dt
}

const $=id=>document.getElementById(id)
function report(error){ $('error').textContent=error?.message || String(error) }

function start(engine){
  let state=prepare(engine,preset('drop'))
  const view=viewport(document.querySelector('canvas'),()=>state)
  let running=false,dirty=false,last=0,remainder=0,request
  const bodies=()=>[...state.scene.boxes,...state.scene.spheres]
  const selected=()=>bodies().find(b=>b.id===Number($('body').value))
  function controls(){
    $('play').textContent=running?'Ⅱ Pause':'▶ Play'
    $('editor').disabled=running
    $('step').disabled=running||dirty
    for(const id of ['preset','play','reset','box','sphere','load','save','body','remove']){
      $(id).disabled=dirty || (running && id==='preset')
    }
    if(!selected()) $('remove').disabled=$('body').disabled=true
    $('discard').disabled=!dirty
  }
  function refresh(){
    const snap=state.snapshot=state.world.snapshot()
    view.draw()
    const {kinetic,potential}=energy(state.scene,snap)
    $('ke').textContent=kinetic.toFixed(2)+' J'
    $('pe').textContent=potential.toFixed(2)+' J'
    $('clock').textContent='Tick '+snap.tick+' · '+snap.t.toFixed(4)+' s'
    $('count').textContent=snap.contacts.length
    $('contacts').textContent=snap.contacts.map(c=>
      '#'+c.a+' / #'+c.b+'   normal '+c.jn.toFixed(4)+'   tangent '+c.jt.toFixed(4)
    ).join('\n') || 'No contacts this tick'
  }
  function pause(){
    cancelAnimationFrame(request)
    running=false
    controls()
  }
  function animate(now){
    try{
      remainder=advance(state.world,remainder,(now-last)/1000,engine.DT)
      last=now
      refresh()
      request=requestAnimationFrame(animate)
    }catch(error){pause();report(error)}
  }
  $('play').onclick=()=>{
    if(running) return pause()
    running=true
    last=performance.now()
    controls()
    request=requestAnimationFrame(animate)
  }
  $('step').onclick=()=>{state.world.step();refresh()}
  $('reset').onclick=()=>{pause();remainder=0;state.world.reset();refresh();view.frame()}
  $('fit').onclick=view.frame
  $('in').onclick=()=>view.zoom(.8)
  $('out').onclick=()=>view.zoom(1.25)

  let setters=[]
  function field(parent,title,value,min,max,set,step='any'){
    const label=document.createElement('label')
    label.textContent=title
    const input=document.createElement('input')
    Object.assign(input,{type:'number',min,max,value,step,required:true})
    label.append(input)
    parent.append(label)
    setters.push((scene,item)=>set(scene,item,input.valueAsNumber))
  }
  function populate(){
    dirty=false
    setters=[]
    $('error').textContent=''
    $('fields').replaceChildren()
    $('materials').replaceChildren()
    const item=selected()
    if(item){
      field($('fields'),'Object ID',item.id,1,9999,(_,b,n)=>b.id=n,1)
      for(const [key,title,min,max] of [['p','Center · m',-20,20],['h','Half-extents · m',.1,5],['v','Velocity · m/s (speed ≤ 10)',-10,10]]){
        if(!item[key]) continue
        const row=document.createElement('div')
        row.className='row'
        $('fields').append(title,row)
        item[key].forEach((x,i)=>field(row,'XYZ'[i],x,key==='p'&&i===2?0:min,max,(_,b,n)=>b[key][i]=n))
      }
      if(item.r){
        field($('fields'),'Radius · m',item.r,.1,5,(_,b,n)=>b.r=n)
        field($('fields'),'Mass · kg',item.m,.1,100,(_,b,n)=>b.m=n)
      }
    }
    for(const key of ['friction','restitution']){
      field($('materials'),key,state.scene[key],0,1,(s,_,n)=>s[key]=n)
    }
    controls()
  }
  function list(id){
    $('body').replaceChildren(...bodies().map(b=>new Option((b.r?'Sphere':'Box')+' #'+b.id,b.id)))
    if(id!=null) $('body').value=id
    populate()
  }
  function replace(input,id,name='custom'){
    if(running) return
    state=prepare(engine,input)
    remainder=0
    $('preset').value=name
    list(id)
    view.frame()
    refresh()
  }
  function attempt(action){
    try{action()}catch(error){report(error)}
  }
  $('preset').onchange=e=>replace(preset(e.target.value),null,e.target.value)
  $('body').onchange=populate
  $('edit').oninput=()=>{dirty=true;controls()}
  $('discard').onclick=populate
  $('edit').onsubmit=e=>{
    e.preventDefault()
    attempt(()=>{
      const scene=state.world.scene()
      const item=[...scene.boxes,...scene.spheres].find(b=>b.id===selected()?.id)
      setters.forEach(set=>set(scene,item))
      replace(scene,item?.id)
    })
  }
  for(const kind of ['boxes','spheres']){
    $(kind==='boxes'?'box':'sphere').onclick=()=>attempt(()=>{
      const {scene,id}=withBody(state.scene,kind)
      replace(scene,id)
    })
  }
  $('remove').onclick=()=>attempt(()=>{
    const scene=state.world.scene()
    for(const key of ['boxes','spheres']) scene[key]=scene[key].filter(b=>b.id!==selected().id)
    replace(scene)
  })
  $('save').onclick=()=>{
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([JSON.stringify(state.scene,null,2)],{type:'application/json'}))
    link.download='aura-scene.json'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  }
  $('load').onclick=()=>$('file').click()
  $('file').onchange=async e=>{
    const file=e.target.files[0]
    if(!file) return
    e.target.value=''
    const initial=state
    try{
      const data=JSON.parse(await file.text())
      if(initial!==state || running || dirty) throw new Error('Scene changed during import. Pause and retry.')
      replace(data)
    }catch(error){report(error)}
  }
  list()
  refresh()
}

if(typeof document!=='undefined'){
  for(const id of ['play','step','reset','preset']) $(id).disabled=true
  import('./world3d.mjs').then(start).catch(error=>report('Cannot start 3D engine. '+error.message))
}

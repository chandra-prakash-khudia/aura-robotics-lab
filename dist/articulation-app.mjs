const transferKey = 'aura:articulation:transfer:v1'
export const DT = 1 / 240
const limit = 240 * Math.PI
const driveFor = id => ({id,mode:'off',target:0,maxTorque:5,maxSpeed:2})
function unique(items,prefix) {
  const ids = new Set(items.map(item => item.id))
  let i = 1
  while (ids.has(prefix+i)) i++
  return prefix+i
}

function endpoints(s,a,b) {
  const parts = [a,b].map(id => s.parts.find(part => part.id===id))
  if (!a || !b || a===b || !parts.every(Boolean)) throw Error('Select two distinct parts.')
  if ([...s.links,...s.joints].some(l => (l.a===a && l.b===b) || (l.a===b && l.b===a)))
    throw Error('These parts are already connected.')
  return parts
}

function addRevolute(s,d,a,b) {
  const [p,q] = endpoints(s,a,b)
  const anchor = p.position.map((v,i) => (v+q.position[i])/2)
  const id = unique(s.joints,'joint')
  s.joints.push({id,a,b,anchor,axis:[0,1,0],speed:0,maxTorque:0})
  d.push(driveFor(id))
  return id
}

export function controller(model, engine, assembly) {
  let draft = model.validateProject(model.demoProject())
  let world
  function replace(value) {
    const next = model.validateProject(value)
    draft = next
    world = undefined
  }
  function edit(change) {
    const copy = model.validateProject(draft)
    const result = change(copy.spec,copy.drives)
    replace(copy)
    return result
  }
  function reset() {
    world = undefined
    world = model.createSimulation(model.validateProject(draft),engine)
    return world.snapshot()
  }
  function removeJoints(spec,drives,match) {
    const ids = new Set(spec.joints.filter(match).map(j => j.id))
    spec.joints = spec.joints.filter(j => !ids.has(j.id))
    for (let i=drives.length-1;i>=0;i--) if (ids.has(drives[i].id)) drives.splice(i,1)
  }
  const read = text => replace(model.readProject(text,assembly))
  return {
    get project(){ return model.validateProject(draft) },
    edit, read, reset,
    save: () => model.writeProject(draft),
    demo: () => replace(model.demoProject()),
    empty: () => edit((s,d) => {
      s.parts=[]; s.links=[]; s.joints=[]; d.length=0
    }),
    transfer(storage,render) {
      const text = storage.getItem(transferKey)
      if (text === null) return
      replace(model.fromWorkbench(text,assembly))
      render()
      storage.removeItem(transferKey)
    },
    step(count) {
      if (!world) reset()
      return world.step(count)
    },
    add(type) {
      return edit(s => {
        const id = unique(s.parts,'part')
        const dimensions = [[.1,.1,.1],[.4,.07,.08],[.14,.12,1]][type]
        s.parts.push({id,dimensions,mass:type===2?0:1,position:[0,0,dimensions[2]/2],rotation:[0,0,0]})
        return id
      })
    },
    deletePart(id) {
      edit((s,d) => {
        s.parts = s.parts.filter(p => p.id!==id)
        s.links = s.links.filter(l => l.a!==id && l.b!==id)
        removeJoints(s,d,j => j.a===id || j.b===id)
      })
    },
    weld(a,b) {
      return edit(s => {
        endpoints(s,a,b)
        return s.links.push({a,b})-1
      })
    },
    revolute(a,b) {
      return edit((s,d) => addRevolute(s,d,a,b))
    },
    convert(index) {
      return edit((s,d) => {
        const [{a,b}] = s.links.splice(index,1)
        return addRevolute(s,d,a,b)
      })
    },
    joint(id,anchor,axis,drive) {
      edit((s,d) => {
        const j = s.joints.find(item => item.id===id)
        Object.assign(j,{anchor,axis,speed:0,maxTorque:0})
        const current = d.find(item => item.id===id)
        if (current) Object.assign(current,drive,{id})
        else d.push({...drive,id})
      })
    },
    deleteJoint(id) {
      edit((s,d) => removeJoints(s,d,j => j.id===id))
    }
  }
}

export function programRobot(design,sensors,storage,navigate) {
  const payload = {schema:'aura-controller-transfer-v1',design,sensors:sensors ?? []}
  storage.setItem('aura:controller:transfer:v1',JSON.stringify(payload))
  navigate('./controller.html')
}

export function mount(doc,model,engine,{viewport,quaternion},assembly,clock=window,instruments) {
  const app = controller(model,engine,assembly)
  const el = id => doc.getElementById(id)
  const show = (id,value) => { el(id).textContent = value }
  const value = id => el(id).value
  const number = id => {
    const n = el(id).valueAsNumber
    if (!Number.isFinite(n)) throw Error('Enter a finite number for '+id)
    return n
  }
  const worldForm = el('world')
  const camera = viewport(el('scene'))
  let project, snapshot, running=false, frame, last, remainder=0
  const axes = ['X','Y','Z']
  const vector = key => axes.map(axis => number(key+axis))
  function fields(parent,labels) {
    for (const [key,title] of Object.entries(labels)) {
      const group = doc.createElement('fieldset')
      const legend = doc.createElement('legend')
      legend.textContent = title
      const row = doc.createElement('div')
      row.className = 'triple'
      for (const axis of axes) {
        const label = doc.createElement('label')
        label.textContent = axis
        const input = doc.createElement('input')
        Object.assign(input,{id:key+axis,type:'number',step:'any',required:true})
        label.append(input)
        row.append(label)
      }
      group.append(legend,row)
      el(parent).append(group)
    }
  }
  fields('geometry',{position:'Position (m)',rotation:'Euler XYZ (rad)',dimensions:'Dimensions (m)'})
  fields('pivot',{anchor:'World anchor (m)',axis:'World axis'})
  el('maxSpeed').max = limit
  function fill(item,keys) {
    for (const key of keys) axes.forEach((axis,i) => { el(key+axis).value=item[key][i] })
  }
  function options(id,items,preferred=value(id)) {
    const select = el(id)
    select.replaceChildren()
    for (const [key,title] of items) {
      const option = doc.createElement('option')
      option.value = key
      option.textContent = title
      select.append(option)
    }
    if (items.some(([key]) => String(key)===preferred)) select.value=preferred
    select.disabled = !items.length
  }
  function draw() {
    const parts = snapshot?.parts ?? project.spec.parts.map(p => ({...p,orientation:quaternion(p.rotation)}))
    camera.draw(parts,value('part') || null)
  }
  function selectPart() {
    const p = project.spec.parts.find(p => p.id===value('part'))
    el('body').hidden = !p
    if (p) {
      fill(p,['position','rotation','dimensions'])
      el('mass').value=p.mass
    }
    draw()
  }
  function units() {
    const position = value('mode')==='position'
    show('units',position?'Target (rad)':'Target (rad/s)')
    const target = el('target')
    target.disabled = value('mode')==='off'
    target.max = position?Math.PI:limit
    target.min = -target.max
  }
  function selectJoint() {
    const j = project.spec.joints.find(j => j.id===value('joint'))
    el('hinge').hidden = !j
    if (!j) return
    fill(j,['anchor','axis'])
    const drive = project.drives.find(d => d.id===j.id) ?? driveFor(j.id)
    for (const k of ['mode','target','maxSpeed','maxTorque']) el(k).value=drive[k]
    units()
  }
  const fmt = (n,digits=4) => Number.isFinite(n)?n.toFixed(digits):'—'
  function render(s) {
    snapshot=s
    if (s) instruments?.sample(s)
    draw()
    show('time',s?fmt(s.time)+' s':'—')
    const total = s?.totalEnergy ?? s?.energy?.total ?? (typeof s?.energy==='number'?s.energy:null)
    const kinetic = s?.kineticEnergy ?? s?.energy?.kinetic ?? s?.kinetic
    const contacts = s?.contacts?.length ?? s?.contactCount ?? s?.contacts
    show('energy',s ? (total==null?'Kinetic energy ':'Energy ')+fmt(total ?? kinetic)+' J · Contacts '+fmt(contacts,0) : 'Draft only')
    const rows = el('readings')
    rows.replaceChildren()
    for (const j of s?.joints ?? []) {
      const row = rows.insertRow()
      for (const n of [j.id,fmt(j.angle),fmt(j.angularSpeed ?? j.speed ?? j.angularVelocity ?? j.rate),fmt(j.motorTorque),fmt(j.anchorError*1000,6)])
        row.insertCell().textContent=n
    }
  }
  function pause() {
    if (running) clock.cancelAnimationFrame(frame)
    running=false
    show('run','Run')
    show('state',snapshot?'Paused':'Draft')
    el('step').disabled=false
  }
  function reset() {
    pause()
    remainder=0
    show('problem','')
    instruments?.reset()
    try {
      render(app.reset())
      show('state','Ready')
    } catch (error) {
      render(null)
      show('state','Draft')
      show('problem','Cannot simulate · '+error.message)
    }
  }
  function refresh(part,joint,link,replace=false) {
    project=app.project
    instruments?.setDesign(project.spec,replace)
    const {parts,links,joints}=project.spec
    if (worldForm && project.spec.gravity) {
      fill(project.spec,['gravity'])
      for (const key of ['friction','restitution']) el(key).value=project.spec[key]
    }
    const names=parts.map(p => [p.id,p.id])
    options('part',names,part)
    options('a',names)
    options('b',names)
    if (value('a')===value('b') && parts.length>1) el('b').selectedIndex=el('a').selectedIndex?0:1
    options('link',links.map(({a,b},i) => [String(i),a+' ↔ '+b]),link)
    options('joint',joints.map(({id,a,b}) => [id,id+' · '+a+' → '+b]),joint)
    el('revolute').disabled=el('weld').disabled=parts.length<2
    el('convert').disabled=el('unlink').disabled=!links.length
    reset()
    selectPart()
    selectJoint()
  }
  function attempt(action) {
    show('notice','')
    try { action() }
    catch (error) { show('notice',error.message) }
  }
  function change(id,action,selection) {
    const node=el(id)
    node[node.tagName==='FORM'?'onsubmit':'onclick']=event => {
      event.preventDefault()
      attempt(() => {
        const result=action()
        refresh(selection==='part'?result:undefined,selection==='joint'?result:undefined,
          selection==='link'?String(result):undefined,id==='demo'||id==='empty')
      })
    }
  }
  el('part').onchange=selectPart
  el('joint').onchange=selectJoint
  el('mode').onchange=units
  if (worldForm) change('world',() => app.edit(spec => {
    const gravity=vector('gravity')
    const friction=number('friction')
    const restitution=number('restitution')
    if (gravity.some(n => Math.abs(n)>1000)) throw Error('Gravity must be within ±1000 m/s² per axis.')
    if ([friction,restitution].some(n => n<0 || n>1)) throw Error('Friction and restitution must be between 0 and 1.')
    Object.assign(spec,{gravity,friction,restitution})
  }))
  change('empty',app.empty)
  change('demo',app.demo)
  change('add',() => app.add(el('shape').selectedIndex),'part')
  change('delete',() => app.deletePart(value('part')))
  change('body',() => app.edit(s => {
    const part=s.parts.find(p => p.id===value('part'))
    Object.assign(part,{mass:number('mass'),position:vector('position'),
      dimensions:vector('dimensions'),rotation:vector('rotation')})
  }))
  change('weld',() => app.weld(value('a'),value('b')),'link')
  change('revolute',() => app.revolute(value('a'),value('b')),'joint')
  change('unlink',() => app.edit(s => s.links.splice(Number(value('link')),1)))
  change('convert',() => app.convert(Number(value('link'))),'joint')
  change('remove',() => app.deleteJoint(value('joint')))
  change('hinge',() => app.joint(value('joint'),vector('anchor'),vector('axis'),{
    mode:value('mode'),target:value('mode')==='off'?0:number('target'),
    maxTorque:number('maxTorque'),maxSpeed:number('maxSpeed')
  }))
  function advance(count) {
    try { render(app.step(count)) }
    catch (error) {
      pause()
      show('problem','Simulation stopped · '+error.message)
    }
  }
  function animate(now) {
    if (!running) return
    remainder+=Math.min(24,Math.max(0,(now-last)/(1000*DT)))
    last=now
    const count=Math.floor(remainder+1e-9)
    remainder-=count
    if (count) advance(count)
    if (running) frame=clock.requestAnimationFrame(animate)
  }
  el('run').onclick=() => {
    if (running) return pause()
    if (!snapshot) reset()
    if (!snapshot || doc.hidden) return
    running=true
    last=clock.performance.now()
    show('run','Pause')
    show('state','Running')
    el('step').disabled=true
    frame=clock.requestAnimationFrame(animate)
  }
  el('step').onclick=() => advance(1)
  el('reset').onclick=reset
  doc.addEventListener('visibilitychange',() => { if (doc.hidden) pause() })
  el('home').onclick=camera.reset
  el('near').onclick=() => camera.magnify(1.25)
  el('far').onclick=() => camera.magnify(.8)
  el('open').onclick=() => el('file').click()
  const replaced=()=>refresh(undefined,undefined,undefined,true)
  el('file').onchange=async () => {
    const file=el('file').files[0]
    if (!file) return
    el('file').value=''
    try {
      const text=await file.text()
      attempt(() => { app.read(text); replaced() })
    } catch (error) { show('notice',error.message) }
  }
  const program=el('program')
  if (program) program.onclick=() => attempt(() => {
    pause()
    programRobot(app.project,instruments?.sensors,clock.sessionStorage,url => clock.location.assign(url))
  })
  el('save').onclick=() => attempt(() => {
    const link=doc.createElement('a')
    link.download='articulation.json'
    link.href=URL.createObjectURL(new Blob([app.save()],{type:'application/json'}))
    link.click()
    clock.setTimeout(() => URL.revokeObjectURL(link.href),1000)
  })
  refresh()
  attempt(() => app.transfer(clock.sessionStorage,replaced))
}

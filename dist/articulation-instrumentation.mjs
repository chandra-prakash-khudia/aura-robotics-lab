const limit = 16
const target = s => s.type==='encoder' ? s.joint : s.part
function attached(spec,s) {
  return (s.type==='encoder' ? spec.joints : spec.parts).some(x=>x.id===target(s))
}

export function instrumentation(createSensorRig) {
  let spec, sensors=[], rig, last, result
  function build(items) {
    if (items.length>limit) throw Error('Maximum 16 instruments.')
    if (new Set(items.map(s=>s.id)).size!==items.length) throw Error('Duplicate sensor ID.')
    if (items.some(s=>!attached(spec,s))) throw Error('Select an existing part or joint.')
    return items.length ? createSensorRig({gravity:spec.gravity,sensors:structuredClone(items),seed:1}) : undefined
  }
  function configure(items) {
    const next=build(items)
    sensors=items
    rig=next
    const current=last
    last=result=undefined
    if (current) sample(current)
  }
  function reset() {
    last=result=undefined
    rig?.reset()
  }
  function sample(state) {
    if (!Number.isFinite(state?.time)) return
    if (last && state.time===last.time) return result
    if (last && state.time<last.time) reset()
    result=undefined
    result=rig?.sample(state)
    last=state
    return result
  }
  return {
    get sensors(){return structuredClone(sensors)},
    get result(){return result},
    setDesign(design,replace=false) {
      spec=design
      const removed=sensors.filter(s=>replace || !attached(spec,s))
      last=result=rig=undefined
      configure(sensors.filter(s=>!removed.includes(s)))
      return removed
    },
    add(sensor){configure([...sensors,structuredClone(sensor)])},
    remove(id){configure(sensors.filter(s=>s.id!==id))},
    reset,sample
  }
}

const fmt=n=>Number.isFinite(n)?n.toFixed(4):'—'
function reading(r) {
  if (!r) return 'Awaiting simulation'
  if (r.type==='range') {
    if (r.distance===null) return 'No hit'
    const label=r.hitKind==='floor'?'ground':r.hitKind==='part'?'part: '+r.hit:r.hit
    return fmt(r.distance)+' m · '+label
  }
  if (r.type==='encoder') return fmt(r.angle)+' rad · '+fmt(r.speed)+' rad/s'
  return r.angularVelocity.map(fmt).join(', ')+' rad/s · '+
    (r.acceleration ? r.acceleration.map(fmt).join(', ')+' m/s²':'Awaiting acceleration')
}

export function mountInstrumentation(doc,createSensorRig) {
  const api=instrumentation(createSensorRig)
  const get=id=>doc.getElementById(id)
  const type=get('instrumentType'), mount=get('attachment'), list=get('instruments')
  const error=get('instrumentError')
  let spec, sequence=1, outputs=new Map()
  function field(label,name,value,min) {
    const wrapper=doc.createElement('label'), input=doc.createElement('input')
    wrapper.textContent=label
    Object.assign(input,{type:'number',step:'any',required:true,value})
    if (min!==undefined) input.min=min
    wrapper.append(input)
    get(name).append(wrapper)
    return ()=>{
      if (!Number.isFinite(input.valueAsNumber)) throw Error('Enter a finite '+label)
      return input.valueAsNumber
    }
  }
  function vector(name,start) {
    const fields=['X','Y','Z'].map((axis,i)=>field(axis,name,start[i]))
    return ()=>fields.map(read=>read())
  }
  const offset=vector('offsetFields',[0,0,0]), axis=vector('directionFields',[0,0,-1])
  const range=field('Maximum range (m)','rangeFields',5,0)
  const noise=field('Distance noise (m)','rangeFields',0,0)
  const gyro=field('Gyroscope (rad/s)','imuFields',0,0)
  const accel=field('Acceleration (m/s²)','imuFields',0,0)
  const angle=field('Angle (rad)','encoderFields',0,0)
  const speed=field('Speed (rad/s)','encoderFields',0,0)
  function controls() {
    const joint=type.value==='encoder'
    const items=joint?spec.joints:spec.parts
    const selected=mount.value
    get('attachmentLabel').textContent=joint?'Joint':'Part'
    mount.replaceChildren()
    for (const {id} of items) {
      const option=doc.createElement('option')
      option.value=option.textContent=id
      mount.append(option)
    }
    if (new Set(items.map(s=>s.id)).size!==items.length) throw Error('Duplicate sensor ID.')
    if (items.some(x=>x.id===selected)) mount.value=selected
    mount.disabled=!items.length
    for (const name of ['offset','range','imu','encoder']) {
      const group=get(name+'Group')
      group.hidden=group.disabled=name==='offset'?joint:name!==type.value
    }
    get('attach').disabled=!items.length || outputs.size>=limit
    get('attach').textContent='Add sensor ('+outputs.size+'/'+limit+')'
  }
  function update() {
    for (const [id,out] of outputs) out.textContent=reading(api.result?.readings.find(r=>r.id===id))
  }
  function rebuild() {
    outputs.clear()
    list.replaceChildren()
    for (const s of api.sensors) {
      const row=doc.createElement('div'), title=doc.createElement('b')
      const out=doc.createElement('span'), button=doc.createElement('button')
      title.textContent=s.id+' · '+s.type+' · '+target(s)
      button.textContent='Remove'
      button.setAttribute('aria-label','Remove '+s.id)
      button.onclick=()=>change(()=>api.remove(s.id))
      row.append(title,button,out)
      list.append(row)
      outputs.set(s.id,out)
    }
    controls()
    update()
  }
  function change(action) {
    failed=false
    error.textContent=''
    try { action() }
    catch (e) { error.textContent=e.message }
    rebuild()
  }
  type.onchange=controls
  get('instrumentForm').onsubmit=event=>{
    event.preventDefault()
    change(()=>{
      const s={id:'sensor'+sequence,type:type.value}
      if (s.type==='encoder') api.add({...s,joint:mount.value,angleNoiseStd:angle(),speedNoiseStd:speed()})
      else {
        Object.assign(s,{part:mount.value,offset:offset()})
        if (s.type==='imu') api.add({...s,gyroNoiseStd:gyro(),accelNoiseStd:accel()})
        else {
          const direction=axis(), length=Math.hypot(...direction)
          if (!length || !Number.isFinite(length)) throw Error('Enter a nonzero direction.')
          if (range()<=0) throw Error('Enter a positive range.')
          api.add({...s,axis:direction.map(x=>x/length),maxRange:range(),noiseStd:noise()})
        }
      }
      sequence++
    })
  }
  let failed=false
  return {
    get sensors(){return api.sensors},
    setDesign(design,replace) {
      spec=design
      change(()=>{
        const removed=api.setDesign(spec,replace)
        get('instrumentNotice').textContent=removed.length?'Removed '+removed.map(s=>s.id+' ('+target(s)+')').join(', '):''
      })
    },
    reset(){failed=false; error.textContent=''; api.reset(); update()},
    sample(state) {
      if (failed) return
      try {api.sample(state); update()}
      catch (e) {
        failed=true
        for (const out of outputs.values()) out.textContent='Unavailable'
        error.textContent=e.message
      }
    }
  }
}

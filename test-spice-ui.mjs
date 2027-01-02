import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {example, component, serialize, project, connections, plotPoints, devices} from './dist/spice-app.mjs'

test('project labels survive JSON round trip and never reach ngspice', () => {
  const data = project(example('divider'))
  data.labels[0] = 'battery'
  const loaded = project(JSON.parse(JSON.stringify(data)))
  assert.deepEqual(loaded,data)
  assert.deepEqual(JSON.parse(serialize(loaded.circuit)), {
    analysis:{kind:'op'}, components:[
      {type:'V',p:'supply',n:'0',volts:5},
      {type:'R',p:'supply',n:'mid',ohms:10000},
      {type:'R',p:'mid',n:'0',ohms:10000}
    ]
  })
  assert.deepEqual(connections(loaded.circuit,loaded.labels).get('supply'),['battery.P','R2.P'])
  loaded.labels[1] = 'battery'
  assert.throws(() => project(loaded))
})

test('example circuits and palette match adapter fields', () => {
  for (const [name,type] of Object.entries({divider:'R',rc:'C',mos:'M',diode:'D'})) {
    const spec = JSON.parse(serialize(example(name)))
    assert.equal(spec.components.at(-1).type,type)
    assert.equal(spec.analysis.kind,name === 'rc' ? 'tran' : 'op')
  }
  assert.deepEqual(Object.keys(component('M')),['type','d','g','s','b','vto','kp','lambda'])
  assert.deepEqual(Object.keys(component('D')),['type','p','n','is','n_factor','rs'])
  for (const type of ['V','R','L','C','D','M']) {
    const spec = example('divider')
    const part = component(type)
    spec.components.push(part)
    for (const [key,[value,min,max]] of Object.entries(devices[type][1])) {
      for (const v of [min,max]) {
        part[key] = v
        serialize(spec)
      }
      for (const v of [min-1,max+1,NaN,Infinity,'1']) {
        part[key] = v
        assert.throws(() => serialize(spec))
      }
      part[key] = value
    }
  }
})

test('reject unsafe fields, nodes and intervals', () => {
  for (const mutate of [
    s => s.path = 'x', s => s.components[0].p = 'x\n.end',
    s => s.components[0].p = '0', s => s.analysis.step = 1e-9,
    s => s.components = [], s => s.components = Array(65).fill(component('R')),
    s => s.components = [component('R','a','b')],
    s => s.components = Array.from({length:33},(_,i) => component('R','n'+i))
  ]) {
    const spec = example('rc')
    mutate(spec)
    assert.throws(() => serialize(spec))
  }
})

test('canvas coordinates preserve adaptive spacing and constant traces', () => {
  assert.deepEqual(plotPoints([1,2,5],[3,3,3]).points,[[0,.5],[.25,.5],[1,.5]])
})

test('workspace controls and local assets', () => {
  const html = readFileSync(new URL('./dist/spice.html',import.meta.url),'utf8')
  const js = readFileSync(new URL('./dist/spice-app.mjs',import.meta.url),'utf8')
  for (const [,id] of js.matchAll(/\$\('([a-zA-Z]+)'\)/g)) assert.ok(html.includes('id="'+id+'"'),id)
  for (const token of ['<canvas','<table','index.html','spice-app.mjs','spice.css','Generic','Run ngspice'])
    assert.ok(html.includes(token),token)
  assert.doesNotMatch(html+js,/https?:\/\/|<svg|innerHTML/)
  assert.ok(js.includes("fetch('/api/spice'"))
})

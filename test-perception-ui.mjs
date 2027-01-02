import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {dependencies,initial,inspect,lab,paint,pixel} from './dist/perception-app.mjs'

const frame = {
  width:2,height:2,time:0,fx:1,fy:1,cx:1,cy:1,
  hitIds:[null,'arm','@ground','arm'], depthM:[null,.4,1,.8],
  rangeM:[null,.49,1.225,.98], points:[null,[.2,-.2,.4],[-.5,.5,1],[.4,.4,.8]]
}

test('both rasters use the same top-left pixels and distinguish misses', () => {
  function surface() {
    return {pixels:[],fillRect(x,y,w,h) {
      assert.deepEqual([w,h],[1,1])
      this.pixels[y*2+x] = this.fillStyle
    }}
  }
  const depth = surface(), mask = surface()
  const colors = paint(depth,mask,frame,1,['arm'])
  assert.deepEqual(mask.pixels,frame.hitIds.map(id => colors.get(id)))
  assert.equal(new Set(mask.pixels).size,3)
  assert.equal(new Set(depth.pixels).size,4)
  assert.equal(depth.pixels[0],colors.get(null))
  assert.equal(depth.pixels[2],'rgb(83,40,142)')
})

test('inspect slant and axial distances and reject letterbox margins', () => {
  const at = (x,y) => pixel(frame,{left:10,top:25,width:200,height:100},x,y)
  assert.equal(at(59,25),null)
  assert.equal(at(160,25),null)
  assert.equal(at(110,75),3)
  assert.match(inspect(frame,at(60,25)),/No hit/)
  assert.match(inspect(frame,at(111,26)),/0.4900.*0.4000.*arm/)
  assert.match(inspect(frame,at(109,124)),/@ground/)
})

test('simulation lifecycle, atomic imports, camera edits and frame export', () => {
  const assemblyModule = {}, createMechanicalWorld = () => {}
  const calls = []
  const engine = lab({
    assemblyModule,createMechanicalWorld,DT:1/240,
    demoProject: () => ({id:'pedestal'}),
    readProject(text,module) {
      assert.equal(module,assemblyModule)
      return JSON.parse(text)
    },
    createSimulation(project,factory) {
      assert.equal(factory,createMechanicalWorld)
      if (!project.id) throw Error('design')
      let time = 0
      const snapshot = () => ({time,parts:[{id:project.id},{id:'arm'}]})
      return {world:{snapshot,step(n) {
        calls.push(n)
        time += n/240
        return snapshot()
      }}}
    },
    captureDepth(snapshot,config) {
      assert.ok(snapshot.parts.some(p => p.id === config.part))
      if (config.part === 'bad' || config.width > 96) throw Error('camera')
      return {...frame,time:snapshot.time}
    }
  })
  assert.deepEqual(engine.load().config,{...initial,part:'pedestal'})
  const imported = engine.load('{"id":"base"}')
  assert.equal(imported.config.part,'base')
  const config = {...initial,part:'arm'}
  engine.apply(config)
  engine.step()
  const saved = engine.json()
  assert.deepEqual(JSON.parse(saved),{config,frame:{...frame,time:.1}})
  assert.throws(() => engine.load('{'),SyntaxError)
  assert.throws(() => engine.load('{}'),/design/)
  assert.throws(() => engine.load('{"id":"bad"}'),/camera/)
  assert.throws(() => engine.apply({...config,width:97}),/camera/)
  assert.equal(engine.json(),saved)
  assert.equal(engine.step().frame.time,.2)
  assert.deepEqual(calls,[24,24])
  assert.equal(engine.reset().frame.time,0)
  assert.deepEqual(JSON.parse(engine.json()).config,config)
})

test('markup provides controls, two canvases and local module wiring', () => {
  const html = readFileSync(new URL('./dist/perception.html',import.meta.url),'utf8')
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1])
  assert.equal(ids.length,new Set(ids).size)
  for (const id of ['run','step','reset','demo','import','file','export','probe','calibration','camera','vectors'])
    assert.ok(ids.includes(id),id)
  assert.deepEqual([...html.matchAll(/<canvas id="(.*?)"/g)].map(m => m[1]),['depth','mask'])
  for (const name of ['width','height','verticalFovDeg','maxRange','part'])
    assert.ok(html.includes(`name="${name}"`))
  assert.ok(html.includes('<a href="./workbench.html">Workbench ↗</a>'))
  assert.match(html,/type="module" src="\.\/perception-app.mjs"/)
  assert.doesNotMatch(html,/https?:\/\//)
})

test('real demo observes another part and advances 100 ms', async () => {
  const engine = lab(await dependencies())
  const {frame,config,parts} = engine.load()
  assert.ok(frame.hitIds.some(id => parts.includes(id) && id !== config.part))
  assert.equal(frame.points.length,config.width*config.height)
  assert.ok(Math.abs(engine.step().frame.time-frame.time-.1)<1e-9)
})

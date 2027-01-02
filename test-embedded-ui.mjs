import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {presets, createLab, checkInputs, adcCode} from './dist/embedded-app.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')
const html = await read('./dist/embedded.html')
const js = await read('./dist/embedded-app.mjs')
const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1])
assert.equal(new Set(ids).size, ids.length)
for (const [,id] of js.matchAll(/el\('([a-z]+)'\)/g)) assert.ok(ids.includes(id), id)
for (const key of Object.keys(presets)) assert.ok(html.includes('value="'+key+'"'))
assert.ok(html.includes('<a href="./workbench.html">Workbench</a>'))
assert.ok(html.includes('<a href="./index.html">Home</a>'))
assert.doesNotMatch(html, /href="\.\.\//)
assert.ok(html.includes('<link rel="stylesheet" href="./embedded.css">'))
assert.ok(html.includes('<script type="module" src="./embedded-app.mjs"></script>'))
assert.match(html, /<textarea id="source"/)
assert.match(js, /import\('\.\/virtual-mcu\.mjs'\)/)
assert.doesNotMatch(js, /\beval\s*\(|new Function|https?:\/\//)
assert.match(js, /window\.addEventListener\('pagehide', pause\)/)
assert.match(js, /await selected\.text\(\)\s+lab\.validate\(text\)\s+edit\(text\)/)

assert.equal(adcCode(0),0)
assert.equal(adcCode(3.3),1023)
for (let lower=0; lower<1023; lower++) {
  const half = (lower+.5)/310
  const delta = half * Number.EPSILON
  assert.equal(adcCode(half-delta),lower)
  assert.equal(adcCode(half),lower+1)
  assert.equal(adcCode(half+delta),lower+1)
}

// Follow one preset loop up to each wait, keeping register and pin state.
function cycles({schema,instructions}) {
  assert.equal(schema,'aura-mcu-v1')
  assert.ok(instructions.length && instructions.length <= 256)
  for (const ins of instructions) {
    if ('target' in ins) assert.ok(instructions[ins.target])
  }
  let pc = 0, pin, output
  const regs = Array(8).fill(0)
  return adc => {
    for (let n=0; n<64; n++) {
      const ins = instructions[pc++]
      const {op,reg,value,target} = ins
      switch (op) {
        case 'pinMode': assert.equal(ins.mode,'output'); pin=ins.pin; break
        case 'set': regs[reg]=value; break
        case 'analogRead': assert.equal(ins.channel,0); regs[reg]=adc; break
        case 'iflt': if (regs[reg]<value) pc=target; break
        case 'ifgt': if (regs[reg]>value) pc=target; break
        case 'jump': pc=target; break
        case 'serial': assert.ok(Number.isInteger(regs[reg])); break
        case 'pwmWrite':
        case 'digitalWrite':
          assert.equal(ins.pin,pin)
          assert.equal(op,pin===3?'pwmWrite':'digitalWrite')
          output=regs[reg]
          break
        case 'wait': return [pin,output,ins.ms]
        default: assert.fail(op)
      }
    }
    assert.fail('Preset did not yield')
  }
}
const blink = cycles(presets.blink)
assert.deepEqual([blink(),blink(),blink()], [[7,1,250],[7,0,250],[7,1,250]])
const knob = cycles(presets.knob)
assert.deepEqual([0,340,341,681,682,1023].map(knob), [32,32,128,128,240,240].map(x=>[3,x,20]))
const hysteresis = cycles(presets.hysteresis)
assert.deepEqual([500,700,701,500,350,349,500].map(hysteresis), [0,0,1,1,1,0,0].map(x=>[7,x,20]))

let stopAt = Infinity
let terminal = 'fault'
const lab = createLab(program => {
  assert.deepEqual(program,presets.blink)
  let timeMs=0
  const registers = [0]
  const snapshot = () => ({timeMs,status:timeMs>=stopAt?terminal:'ready',registers,
    serial:timeMs ? [{timeMs:timeMs-1,value:registers[0]}] : []})
  return {snapshot,step(inputs){ checkInputs(inputs); timeMs++; registers[0]++; return snapshot() }}
})
const source = JSON.stringify(presets.blink)
const inputs = {digital:Array(8).fill(false),analog:[0,1,2,3.3]}
const initial = lab.apply(source)
assert.equal(initial.timeMs,0)
initial.status = 'halted'
initial.registers[0] = 99
for (const analog of [[0,1,2], [0,0,0,NaN],[0,0,0,3.31],[-1,0,0,0],Array(4)]) {
  assert.throws(()=>lab.advance({...inputs,analog},100))
}
assert.throws(()=>lab.advance({...inputs,digital:Array(8).fill(1)},1))
for (const n of [0,101,Infinity,1.5]) assert.throws(()=>lab.advance(inputs,n))
const first = lab.advance(inputs,1)
assert.equal(first.timeMs,1)
assert.equal(first.registers[0],1)
first.status = 'fault'
first.registers[0] = 99
first.serial[0].value = 99
const exported = lab.trace()
assert.equal(exported.frames[0].registers[0],1)
assert.equal(exported.frames[0].serial[0].value,1)
const original = structuredClone(exported)
exported.program.instructions.length = 0
exported.frames[0].registers[0] = 88
exported.frames[0].serial[0].value = 88
exported.frames[0].inputs.analog[0] = 3
exported.frames.length = 0
assert.throws(()=>lab.apply('{'))
assert.throws(()=>lab.apply('{}'))
assert.throws(()=>lab.apply({toString:()=>source}),TypeError)
assert.throws(()=>lab.validate('{}'))
assert.deepEqual(lab.trace(),original)
for (let i=0;i<5;i++) lab.advance(inputs,100)
inputs.digital[0]=true
const frames=lab.trace().frames
assert.equal(frames.length,500)
assert.equal(frames[0].timeMs,2)
assert.equal(frames[0].registers[0],2)
assert.equal(frames.at(-1).inputs.digital[0],false)
for (terminal of ['fault','halted']) {
  stopAt=3
  assert.equal(lab.reset().timeMs,0)
  assert.equal(lab.trace().frames.length,0)
  const end = lab.advance(inputs,100)
  assert.equal(end.status,terminal)
  end.status = 'ready'
  end.registers[0] = 99
  const stillStopped = lab.advance(inputs,1)
  assert.equal(stillStopped.timeMs,3)
  assert.equal(stillStopped.registers[0],3)
}
console.log('Embedded UI helpers, presets and markup passed')

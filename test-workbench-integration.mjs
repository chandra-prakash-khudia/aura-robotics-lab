import assert from 'node:assert/strict';
import {analyzeAssembly,validateAssembly,serializeAssembly,deserializeAssembly} from './dist/assembly.mjs';
import {createPowerLab} from './dist/power.mjs';
const chain = {
  schema:'aura-workbench-v1',
  parts:[
    {id:'battery',type:'pack-3s',x:0,y:0,angle:0},
    {id:'driver',type:'driver',x:1,y:0,angle:0},
    {id:'motor',type:'dc-motor',x:2,y:0,angle:0}
  ],
  connections:[
    {id:'c1',a:{part:'battery',port:'out'},b:{part:'driver',port:'power'}},
    {id:'c2',a:{part:'driver',port:'out'},b:{part:'motor',port:'power'}}
  ]
};
const build=deserializeAssembly(serializeAssembly(validateAssembly(chain)));
const result=analyzeAssembly(build);
assert.equal(result.powerChains.length,1);
const {config,stallCurrent,busVoltage}=result.powerChains[0];
const lab=createPowerLab(config);
lab.setDuty(1);
const s=lab.snapshot();
assert.ok(Math.abs(s.motorCurrent-stallCurrent)<1e-9);
assert.ok(Math.abs(s.busVoltage-busVoltage)<1e-9);
for(let i=0;i<240;i++)lab.step();
assert.ok(lab.snapshot().energyWh>0);
console.log('Assembly-to-power handoff passed: stall current and bus sag agree');

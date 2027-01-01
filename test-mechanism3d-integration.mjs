import assert from 'node:assert/strict';
import * as assembly from './dist/assembly.mjs';
import * as physics from './dist/mechanism3d.mjs';
import {readProject,lab,saveProject} from './dist/mechanism3d-app.mjs';

const source = {
  schema:'aura-workbench-v1',
  parts:[
    {id:'a',type:'chassis',x:0,y:0,angle:0},
    {id:'b',type:'arduino',x:.055,y:.025,angle:.3},
    {id:'c',type:'rgb',x:.03,y:-.06,angle:.2}
  ],
  connections:[
    {id:'m1',a:{part:'a',port:'joint2'},b:{part:'b',port:'mount'}},
    {id:'m2',a:{part:'a',port:'mount'},b:{part:'c',port:'mount'}}
  ]
};
const design = readProject(assembly.serializeAssembly(source),assembly);
assert.equal(design.links.length,2);
assert.deepEqual(readProject(saveProject(design),assembly),design);
const sim = lab(physics);
sim.load(design);
const initial = sim.state;
assert.equal(initial.bodies.length,1);
assert.ok(Math.abs(initial.bodies[0].mass-assembly.analyzeAssembly(source).totalMass)<1e-12);
sim.kick('c',[.02,0,.12]);
sim.play();
for(let i=0;i<20;i++)sim.advance(.05);
sim.pause();
assert.ok(sim.state.time>.99&&Number.isFinite(sim.state.energy.total));
sim.reset();
assert.deepEqual(sim.state,initial);
console.log('Real workbench -> 3D solver integration PASS');

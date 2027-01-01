// Release QA. The original candidate was exercised only against an in-memory
// transcription of the supplied engine. Release integration remains unverified.
// test-arm-rate.mjs covers extreme angular rates separately.
import assert from 'node:assert/strict';
import {createMechanicalWorld} from './dist/mechanism3d.mjs';

const part = (id,mass,dimensions,position) => ({id,mass,dimensions,position,rotation:[0,0,0]});
const joint = (id,a,b,anchor) => ({id,a,b,anchor,axis:[0,1,0],speed:0,maxTorque:0});
function lab(upper=1, forearm=1) {
  return {
    gravity:[0,0,-9.80665], friction:.5, restitution:.03, collisions:true, links:[],
    parts:[
      part('pedestal',0,[.14,.12,1],[0,-.1,.5]),
      part('upper',upper,[.4,.07,.08],[.2,0,.95]),
      part('forearm',forearm,[.4,.07,.08],[.6,.08,.95])
    ],
    joints:[
      joint('shoulder','pedestal','upper',[0,-.0375,.95]),
      joint('elbow','upper','forearm',[.4,.04,.95])
    ]
  };
}

function near(actual,expected,tolerance,label) {
  assert.ok(Math.abs(actual-expected)<=tolerance, `${label}: got ${actual}, expected ${expected} ± ${tolerance}`);
}

// Transform each material anchor independently using the part rotation matrix.
// All fixtures start with identity orientations and have no welds.
function endpoint(spec,state,id,anchor) {
  const initial = spec.parts.find(p => p.id===id);
  const pose = state.parts.find(p => p.id===id);
  const [a,b,c] = anchor.map((v,i) => v-initial.position[i]);
  const [x,y,z,w] = pose.orientation;
  const [X,Y,Z] = pose.position;
  return [
    X+(1-2*(y*y+z*z))*a+2*(x*y-z*w)*b+2*(x*z+y*w)*c,
    Y+2*(x*y+z*w)*a+(1-2*(x*x+z*z))*b+2*(y*z-x*w)*c,
    Z+2*(x*z-y*w)*a+2*(y*z+x*w)*b+(1-2*(x*x+y*y))*c
  ];
}

function run(spec,world,ticks,caps,label) {
  let peak = 0, state;
  for (let tick=1;tick<=ticks;tick++) {
    state = world.step();
    assert.ok(Number.isFinite(state.energy.total));
    for (const [i,{a,b,anchor,id}] of spec.joints.entries()) {
      const j = state.joints.find(row => row.id===id);
      const p = endpoint(spec,state,a,anchor), q = endpoint(spec,state,b,anchor);
      const gap = Math.hypot(...p.map((v,k) => v-q[k]));
      near(j.anchorError,gap,1e-10,id+' anchor readout');
      assert.ok(Math.abs(j.motorTorque)<=caps[i]+1e-8,id+' torque cap');
      assert.ok(Number.isFinite(j.angle) && Number.isFinite(j.speed));
      peak = Math.max(peak,gap);
    }
  }
  console.log(label, 'ticks',ticks,'final rad',state.joints.map(j=>j.angle),'peak gap mm',peak*1000);
  near(peak,0,.002,label+' peak gap (m)');
  return state;
}

function settle(spec,world,targets,caps,label,ticks=960) {
  spec.joints.forEach(({id},i) => world.setServo(id,targets[i],caps[i]));
  const state = run(spec,world,ticks,caps,label);
  let pitch = 0;
  state.joints.forEach((j,i) => {
    assert.equal(j.mode,'position');
    near(j.angle,targets[i],.08,j.id);
    near(j.speed,0,.02,j.id+' settled speed');
    pitch += j.angle;
    const {orientation:[x,y,z,w]} = state.parts.find(p => p.id===spec.joints[i].b);
    near(Math.abs(y*Math.sin(pitch/2)+w*Math.cos(pitch/2)),1,1e-7,j.id+' physical pitch');
  });
  return state;
}

const spec = lab(), world = createMechanicalWorld(spec);
const targets = [-50,70].map(v => v*Math.PI/180);
settle(spec,world,targets,[16,5],'lab');
const home = settle(spec,world,[0,0],[16,5],'home');
for (const j of spec.joints) world.setMotor(j.id,0,0);
const falling = run(spec,world,48,[0,0],'disabled');
assert.ok(falling.energy.potential < home.energy.potential-1);
assert.ok(falling.parts.find(p=>p.id==='forearm').position[2]<.85);

// The same arm can make full turns without the links touching the floor.
world.setMotor('shoulder',4,16);
world.setServo('elbow',0,5);
const winding = run(spec,world,720,[16,5],'velocity');
assert.equal(winding.joints[0].mode,'velocity');
assert.equal(winding.joints[0].targetAngle,null);
assert.ok(winding.joints[0].angle>2*Math.PI);
settle(spec,world,[0,0],[16,5],'unwind',2160);

for (const masses of [[.00999,.01],[1,100.01],[.01,1.001]]) {
  assert.throws(()=>createMechanicalWorld(lab(...masses)),/chain mass conditioning/);
}
for (const masses of [[.01,1],[100,1]]) {
  const chain = lab(...masses);
  chain.parts.push(part('hand',1,[.4,.07,.08],[1,.16,.95]));
  chain.joints.push(joint('wrist','forearm','hand',[.8,.12,.95]));
  settle(chain,createMechanicalWorld(chain),[...targets,-.3],[500,30,8],'three links '+masses);
}

for (const mass of [1,100]) {
  const supported = lab(mass,1);
  supported.parts.push(part('shelf',0,[.6,.07,.1],[.6,.08,.86]));
  const state = run(supported,createMechanicalWorld(supported),120,[0,0],'shelf upper kg '+mass);
  assert.ok(state.bodyContacts.some(c => [c.a,c.b].includes('shelf') && c.normalImpulse>0));
  // The heavy proximal link can tip the passive forearm. Log that response
  // separately since no static pose tolerance was specified for this load.
  if (mass===1) near(state.parts.find(p=>p.id==='forearm').position[2],.95,.001,'supported height');
}

// Coaxial cubes. For mass .01 kg, ||I^-1||F = 6 sqrt(3)/(.01 side²).
// The 1e6 cutoff lies between .0322 and .0323 m. Both anchors lie on
// the spin axis, so no centripetal correction or collision is required.
function rotors(side) {
  const s = lab();
  s.gravity = [0,0,0];
  for (let i=1;i<=2;i++) {
    s.parts[i].dimensions = [side,side,side];
    s.parts[i].mass = .01;
    s.parts[i].position = [0,(i-1)*.08,.95];
  }
  s.joints[1].anchor[0] = 0;
  return createMechanicalWorld(s);
}
assert.throws(()=>rotors(.0322),/chain inertia conditioning/);

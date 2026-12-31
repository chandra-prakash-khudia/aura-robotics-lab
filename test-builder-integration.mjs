import assert from 'node:assert/strict';
import {CATALOG, deriveBuild} from './dist/hardware.mjs';
import {QuadSimulation} from './dist/quad.mjs';

// Every symmetric catalog combination at both payload extremes must be
// accepted by the flight engine, with consistent hover feasibility.
let count = 0;
for (const frame of CATALOG.frame)
for (const rotor of CATALOG.rotor)
for (const battery of CATALOG.battery)
for (const controller of CATALOG.controller)
for (const payloadMass of [0, 5]) {
  const build = deriveBuild({
    frame: frame.id, rotors: Array(4).fill(rotor.id),
    battery: battery.id, controller: controller.id, payloadMass,
  });
  assert.ok(build.ready);
  const sim = new QuadSimulation(build.config);
  const hover = sim.hoverCommand();
  if (build.hoverCommand === null) assert.equal(hover, null);
  else assert.ok(Math.abs(hover - build.hoverCommand) < 1e-12);
  sim.setCommands(Array(4).fill(hover ?? 1));
  sim.step();
  assert.ok(sim.snapshot().position.every(Number.isFinite));
  count++;
}
console.log('Assembly-to-flight compatibility: ' + count + ' valid configurations pass');

import assert from 'node:assert/strict';
import {demoProject, createSimulation, writeProject, readProject} from './dist/articulation-project.mjs';
import {createMechanicalWorld} from './dist/mechanism3d.mjs';
import {captureDepth} from './dist/perception.mjs';

const camera = {
  part: 'pedestal', offset: [-0.12, 0.1, 0.45], forward: [1, 0, 0], up: [0, 0, 1],
  width: 33, height: 25, verticalFovDeg: 60, maxRange: 5
};
const wrist = {...camera, part: 'forearm', offset: [0, 0, 0], forward: [0, 0, -1], up: [1, 0, 0]};

function near(actual, expected) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8,
    `expected ${expected}, got ${actual}`);
}

function inspect(snapshot, config) {
  const frame = captureDepth(snapshot, config);
  const {width, height, depthM, rangeM, hitIds, points} = frame;
  assert.equal(width, config.width);
  assert.equal(height, config.height);
  near(frame.time, snapshot.time);
  for (const channel of [depthM, rangeM, hitIds, points]) {
    assert.equal(channel.length, width * height);
  }
  const mount = snapshot.bodies.find(body => body.partIds.includes(config.part));
  assert.ok(mount);
  const ids = new Set(snapshot.parts.map(part => part.id));
  for (let i = 0; i < hitIds.length; i++) {
    const id = hitIds[i];
    if (id === null) {
      assert.deepEqual([depthM[i], rangeM[i], points[i]], [null, null, null]);
      continue;
    }
    assert.ok(id === '@ground' || ids.has(id));
    assert.ok(!mount.partIds.includes(id));
    assert.equal(points[i].length, 3);
    assert.ok(points[i].every(Number.isFinite));
    assert.ok(depthM[i] > 0 && depthM[i] <= rangeM[i] + 1e-8);
    assert.ok(rangeM[i] <= config.maxRange + 1e-8);
    near(depthM[i], points[i][2]);
    near(rangeM[i], Math.hypot(...points[i]));
  }
  return frame;
}

function run(project) {
  const world = createSimulation(project, createMechanicalWorld);
  const start = world.snapshot();
  const initial = inspect(start, camera);
  assert.equal(initial.time, 0);
  assert.deepEqual(inspect(start, camera), initial);
  // The central ray starts at (-0.12, 0, 0.95) and meets the upper arm at x = 0.
  const center = (camera.width * camera.height - 1) / 2;
  assert.equal(initial.hitIds[center], 'upper');
  near(initial.depthM[center], 0.12);
  assert.ok(initial.hitIds.includes(null));

  const down = inspect(start, wrist);
  assert.ok(down.hitIds.includes('@ground'));
  const end = world.step(24);
  const fixed = inspect(end, camera);
  near(fixed.time, 0.1);
  const moving = inspect(end, wrist);
  const forearm = snapshot => snapshot.parts.find(part => part.id === wrist.part);
  // A horizontal translation alone need not change a view of flat ground.
  if (Math.abs(forearm(start).position[2] - forearm(end).position[2]) > 1e-6) {
    assert.notDeepEqual(moving.depthM, down.depthM);
  }
  return {initial, down, fixed, moving};
}

const design = demoProject();
const saved = writeProject(design);
assert.deepEqual(run(design), run(readProject(saved)));
console.log('Perception design round-trip and physics replay passed.');

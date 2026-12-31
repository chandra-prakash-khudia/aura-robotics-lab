import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { flightURL, instruments, mountingPlan } from "./dist/builder-render.mjs";

const read = name => readFileSync(new URL("./dist/" + name, import.meta.url), "utf8");
const html = read("builder.html");
const app = read("builder-app.mjs");
const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length);
for (const [, id] of app.matchAll(/el\("([^"]+)"\)/g)) assert.ok(ids.includes(id), id);
for (const id of ["frame", "FL", "FR", "RR", "RL", "battery", "controller", "payload"]) {
  assert.match(html, new RegExp('<label>[^<]+<(select|input) id="' + id + '"'));
  assert.ok(html.includes('data-slot="' + id + '"'));
}
assert.deepEqual([...html.matchAll(/data-slot="([FR][LR])"/g)].map(m => m[1]),
  ["FL", "FR", "RL", "RR"]); // screen order differs from build order
assert.match(html, /id="launch" disabled/);
assert.match(html, /type="file"/);
assert.match(html, /aria-live="polite"/);

const catalog = {
  frame: [{ id: "x", name: "Cross" }],
  battery: [], controller: [],
  rotor: ["Alpha", "Bravo", "Charlie", "Delta"].map((name, i) => ({ id: String(i), name })),
};
const build = {
  frame: "x", battery: null, controller: null, payloadMass: 0.25,
  rotors: ["0", "1", "2", "3"],
};
assert.deepEqual(mountingPlan(build, catalog), {
  frame: "Cross", FL: "Alpha", FR: "Bravo", RR: "Charlie", RL: "Delta",
  battery: undefined, controller: undefined, payload: "0.25 kg",
});
const partial = mountingPlan({ ...build, frame: null, rotors: ["1", null, null, null] }, catalog);
assert.equal(partial.frame, undefined);
assert.equal(partial.FL, "Bravo");
assert.equal(partial.FR, undefined);
assert.deepEqual(instruments({ totalMass: 0.1 + 0.2, thrustToWeight: null,
  hoverCommand: null, voltage: null, batteryWh: null }),
  { mass: "0.3 kg", ratio: "—", hover: "—", energy: "—" });
assert.deepEqual(instruments({ totalMass: 2, thrustToWeight: 4,
  hoverCommand: 0.5, voltage: 11.1, batteryWh: 25 }),
  { mass: "2 kg", ratio: "4.00×", hover: "50.0%", energy: "11.1 V · 25 Wh" });

const config = { mass: 2, arm: 0.2, maxThrust: 3, yawCoeff: 0.01,
  linearDrag: 0.1, angularDrag: 0.02, clearance: 0.05 };
assert.equal(flightURL({ ready: false, config }), null);
assert.equal(flightURL({ ready: false, config: null }), null);
assert.equal(flightURL({ ready: true, config, hoverCommand: null, warnings: ["Underpowered"] }),
  "./quad.html?mass=2&arm=0.2&maxThrust=3&yawCoeff=0.01&linearDrag=0.1&angularDrag=0.02&clearance=0.05");
console.log("Builder markup, mounting plan, instruments and flight handoff passed.");

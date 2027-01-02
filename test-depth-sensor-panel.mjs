import assert from 'node:assert/strict';
import { mountDepthSensorPanel } from './dist/depth-sensor-panel.mjs';

const elements = [];
const ownerDocument = {
  createElement(tag) {
    const element = {
      ownerDocument,
      tag,
      appendChild(child) { child.parent = this; },
      addEventListener(event, handler) { this[event] = handler; },
      get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); },
      reportValidity() {
        const n = this.valueAsNumber;
        return n >= this.min && n <= this.max &&
          (this.step === 'any' || (n - this.min) % this.step === 0);
      },
    };
    elements.push(element);
    return element;
  },
};

const calls = [];
const { update } = mountDepthSensorPanel(ownerDocument.createElement('div'), p => calls.push(p));
const inputs = elements.filter(e => e.tag === 'input');
const button = elements.find(e => e.tag === 'button');
const status = () => elements.filter(e => e.tag === 'p').map(e => e.textContent).join('\n');
assert.equal(inputs.length, 6);
for (const input of inputs) {
  assert.equal(input.parent.tag, 'label');
  assert.ok(input.parent.textContent.trim());
  assert.equal(input.required, true);
  assert.equal(input.type, 'number');
}
assert.match(status(), /not hardware-calibrated/);
assert.match(status(), /10 Hz/);
assert.match(status(), /Waiting/);
assert.match(status(), /No frame/);
assert.equal(calls.length, 0);
button.click();
assert.deepEqual(calls[0], {
  noiseStdM: 0, quantizationM: 0, dropoutProbability: 0,
  periodTicks: 24, latencyTicks: 0, seed: 1,
});

const invalid = {
  noiseStdM: [-1, 1.01], quantizationM: [-0.01, 0.101],
  dropoutProbability: [-0.001, 2], periodTicks: [0, 25, 264],
  latencyTicks: [-24, 12, 264], seed: [-1, 1.5, 2 ** 32],
};
for (const input of inputs) {
  const original = input.value;
  for (const bad of ['', ...invalid[input.name]]) {
    input.value = String(bad);
    button.click();
    assert.equal(calls.length, 1, input.name);
  }
  input.value = original;
}

const settings = {
  noiseStdM: 0.0125, quantizationM: 0.1, dropoutProbability: 1,
  periodTicks: 48, latencyTicks: 72, seed: 0xffffffff,
};
for (const input of inputs) input.value = String(settings[input.name]);
assert.match(status(), /10 Hz/);
button.click();
assert.deepEqual(calls[1], settings);
assert.match(status(), /5 Hz/);
update({ tick: 0, captured: true, delivered: null });
update({ tick: 24, captured: false, delivered: null });
assert.match(status(), /Last capture at tick 0/);
assert.match(status(), /No frame/);
update({ tick: 48, captured: true, delivered: null });
update({ tick: 72, captured: false, delivered: { captureTick: 0, deliveryTick: 72 } });
assert.match(status(), /Last capture at tick 48 \(0\.200 s\)/);
assert.match(status(), /captured at tick 0 .*delivered at tick 72 \(0\.300 s\)/);
button.click();
assert.match(status(), /Waiting/);
assert.match(status(), /No frame/);
assert.deepEqual(calls[2], settings);

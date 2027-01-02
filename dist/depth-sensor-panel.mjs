const ticksPerSecond = 240;
const fields = [
  // Name, label, minimum, maximum, step, default
  ['noiseStdM', 'Noise standard deviation (m)', 0, 1, 'any', 0],
  ['quantizationM', 'Quantization interval (m)', 0, 0.1, 'any', 0],
  ['dropoutProbability', 'Dropout probability (0–1)', 0, 1, 'any', 0],
  ['periodTicks', 'Capture period (ticks)', 24, 240, 24, 24],
  ['latencyTicks', 'Delivery latency (ticks)', 0, 240, 24, 0],
  ['seed', 'Random seed', 0, 0xffffffff, 1, 1],
];

export function validateSettings(params) {
  const settings = {};
  for (const [name, title, min, max, step] of fields) {
    const value = params[name];
    if (!Number.isFinite(value) || value < min || value > max ||
        (step !== 'any' && (value - min) % step !== 0)) throw Error('Invalid ' + title);
    settings[name] = value;
  }
  return settings;
}

function time(tick) {
  return `tick ${tick} (${(tick / ticksPerSecond).toFixed(3)} s)`;
}

export function mountDepthSensorPanel(container, onApply) {
  function add(parent, tag, text = '') {
    const element = container.ownerDocument.createElement(tag);
    element.textContent = text;
    parent.appendChild(element);
    return element;
  }

  const panel = add(container, 'fieldset');
  add(panel, 'legend', 'Sampled depth');
  add(panel, 'p', 'Simulated effects are not hardware-calibrated. Zero disables each effect. Replay the same inputs with the same settings and seed for deterministic results.');
  const inputs = fields.map(([name, title, min, max, step, value]) => {
    const label = add(panel, 'label', title + ' ');
    const input = add(label, 'input');
    Object.assign(input, { type: 'number', name, min, max, step, required: true, value });
    return input;
  });
  const apply = add(panel, 'button', 'Apply depth settings');
  apply.type = 'button';
  const rate = add(panel, 'p');
  const capture = add(panel, 'p');
  const delivery = add(panel, 'p');

  let lastCapture;
  function reset(periodTicks) {
    lastCapture = null;
    rate.textContent = `Sample rate ${Number((ticksPerSecond / periodTicks).toFixed(3))} Hz`;
    capture.textContent = 'Waiting for first capture';
    delivery.textContent = 'No frame delivered yet';
  }
  reset(24);

  function restore(settings) {
    for (const input of inputs) input.value = settings[input.name];
  }

  function read() {
    const params = {};
    for (const input of inputs) {
      if (!input.reportValidity()) return;
      params[input.name] = input.valueAsNumber;
    }
    return params;
  }
  apply.addEventListener('click', () => {
    const params = read();
    if (!params) return;
    const result = onApply(params);
    if (result !== false && result?.tick !== 0) reset(params.periodTicks);
  });

  function update({ tick, captured, delivered }) {
    if (tick === 0) lastCapture = null;
    if (captured || captured === 0) lastCapture = tick;
    capture.textContent = lastCapture == null
      ? 'Waiting for first capture'
      : `Last capture at ${time(lastCapture)}`;
    delivery.textContent = delivered
      ? `Frame captured at ${time(delivered.captureTick)}, delivered at ${time(delivered.deliveryTick)}`
      : 'No frame delivered yet';
  }

  return { update, read, reset, restore };
}

# AURA Embedded Lab

Open **Embedded Lab** from the AURA toolbar or open `embedded.html` in the served app. This standalone simulator interprets JSON instructions. It does not compile C, execute firmware, model device-specific electrical timing or validate physical hardware.

## First experiment

1. Start with Blink. Step once and inspect D7 and r1. At 1 ms, D7 is high and r1 = 1. D7 stays high through 250 ms, goes low at 251 ms and rises again at 501 ms.
2. Select Knob, insert the preset and apply it. Set A0, advance 100 ms and compare r0 with the serial log. Repeat at 0 V, 1.65 V and 3.3 V. D3 duty should read 32, 128 and 240 respectively. Run continuously or pause to inspect a single tick.
3. Insert and apply Hysteresis. Run with A0 at 0 V, then 1.65 V. D7 stays low. Raise A0 to 3.3 V and return to 1.65 V. D7 now stays high. Allow at least 20 virtual ms after each change.

Knob and Hysteresis sample A0 at tick starts 0, 20, 40 ms and so on. The first result appears in the 1 ms snapshot with a **0 ms** serial timestamp.

| Preset | ADC code | Result | Serial value |
| --- | --- | --- | --- |
| Knob | 0–340 / 341–681 / 682–1023 | D3 duty 32 / 128 / 240 | ADC code in r0 |
| Hysteresis | 0–349 / 350–700 / 701–1023 | D7 low / hold previous state / high | Output bit in r1 |

## Write a program

Paste this program into the editor and apply it. It samples A1 every 20 ms and lights D7 for codes of 512 or higher. Try changing the comparison to 700. The serial log shows the measured code, so you can see exactly when the output switches.

```json
{
  "schema": "aura-mcu-v1",
  "instructions": [
    {"op":"pinMode","pin":7,"mode":"output"},
    {"op":"analogRead","channel":1,"reg":0},
    {"op":"set","reg":1,"value":0},
    {"op":"iflt","reg":0,"value":512,"target":5},
    {"op":"set","reg":1,"value":1},
    {"op":"digitalWrite","pin":7,"reg":1},
    {"op":"serial","reg":0},
    {"op":"wait","ms":20},
    {"op":"jump","target":1}
  ]
}
```

Use a JSON object with the exact schema string above and an ordered array of 1–256 instruction objects. Use the fields shown for each operation. Numeric operands are integers. All ranges include both endpoints.

- Use indices 0–7 for `pin` (D0–D7) and `reg` (r0–r7), and 0–3 for `channel` (A0–A3). Omit the letter prefixes in JSON.
- Each `value` must be a signed 32-bit integer from `-2147483648` through `2147483647`.
- Each `target` must be the zero-based index of an existing instruction. The program counter (PC) starts at index 0. In the example, target 5 selects the write and target 1 repeats the read without reconfiguring D7.

### Instruction reference

| `op` | Fields besides `op` | Effect |
| --- | --- | --- |
| `pinMode` | `pin`, `mode` | Set the pin to `"output"` and reset it low, or set it to `"input"` and use the external input level. |
| `set` | `reg`, `value` | Store the value in the register. |
| `add` | `reg`, `value` | Add the value to the register with signed 32-bit wraparound. |
| `digitalRead` | `pin`, `reg` | Input pins only. Store 0 for low or 1 for high in the register. |
| `digitalWrite` | `pin`, `reg` | Output pins only. Disable PWM and drive low for zero or high for any nonzero register value. |
| `analogRead` | `channel`, `reg` | Store the channel’s 10-bit ADC code in the register. |
| `pwmWrite` | `pin`, `reg` | Set PWM duty from the register (0–255). Only D3, D5 and D6 configured as outputs support PWM. |
| `serial` | `reg` | Append the register value and current virtual timestamp to the serial log. |
| `iflt` | `reg`, `value`, `target` | Jump if the register is strictly less than the value. Otherwise continue to the next instruction. |
| `ifgt` | `reg`, `value`, `target` | Jump if the register is strictly greater than the value. Otherwise continue to the next instruction. |
| `jump` | `target` | Continue at the target instruction. |
| `wait` | `ms` | Resume after 1–60000 virtual milliseconds. |
| `halt` | None | Stop executing instructions. |

Each of the eight registers uses signed 32-bit wraparound. Adding 1 to 2147483647 wraps to −2147483648.

Execution advances in 1 ms ticks with a budget of 64 instructions per virtual tick. Instructions other than waits take no virtual time. Include a wait on every repeating path. A loop such as a lone jump to index 0 exhausts the budget and faults.

After a halt or fault, the lab UI stops advancing the simulation. Calling the raw interpreter’s `step` still advances time by 1 ms and updates PWM levels at the new tick boundary without executing instructions. Fix and apply the source to restart after a fault.

## Inputs and observations

- GPIO switches supply digital input levels. The UI disables switches on output pins. An LED shows the sampled level.
- The 10-bit ADC maps 0–3.3 V to 0–1023 by rounding to the nearest code. The sliders span 0–3.3 V in 0.01 V steps, so some codes are unreachable there. For exact tests use `code / 310` volts on the sampling tick.
- PWM repeats every 10 ms. The display samples only ten points per period at 1 ms spacing. Duty is the programmed setting. Level is the instantaneous low or high sample. A short low pulse can disappear between samples.
- The lab API takes exactly `digital` (eight booleans) and `analog` (four finite voltages from 0 through 3.3). Each advance holds these inputs constant for 1–100 whole ticks. Split batches at input changes. There is no sub-millisecond input timing.

## Save, reset and replay

Editing pauses execution. Apply validates the source and starts a fresh run at time zero. Failed validation preserves the applied program and history. Reset restarts the last applied program, clears history and returns UI inputs to zero. Apply pending edits before running them.

Save validates the editor text and downloads `embedded-program.json`. Load accepts a JSON file up to 1 MiB. Review it and apply to run it. The serial ring holds the 64 most recent messages. Export `embedded-trace.json` for the applied program and the last 500 steps, including actual inputs and each tick's serial events. To replay from reset, keep the inputs from tick zero. A truncated trace alone lacks the earlier state needed to reproduce the run.

## Local regression checks

From the complete checkout root, run all three commands with Node.js 22.

```sh
node test-virtual-mcu.mjs
node test-embedded-ui.mjs
node test-embedded-integration.mjs
```

The integration check connects the lab directly to the interpreter. It checks tick boundaries, input sampling, PWM levels, serial timestamps, replay across batch sizes, rejected changes, trace retention and fault stopping.

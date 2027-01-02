# Sampled depth sensor

[Perception](perception-lab.md) uses ideal depth by default. That behavior is unchanged. Enable sampled mode to simulate capture timing, delayed delivery and measurement errors. Changing sampled settings resets the timeline. You can disable the sensor or switch back to ideal mode at any time.

## Frame timing

Physics runs at 240 Hz. Each 0.1 s base step spans 24 physics ticks. The sensor uses physics ticks for both timing controls.

| Setting | Allowed ticks | Meaning |
| --- | --- | --- |
| Capture period | 24 through 240 in multiples of 24 | 240 / period Hz, from 10 Hz down to 1 Hz |
| Delivery latency | 0 through 240 in multiples of 24 | latency / 240 seconds, from 0 to 1 s |

The first capture occurs at tick 0. Each subsequent capture is one period later. A frame becomes available at its capture tick plus latency. Before the first delivery there is no frame. Between deliveries the sensor holds the most recently delivered frame.

The frame timestamp records capture time. To find the frame's age, subtract that timestamp from the current simulation time. A held frame keeps its original timestamp even as simulation time advances.

## Range effects

With all effects at zero, positive-range samples match the ideal frame at capture time. An exact zero-distance geometric hit is dropped in sampled mode. A ray that missed remains a miss, so the model creates no synthetic false positives.

- Seeded Gaussian noise perturbs slant range along the ray. Sigma is the standard deviation in meters.
- Quantization rounds range to the nearest grid multiple in meters. A zero grid spacing disables rounding.
- Dropout is the probability of discarding a hit, from 0 to 1.
- Range clipping discards nonpositive and out-of-range results as misses.

For each retained hit, scale the original depth and the vector from the sensor to the hit point by the ratio of measured to original slant range. This keeps depth, range and the point consistent on the same ray. Hit IDs remain simulation ground truth.

Export the delivered frame with the sampled settings, including the seed, and the capture and delivery metadata. For deterministic replay, start from the same initial simulation state and repeat the same inputs and settings changes at the same ticks.

The model omits rolling shutter, real camera calibration, reflectivity, RGB, field-of-view distortion and other hardware effects.

## Analytical checks

These are expected outcomes and acceptance criteria. Measurements and hardware validation are pending.

| Setup | Expected result |
| --- | --- |
| Period 48 ticks (5 Hz), latency 72 ticks (0.3 s) | No frame through tick 71. Tick 72 delivers the tick 0 capture. Tick 120 delivers the tick 48 capture. |
| 1.26 m hit, 0.1 m grid, no noise or dropout | Range rounds to 1.3 m. |
| Dropout probability 1 | Every pixel is a miss. |
| Synthetic fixed range away from clipping limits, sigma 0.1 m, no quantization or dropout | Accept a root mean square (RMS) slant-range error of 0.09–0.11 m against ideal range. |

## Regression tests

Run all three required checks from the repository root with Node.js 22.

```sh
node test-depth-sensor.mjs
node test-depth-sensor-panel.mjs
node test-depth-sensor-integration.mjs
```

Release sign-off requires a green CI run across all 56 regression steps. These simulation checks do not establish hardware performance.

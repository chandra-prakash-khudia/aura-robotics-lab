# Perception Lab

Open **Perception Lab** in the AURA toolbar or go to [perception.html](../dist/perception.html) on the same local site.

1. Export a design from Hardware Workbench or Articulation Workspace. Import the design JSON in Perception Lab, or start with the demo arm.
2. Choose a part to carry the camera. Enter the offset in metres and the forward and up directions in that part’s local axes. Use nonzero, nonparallel directions. The camera follows the part as it moves.
3. For the demo, choose `pedestal`, offset `[-0.12, 0.1, 0.45]`, forward `[1, 0, 0]` and up `[0, 0, 1]`. Try 33 × 25 pixels, a 60° vertical field of view and 5 m maximum range. At time zero the centre pixel should see `upper` at 0.12 m.
4. Inspect the depth, range and hit IDs in the frame, then step the simulation to compare views. Export the frame to inspect camera XYZ alongside the other channels. Use the same row-major index `row * width + column` in each array, counting from zero at the top left.

| Export field | Meaning |
| --- | --- |
| `depthM` | Optical depth in metres along the forward axis (camera Z). |
| `rangeM` | Slant distance along the pixel ray, equal to the length of the XYZ vector. Off-axis hits have greater range than depth. |
| `hitIds` | Part ID or `@ground` for the ground plane. |
| `points` | Camera coordinates in metres, ordered X right, Y down, Z forward. |

A ray with no hit within range has `null` in all four channels. Keep those entries aligned when processing a frame.

## Model limits

The geometric camera sees the ground plane and oriented cuboids. It excludes the entire rigid body carrying the camera, including other parts on that body. Box geometry can obscure gaps in real hardware, and thin objects can fall between rays. Resolution is bounded to 8–96 columns and 8–72 rows. Vertical field of view spans 10–120° and maximum range spans 0.01–100 m. The simulation provides no RGB image, sensor noise or device calibration.

For optional capture timing, delivery latency and measurement errors, see [Sampled depth sensor](perception-sensor-effects.md).

## Regression

From the checkout root with the perception, articulation and mechanical modules present, run

```sh
node test-perception.mjs
node test-perception-ui.mjs
node test-perception-integration.mjs
```

The integration test compares demo frames before and after a design round trip, including replay through 24 physics ticks.

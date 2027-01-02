# AURA AVR fixture tests

Use Node 20 with npm, avr-gcc, avr-libc and avr-objcopy. Debian packages
for the AVR tools are gcc-avr, avr-libc and binutils-avr. From the checkout
root on a machine with those tools and access to the pinned npm package, run

```sh
npm install --ignore-scripts --no-package-lock
npm test
```

The build writes ELF and HEX files alongside each C source. To run separately,
use `npm run build:avr` then `node test-avr-firmware.mjs`. Missing dependencies
or fixtures fail the run. No browser or CI integration is required.

Pass Intel HEX text and the module namespace from `import * as avr from 'avr8js'`
to `createAvrFirmware`. Each `runCycles(n)` completes whole instructions up to
or just past the requested budget (0 through 16 million), returning cumulative
cycles and B/C/D register snapshots. Use `setPin('D', 2, true)` for PD2 and
`setAnalog(0, 1.25)` for ADC0 in volts. The I/O fixture selects AVcc and the
test expects a 5 V reference. Drain transmitted bytes with `readSerial()`.
This models the ATmega328P at 16 MHz with ideal inputs. It does not simulate
board wiring, power, or electrical loads.

## Offline worker run

- Node v20.19.2 printed `AVR HEX validation passed` then failed with
  `ERR_MODULE_NOT_FOUND` for avr8js. The package API and firmware behavior
  still require a run with 0.21.1 installed.
- Shell syntax passed. The build stopped at `avr-gcc: not found`.
  avr-objcopy was also unavailable.
- Existing engine, extended, fidelity, motor, occupancy and quality suites
  each exited 0.

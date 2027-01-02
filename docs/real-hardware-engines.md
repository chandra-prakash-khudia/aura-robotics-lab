# Real AVR firmware and SPICE circuits

## Install and build

Run commands from the repository root. On Ubuntu or Debian, use Python 3 and install the AVR toolchain and circuit simulator with apt.

```sh
sudo apt-get update && sudo apt-get install -y --no-install-recommends gcc-avr avr-libc binutils-avr ngspice
avr-gcc --version
ngspice --version
```

For a local firmware build, use Node.js 22 and npm. Install the pinned dependencies from package.json, compile the original C fixtures in `fixtures/avr/` with avr-gcc, then bundle AVR8js for the browser with esbuild.

```sh
npm install --ignore-scripts --no-audit --no-fund
npm run build:avr
npm run build:browser
```

To use prebuilt firmware, extract the **aura-avr-browser-assets** CI artifact for the matching revision into `dist/`. Keep the browser bundle and library license in `dist/vendor/` and the compiled public firmware in `dist/firmware-fixtures/`. This replaces the local AVR build. Circuit analysis still requires a genuine executable named `ngspice` on the server's PATH.

## Launch both labs

```sh
python3 tools/hardware_server.py
```

The server listens only on loopback, on port 8766 by default. Open [SPICE Circuit Lab](http://127.0.0.1:8766/spice.html) or, after building or extracting the assets, [Real AVR Firmware](http://127.0.0.1:8766/firmware.html). The static dist server on port 8765 cannot serve the SPICE API.

## What the engines simulate

AVR8js executes the compiled fixture machine code on an emulated ATmega328P CPU. This target excludes the Uno R4 and ESP32. Pin inputs are ideal. The MCU and circuit simulations are independent, with no electrical coupling between them.

The circuit server runs actual SPICE analysis through ngspice using generic component models. Supply only the permitted model parameters through the lab controls. Arbitrary netlists and simulator commands are outside the interface. The models lack vendor calibration. Neither simulation establishes physical equivalence to a real board or circuit.

## Release criteria

Both CI jobs must pass. Require all 59 existing Node commands plus the three Node checks below (62 total), both Python suites, and both builds. Missing engines, skipped checks or simulated substitutes do not qualify.

```sh
node test-avr-firmware.mjs
node test-firmware-ui.mjs
python3 -m unittest test_spice_backend.py
python3 -m unittest test_spice_server.py
node test-spice-ui.mjs
```

Verify that compiled instructions produce the expected pin behavior, the firmware UI exposes that behavior, and the backend and server return ngspice results for permitted inputs and reject invalid parameters. Check that the circuit UI reports engine failures without fabricating results. Inspect the artifact for the bundle, license and compiled fixtures before release.

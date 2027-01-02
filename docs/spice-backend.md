# AURA ngspice backend

Use Python 3 on Linux with a trusted ngspice executable on PATH (Debian package `ngspice`). Run from the checkout root.

```sh
python3 tools/spice_backend.py <<'JSON'
{
  "analysis": {"kind":"op"},
  "components": [
    {"type":"V","p":"supply","n":"0","volts":5},
    {"type":"R","p":"supply","n":"mid","ohms":10000},
    {"type":"R","p":"mid","n":"0","ohms":10000}
  ]
}
JSON
```

The divider should give 2.5 V at `mid`. Run `python3 -m unittest test_spice_backend.py` for the integration and input tests. Missing ngspice fails the integration tests.

## JSON contract

Send one UTF-8 object on stdin, at most 65,536 bytes. Both keys above are required. All objects reject unknown and duplicate keys. Use finite JSON numbers in SI units without suffixes. Supply 1–64 components. Connect at least one terminal to ground `"0"`. Use 1–32 other case-sensitive node labels of 1–32 ASCII letters, digits or underscores.

Each component requires exactly `type`, the listed terminal keys with string labels, and the listed numeric keys. Bounds are inclusive.

| type | terminals in SPICE order | parameters |
| --- | --- | --- |
| R | p n | ohms 1 to 1e9 |
| C | p n | farads 1e-12 to 0.01 |
| L | p n | henries 1e-9 to 10 |
| V | p n (positive, negative) | volts −12 to 12 DC |
| D | p n (anode, cathode) | is 1e-18 to 1e-6 A, n_factor 0.5 to 4, rs 0 to 1000 Ω |
| M | d g s b (drain, gate, source, bulk) | vto 0.1 to 10 V, kp 1e-7 to 1 A/V², lambda 0 to 1 V⁻¹ |

Choose `{"kind":"op"}` for a DC operating point or e.g. `{"kind":"tran","step":0.00005,"stop":0.03}` for a transient. Both times range from 1e-9 to 1 second with stop/step from 1 through 4000. Transients skip the initial DC solution (UIC), start capacitors at zero volts and inductors at zero amps, and apply DC sources immediately. Step sets the requested interval and maximum solver step. Adaptive samples may start after zero and have uneven spacing.

Success exits 0 with a JSON object containing `engine` ("ngspice"), `version` (detected string or null), `analysis` ("op" or "tran") and `volts` mapping each non-ground label to an array of ground-referenced voltages. DC arrays contain one value. Transient arrays align with the returned `seconds` array. Failure exits 1 with `engine` and `error`. There is no fallback.

## Scope and limits

The adapter generates internal names, numeric literals and fixed batch commands in a temporary directory. It accepts no paths, raw decks, includes, model files or commands. It runs ngspice directly with startup customization disabled and reads ASCII raw output. Limits include 8 seconds of subprocess time, 512 MiB address space, 4 MiB per output file, 10,000 points and 4 MiB of JSON before the trailing newline. Invalid topology, convergence failures and excessive adaptive sampling can prevent a result.

These are low-voltage educational inputs. Stacked sources and reactive components can produce higher node voltages. Results provide no hardware safety or calibration guarantee. Diodes use Is, N and Rs. Generic level 1 NMOS devices use equal 10 µm width and length. Other parameters use ngspice defaults. For future device-specific work, map permitted manufacturer data to the explicit supported parameters, document its source and operating conditions, and validate against measured curves before claiming device fidelity.

See the [ngspice project](https://ngspice.sourceforge.io/) and [ngspice 44 manual](https://ngspice.sourceforge.io/docs/ngspice-44-manual.pdf).

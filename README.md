# @hfossli/simlease

Lease (and boot) a stable iOS simulator for a directory. Run it twice from the
same directory and you get the same simulator UDID back; run it from a different
directory and you get a separate, dedicated simulator. Useful for git worktrees
and parallel agents that each need an isolated iOS simulator.

Works as a **CLI** and as a **JS library**. **macOS only** — it drives Xcode's
`xcrun simctl`.

## Install

Distributed via GitHub (not the npm registry):

```sh
npm install hfossli/simlease           # as a dependency
npm install -g hfossli/simlease        # as a global CLI (installs the `simlease` + `simboot` bins)
npx github:hfossli/simlease            # one-off, no install
```

Pin to a tag for reproducible installs, e.g. `npm install github:hfossli/simlease#v1.0.1`.
The package name is `@hfossli/simlease`, so import it as such once installed.

## CLI

```sh
simlease                       # lease (create or reuse) a simulator, prints its UDID
simlease --cwd /path           # key the lease to another directory
simlease --runtime 18.2        # pick a specific iOS runtime (default: latest)
simlease --device-type "iPhone 16 Pro"
simlease --name web            # distinct simulator for "web" within the same directory
simlease --prune               # drop stale leases and exit
simlease --release             # forget the lease(s) for --cwd and exit

simboot                        # lease + boot, blocking until ready, prints UDID
simboot --focus                # also bring Simulator.app to the device
simboot <udid>                 # boot a specific simulator
```

Both commands print the UDID to stdout, so they compose in scripts:

```sh
UDID=$(simboot)
xcrun simctl install "$UDID" MyApp.app
```

### How it works

- A lease maps `(directory, runtime, device type, simulator name)` to a
  simulator it creates on demand, reusing it on later calls.
- Each simulator is named `{label}-{directory}[-{name}]-{runtime}-{device}`:
  - `label` is a fixed namespace (default `simlease`) so you can spot and clean
    up simlease's devices — you rarely change it.
  - the directory segment is derived automatically, giving each worktree its own
    simulator.
  - `name` is optional and only needed when one directory needs several
    simulators (e.g. one per app); distinct names get distinct simulators.
- Leases are stored in `~/.cache/simlease/leases.json`, guarded by a lock file
  so concurrent callers won't collide.
- Stale leases — missing directory, missing owner root, or a deleted simulator
  device — are pruned automatically on use.

## Library

```js
const { leaseSimulator, bootSimulator } = require("@hfossli/simlease");

const udid = leaseSimulator();                       // keyed to process.cwd()
const booted = bootSimulator({ focus: true });       // lease + boot + focus
bootSimulator({ udid });                             // boot a known device
```

### API

#### `leaseSimulator(options?) => string`

Returns a simulator UDID, creating one if needed. Options:

| Option | Default | Meaning |
| --- | --- | --- |
| `cwd` | `process.cwd()` | Directory the lease is keyed to. |
| `ownerRoot` | git worktree root of `cwd` | Root tied to the lease for stale pruning. |
| `runtime` | `"latest"` | Runtime identifier or version (e.g. `18.2`). |
| `deviceType` | preferred iPhone | Device type identifier or name. |
| `label` | `"simlease"` | Namespace stamped on every simulator name so you can find and clean them up. Constant across directories and apps; rarely set. |
| `name` | — | Distinguishes multiple simulators sharing a `cwd` (e.g. several apps in one directory). Omit for one simulator per `cwd`. |
| `logger` | — | Function called with diagnostic strings. |

#### `bootSimulator(options?) => string`

Boots a simulator (leasing one first if `udid` is omitted) and blocks until it
is ready. Accepts every `leaseSimulator` option plus:

- `udid` — boot this device, skipping the lease step.
- `focus` — bring `Simulator.app` to the device.
- `verbose` — print diagnostics to stderr.

#### `prune(options?) => number`

Removes stale leases. Returns how many were removed.

#### `release(options?) => boolean`

Forgets all leases keyed to `options.cwd`. Returns `true` if any were removed.

#### `leaseDir() => string`

Returns the directory where leases are stored.

## Environment

| Variable | Effect |
| --- | --- |
| `SIMLEASE_RUNTIME` | Default runtime (same as `--runtime`). |
| `SIMLEASE_DEVICE_TYPE` | Default device type (same as `--device-type`). |
| `SIMLEASE_LABEL` | Default label namespace (same as `--label`). |
| `SIMLEASE_LEASE_DIR` | Override the lease cache directory. |

## License

MIT

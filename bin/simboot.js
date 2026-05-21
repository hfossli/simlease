#!/usr/bin/env node
"use strict";

const { bootSimulator } = require("../index.js");

function usage() {
  console.log(`simboot [udid] [options]

Boots an iOS simulator and prints its UDID, blocking until boot completes.
If no UDID is given, leases one first (same options as simlease).

Options:
  --cwd <path>           Passed to the lease step when UDID is omitted
  --owner-root <path>    Passed to the lease step when UDID is omitted
  --runtime <spec>       Passed to the lease step when UDID is omitted
  --device-type <spec>   Passed to the lease step when UDID is omitted
  --label <label>        Passed to the lease step when UDID is omitted
  --name <name>          Passed to the lease step when UDID is omitted
  --focus                Focus Simulator.app on the booted device
  --verbose              Print diagnostics to stderr
  -h, --help             Show this help`);
}

function parseArgs(argv) {
  const args = { focus: false, verbose: false };
  const takeValue = (index, flag) => {
    const value = argv[index + 1];
    if (!value || value.startsWith("-")) throw new Error(`Missing value for ${flag}`);
    return value;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "-h":
      case "--help":
        usage();
        process.exit(0);
        break;
      case "--focus":
        args.focus = true;
        break;
      case "--verbose":
        args.verbose = true;
        break;
      case "--cwd":
        args.cwd = takeValue(i, arg);
        i += 1;
        break;
      case "--owner-root":
        args.ownerRoot = takeValue(i, arg);
        i += 1;
        break;
      case "--runtime":
        args.runtime = takeValue(i, arg);
        i += 1;
        break;
      case "--device-type":
        args.deviceType = takeValue(i, arg);
        i += 1;
        break;
      case "--label":
        args.label = takeValue(i, arg);
        i += 1;
        break;
      case "--name":
        args.name = takeValue(i, arg);
        i += 1;
        break;
      default:
        if (arg.startsWith("-")) throw new Error(`Unknown argument: ${arg}`);
        if (!args.udid) {
          args.udid = arg;
          break;
        }
        throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const udid = bootSimulator(args);
  process.stdout.write(`${udid}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`simboot: ${error.message || String(error)}\n`);
  process.exit(1);
}

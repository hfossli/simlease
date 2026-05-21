#!/usr/bin/env node
"use strict";

const { leaseSimulator, prune, release } = require("../index.js");

function usage() {
  console.log(`simlease [options]

Creates (or reuses) a stable iOS simulator per directory and prints its UDID.
Can also prune stale lease claims or release the claims for a directory.

Options:
  --cwd <path>           Directory the lease is keyed to (default: current dir)
  --owner-root <path>    Root tied to the lease for stale pruning (default: git worktree root)
  --runtime <spec>       Runtime identifier or version (default: latest)
  --device-type <spec>   Device type identifier or name (default: preferred iPhone)
  --label <label>        Namespace stamped on every simulator name so you can find
                         and clean them up (default: simlease). Rarely set.
  --name <name>          Distinguishes multiple simulators sharing a --cwd
                         (e.g. several apps in one directory)
  --prune                Prune stale lease entries and exit
  --release              Release lease entries for --cwd and exit (also prunes)
  --verbose              Print diagnostics to stderr
  -h, --help             Show this help

Environment:
  SIMLEASE_RUNTIME       Same as --runtime
  SIMLEASE_DEVICE_TYPE   Same as --device-type
  SIMLEASE_LABEL         Same as --label
  SIMLEASE_LEASE_DIR     Override the lease cache directory`);
}

function parseArgs(argv) {
  const args = { mode: "lease", verbose: false };
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i];
    switch (value) {
      case "-h":
      case "--help":
        usage();
        process.exit(0);
        break;
      case "--verbose":
        args.verbose = true;
        break;
      case "--prune":
      case "--release":
        if (args.mode !== "lease") {
          throw new Error("Only one of --prune or --release can be used at a time.");
        }
        args.mode = value === "--prune" ? "prune" : "release";
        break;
      case "--cwd":
        args.cwd = argv[++i];
        break;
      case "--owner-root":
        args.ownerRoot = argv[++i];
        break;
      case "--runtime":
        args.runtime = argv[++i];
        break;
      case "--device-type":
        args.deviceType = argv[++i];
        break;
      case "--label":
        args.label = argv[++i];
        break;
      case "--name":
        args.name = argv[++i];
        break;
      default:
        throw new Error(`Unknown argument: ${value}`);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const logger = args.verbose ? (m) => process.stderr.write(`${m}\n`) : undefined;

  if (args.mode === "prune") {
    prune({ logger });
    return;
  }
  if (args.mode === "release") {
    release({ cwd: args.cwd, logger });
    return;
  }

  const udid = leaseSimulator({
    cwd: args.cwd,
    ownerRoot: args.ownerRoot,
    runtime: args.runtime,
    deviceType: args.deviceType,
    label: args.label,
    name: args.name,
    logger,
  });
  if (!udid) throw new Error("simlease returned an empty UDID");
  console.log(udid);
}

try {
  main();
} catch (error) {
  process.stderr.write(`simlease: ${error.message || String(error)}\n`);
  process.exit(1);
}

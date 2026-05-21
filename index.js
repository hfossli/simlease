"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// ---------------------------------------------------------------------------
// process helpers
// ---------------------------------------------------------------------------

function run(cmd, cmdArgs, opts = {}) {
  const result = spawnSync(cmd, cmdArgs, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !opts.allowFailure) {
    const stderr = (result.stderr || "").trim();
    const stdout = (result.stdout || "").trim();
    const detail = stderr || stdout || `exit code ${result.status}`;
    throw new Error(`${cmd} ${cmdArgs.join(" ")} failed: ${detail}`);
  }
  return {
    status: result.status,
    stdout: (result.stdout || "").trim(),
    stderr: (result.stderr || "").trim(),
  };
}

function runJson(args) {
  return JSON.parse(run("xcrun", args).stdout);
}

// ---------------------------------------------------------------------------
// runtime / device-type selection
// ---------------------------------------------------------------------------

function isRuntimeAvailable(runtime) {
  if (runtime.isAvailable === false) return false;
  if (typeof runtime.availability === "string") {
    if (runtime.availability.toLowerCase().includes("unavailable")) return false;
  }
  if (runtime.availabilityError) return false;
  return true;
}

function parseVersion(version) {
  if (!version || typeof version !== "string") return [];
  return version
    .split(".")
    .map((part) => Number(part))
    .filter((number) => Number.isFinite(number));
}

function cmpVersionDesc(left, right) {
  const leftVersion = parseVersion(left);
  const rightVersion = parseVersion(right);
  const len = Math.max(leftVersion.length, rightVersion.length);
  for (let index = 0; index < len; index++) {
    const leftNumber = leftVersion[index] || 0;
    const rightNumber = rightVersion[index] || 0;
    if (leftNumber !== rightNumber) return rightNumber - leftNumber;
  }
  return 0;
}

function normalizeVersionSpec(spec) {
  return spec.replace(/^ios[\s-]*/i, "").trim();
}

function selectRuntime(runtimes, spec) {
  const iosRuntimes = runtimes.filter(
    (runtime) =>
      runtime.identifier &&
      runtime.identifier.includes(".SimRuntime.iOS-") &&
      isRuntimeAvailable(runtime)
  );
  if (iosRuntimes.length === 0) {
    throw new Error(
      "No available iOS runtimes found. Install one in Xcode > Settings > Platforms."
    );
  }

  if (!spec || spec === "latest") {
    return [...iosRuntimes].sort((left, right) => {
      const byVersion = cmpVersionDesc(left.version, right.version);
      if (byVersion !== 0) return byVersion;
      return String(left.identifier).localeCompare(String(right.identifier));
    })[0];
  }

  if (spec.startsWith("com.apple.CoreSimulator.SimRuntime.")) {
    const exact = iosRuntimes.find((runtime) => runtime.identifier === spec);
    if (exact) return exact;
    throw new Error(`Requested runtime not installed or unavailable: ${spec}`);
  }

  const normalized = normalizeVersionSpec(spec);
  const dashed = normalized.replace(/\./g, "-");
  const byVersion = iosRuntimes.find((runtime) => runtime.version === normalized);
  if (byVersion) return byVersion;

  const byIdentifier = iosRuntimes.find((runtime) => runtime.identifier.endsWith(`iOS-${dashed}`));
  if (byIdentifier) return byIdentifier;

  const byName = iosRuntimes.find(
    (runtime) => String(runtime.name || "").toLowerCase() === `ios ${normalized}`.toLowerCase()
  );
  if (byName) return byName;

  const available = iosRuntimes
    .map((runtime) => `${runtime.version} (${runtime.identifier})`)
    .join(", ");
  throw new Error(`Runtime "${spec}" not found. Available: ${available}`);
}

function selectDeviceType(deviceTypes, spec) {
  if (spec) {
    if (spec.startsWith("com.apple.CoreSimulator.SimDeviceType.")) {
      const exactById = deviceTypes.find((deviceType) => deviceType.identifier === spec);
      if (exactById) return exactById;
      throw new Error(`Device type identifier not found: ${spec}`);
    }

    const lower = spec.toLowerCase();
    const exactByName = deviceTypes.find(
      (deviceType) => String(deviceType.name || "").toLowerCase() === lower
    );
    if (exactByName) return exactByName;

    const fuzzy = deviceTypes.find((deviceType) =>
      String(deviceType.name || "")
        .toLowerCase()
        .includes(lower)
    );
    if (fuzzy) return fuzzy;

    throw new Error(`Device type not found: ${spec}`);
  }

  const preferred = [
    "iPhone 16",
    "iPhone 16 Pro",
    "iPhone 15",
    "iPhone 15 Pro",
    "iPhone 14",
    "iPhone SE (3rd generation)",
  ];
  for (const name of preferred) {
    const match = deviceTypes.find((deviceType) => deviceType.name === name);
    if (match) return match;
  }

  const anyIphone = deviceTypes.find((deviceType) =>
    String(deviceType.name || "").startsWith("iPhone")
  );
  if (anyIphone) return anyIphone;

  if (deviceTypes.length === 0) {
    throw new Error("No simulator device types found.");
  }
  return deviceTypes[0];
}

// ---------------------------------------------------------------------------
// lease store
// ---------------------------------------------------------------------------

function slugify(value) {
  return String(value)
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function getWorktreeRoot(cwd) {
  const gitRoot = run("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { allowFailure: true });
  if (gitRoot.status === 0 && gitRoot.stdout) return fs.realpathSync(gitRoot.stdout);
  return fs.realpathSync(cwd);
}

function leaseDir() {
  return (
    process.env.SIMLEASE_LEASE_DIR ||
    process.env.IOS_SIM_LEASE_DIR ||
    path.join(
      process.env.HOME || process.env.USERPROFILE || os.homedir() || ".",
      ".cache",
      "simlease"
    )
  );
}

function leaseFilePath() {
  return path.join(leaseDir(), "leases.json");
}

function lockFilePath() {
  return path.join(leaseDir(), "leases.lock");
}

function ensureLeaseDir() {
  fs.mkdirSync(leaseDir(), { recursive: true });
}

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {}
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquireLock() {
  ensureLeaseDir();
  const lockFile = lockFilePath();
  const maxAttempts = 50;
  const retryDelay = 100;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const fd = fs.openSync(lockFile, "wx");
      fs.writeFileSync(fd, String(process.pid));
      fs.closeSync(fd);
      return;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const pid = Number(fs.readFileSync(lockFile, "utf8").trim());
        if (pid && !isProcessAlive(pid)) {
          fs.unlinkSync(lockFile);
          continue;
        }
      } catch {
        continue;
      }
      sleepSync(retryDelay);
    }
  }
  throw new Error(`Could not acquire lock after ${maxAttempts} attempts`);
}

function releaseLock() {
  try {
    fs.unlinkSync(lockFilePath());
  } catch {}
}

function readLeaseState() {
  try {
    return JSON.parse(fs.readFileSync(leaseFilePath(), "utf8"));
  } catch {
    return { leases: {} };
  }
}

function writeLeaseState(state) {
  ensureLeaseDir();
  fs.writeFileSync(leaseFilePath(), JSON.stringify(state, null, 2) + "\n");
}

function runtimeSortValue(runtime) {
  return `${runtime.version || ""}\t${runtime.identifier || ""}`;
}

function loadSimulatorCatalog() {
  const catalog = runJson(["simctl", "list", "devices", "available", "-j"]);
  const runtimes = runJson(["simctl", "list", "runtimes", "-j"]).runtimes || [];
  const devicetypes = runJson(["simctl", "list", "devicetypes", "-j"]).devicetypes || [];
  return {
    devices: catalog.devices || {},
    devicetypes,
    runtimes,
  };
}

function findExistingDevice(devicesByRuntime, runtimeIdentifier, namePrefix) {
  const devices = devicesByRuntime[runtimeIdentifier] || [];
  return devices.find((device) => String(device.name || "").startsWith(namePrefix)) || null;
}

function createDevice({ runtime, deviceType, namePrefix }) {
  const suffix = slugify(`${runtime.version}-${deviceType.name}`).slice(0, 24);
  const deviceName = `${namePrefix}-${suffix}`;
  const udid = run("xcrun", [
    "simctl",
    "create",
    deviceName,
    deviceType.identifier,
    runtime.identifier,
  ]).stdout;
  if (!udid) {
    throw new Error(`Failed to create simulator ${deviceName}`);
  }
  return { name: deviceName, udid };
}

function readDeviceInfo(udid) {
  const info = runJson(["simctl", "list", "devices", udid, "-j"]);
  const devices = Object.values(info.devices || {}).flat();
  return devices.find((device) => device.udid === udid) || null;
}

function resolveLeaseKey({ cwd, runtime, deviceType, namePrefix }) {
  return `${cwd}\t${runtime.identifier}\t${deviceType.identifier}\t${namePrefix}`;
}

// Build the simulator name prefix from the label namespace, the worktree root,
// and an optional caller-supplied name. The name (when given) makes the prefix —
// and therefore the lease key and device — distinct within a single directory.
//
//   {label}-{slug(worktreeRoot)}[-{slug(name)}]
//
function buildNamePrefix({ label, worktreeRoot, name }) {
  const sessionRoot = String(worktreeRoot)
    .replace(/^\/+/, "")
    .replace(/[^a-zA-Z0-9]/g, "-");
  const nameSegment = name ? `-${slugify(name).slice(0, 24)}` : "";
  return `${label}-${slugify(sessionRoot).slice(0, 24)}${nameSegment}`;
}

function pruneLeaseState(state, { logger } = {}) {
  const next = { leases: {} };
  for (const [key, lease] of Object.entries(state.leases || {})) {
    const ownerRoot = lease.ownerRoot || "";
    if (ownerRoot && !fs.existsSync(ownerRoot)) {
      if (logger) logger(`[simlease] pruned stale lease for missing owner root: ${ownerRoot}`);
      continue;
    }
    if (!lease.cwd || !fs.existsSync(lease.cwd)) {
      if (logger) logger(`[simlease] pruned stale lease for missing cwd: ${lease.cwd || key}`);
      continue;
    }
    if (lease.udid) {
      const device = readDeviceInfo(lease.udid);
      if (!device) {
        if (logger) logger(`[simlease] pruned missing simulator device: ${lease.udid}`);
        continue;
      }
    }
    next.leases[key] = lease;
  }
  return next;
}

function releaseLeasesForCwd(state, cwd, { logger } = {}) {
  const next = { leases: {} };
  let changed = false;
  for (const [key, lease] of Object.entries(state.leases || {})) {
    if (lease.cwd === cwd) {
      changed = true;
      if (logger) logger(`[simlease] released lease for ${cwd}: ${lease.udid || key}`);
      continue;
    }
    next.leases[key] = lease;
  }
  return { changed, state: next };
}

function resolveCwd(cwd) {
  return fs.realpathSync(path.resolve(cwd || process.cwd()));
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

/**
 * Create (or reuse) a stable iOS simulator keyed to a directory and return its
 * UDID. Repeat calls from the same directory return the same simulator. Leases
 * whose directory, owner root, or device no longer exist are pruned on use.
 *
 * macOS only (requires Xcode's `xcrun simctl`).
 *
 * @param {object} [options]
 * @param {string} [options.cwd]        Directory the lease is keyed to (default: cwd).
 * @param {string} [options.ownerRoot]  Root tied to the lease for stale pruning (default: git worktree root of cwd).
 * @param {string} [options.runtime]    Runtime id or version, or "latest" (default: latest).
 * @param {string} [options.deviceType] Device type id or name (default: preferred iPhone).
 * @param {string} [options.label]      Namespace stamped on every simulator name so you can
 *                                      find and clean them up (default: "simlease"). Constant
 *                                      across directories and apps; rarely set.
 * @param {string} [options.name]       Distinguishes multiple simulators sharing a cwd
 *                                      (e.g. several apps in one directory). Omit for one
 *                                      simulator per cwd.
 * @param {function} [options.logger]   Diagnostics sink.
 * @returns {string} The leased simulator UDID.
 */
function leaseSimulator(options = {}) {
  assertDarwin("leaseSimulator");
  const args = {
    cwd: resolveCwd(options.cwd),
    ownerRoot: options.ownerRoot ? fs.realpathSync(path.resolve(options.ownerRoot)) : "",
    runtime: options.runtime || process.env.SIMLEASE_RUNTIME || process.env.IOS_SIM_RUNTIME || "latest",
    deviceType:
      options.deviceType || process.env.SIMLEASE_DEVICE_TYPE || process.env.IOS_SIM_DEVICE_TYPE || "",
    label: options.label || process.env.SIMLEASE_LABEL || "simlease",
    name: options.name == null ? "" : String(options.name),
    logger: options.logger,
  };

  acquireLock();
  try {
    return createOrReuseLease(args);
  } finally {
    releaseLock();
  }
}

function createOrReuseLease(args) {
  const catalog = loadSimulatorCatalog();
  const runtime = selectRuntime(catalog.runtimes, args.runtime);
  const deviceType = selectDeviceType(catalog.devicetypes, args.deviceType);
  const worktreeRoot = args.ownerRoot || getWorktreeRoot(args.cwd);
  const namePrefix = buildNamePrefix({
    label: args.label,
    worktreeRoot,
    name: args.name,
  });
  const leaseKey = resolveLeaseKey({ cwd: args.cwd, runtime, deviceType, namePrefix });

  let state = pruneLeaseState(readLeaseState(), args);
  const existing = state.leases[leaseKey];
  if (existing && existing.udid) {
    const device = readDeviceInfo(existing.udid);
    if (device) {
      existing.updatedAt = new Date().toISOString();
      writeLeaseState(state);
      return existing.udid;
    }
    delete state.leases[leaseKey];
  }

  const existingDevice = findExistingDevice(catalog.devices, runtime.identifier, namePrefix);
  const createdOrReused = existingDevice || createDevice({ runtime, deviceType, namePrefix });

  state.leases[leaseKey] = {
    cwd: args.cwd,
    ownerRoot: worktreeRoot,
    runtime: runtime.identifier,
    deviceType: deviceType.identifier,
    udid: createdOrReused.udid,
    namePrefix,
    updatedAt: new Date().toISOString(),
    runtimeSortValue: runtimeSortValue(runtime),
  };
  writeLeaseState(state);
  return createdOrReused.udid;
}

/**
 * Boot a simulator and return its UDID, blocking until boot completes.
 * If no UDID is given, leases one first (same options as leaseSimulator).
 *
 * @param {object} [options]
 * @param {string}  [options.udid]    UDID to boot (skips leasing).
 * @param {boolean} [options.focus]   Bring Simulator.app to the device.
 * @param {boolean} [options.verbose] Print diagnostics to stderr.
 * @param {...}     options.*         Any leaseSimulator option, used when udid is omitted.
 * @returns {string} The booted simulator UDID.
 */
function bootSimulator(options = {}) {
  assertDarwin("bootSimulator");
  const log = (m) => options.verbose && process.stderr.write(`[simboot] ${m}\n`);

  const udid = options.udid || leaseSimulator(options);

  log(`Booting ${udid}`);
  run("xcrun", ["simctl", "boot", udid], { allowFailure: true });
  run("xcrun", ["simctl", "bootstatus", udid, "-b"]);

  if (options.focus) {
    log(`Focusing Simulator.app on ${udid}`);
    run("open", ["-a", "Simulator", "--args", "-CurrentDeviceUDID", udid], {
      allowFailure: true,
    });
  }
  return udid;
}

/** Prune stale lease entries. Returns the number removed. */
function prune({ logger } = {}) {
  acquireLock();
  try {
    const before = readLeaseState();
    const beforeCount = Object.keys(before.leases || {}).length;
    const after = pruneLeaseState(before, { logger });
    writeLeaseState(after);
    return beforeCount - Object.keys(after.leases || {}).length;
  } finally {
    releaseLock();
  }
}

/** Release (forget) all leases keyed to a directory. Returns true if any changed. */
function release({ cwd, logger } = {}) {
  const target = resolveCwd(cwd);
  acquireLock();
  try {
    const pruned = pruneLeaseState(readLeaseState(), { logger });
    const result = releaseLeasesForCwd(pruned, target, { logger });
    writeLeaseState(result.state);
    return result.changed;
  } finally {
    releaseLock();
  }
}

function assertDarwin(fn) {
  if (process.platform !== "darwin") {
    throw new Error(`${fn}: iOS simulators are only available on macOS.`);
  }
}

module.exports = {
  leaseSimulator,
  bootSimulator,
  prune,
  release,
  leaseDir,
  // Exposed for unit testing the pure selection logic.
  _internal: {
    selectRuntime,
    selectDeviceType,
    cmpVersionDesc,
    normalizeVersionSpec,
    slugify,
    buildNamePrefix,
  },
};

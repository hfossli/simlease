"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const sim = require("../index.js");
const { selectRuntime, selectDeviceType, cmpVersionDesc, normalizeVersionSpec, slugify, buildNamePrefix } =
  sim._internal;

const RUNTIMES = [
  { identifier: "com.apple.CoreSimulator.SimRuntime.iOS-18-2", version: "18.2", name: "iOS 18.2", isAvailable: true },
  { identifier: "com.apple.CoreSimulator.SimRuntime.iOS-17-5", version: "17.5", name: "iOS 17.5", isAvailable: true },
  { identifier: "com.apple.CoreSimulator.SimRuntime.iOS-16-4", version: "16.4", name: "iOS 16.4", isAvailable: false },
  { identifier: "com.apple.CoreSimulator.SimRuntime.watchOS-11-0", version: "11.0", name: "watchOS 11", isAvailable: true },
];

const DEVICE_TYPES = [
  { identifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro", name: "iPhone 16 Pro" },
  { identifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-15", name: "iPhone 15" },
  { identifier: "com.apple.CoreSimulator.SimDeviceType.iPad-Air", name: "iPad Air" },
];

test("selectRuntime picks the newest available iOS runtime by default", () => {
  const r = selectRuntime(RUNTIMES, "latest");
  assert.strictEqual(r.version, "18.2");
});

test("selectRuntime ignores unavailable and non-iOS runtimes", () => {
  const onlyOld = RUNTIMES.filter((r) => r.version !== "18.2");
  const r = selectRuntime(onlyOld, "latest");
  assert.strictEqual(r.version, "17.5"); // 16.4 unavailable, watchOS excluded
});

test("selectRuntime matches a version spec", () => {
  assert.strictEqual(selectRuntime(RUNTIMES, "17.5").version, "17.5");
  assert.strictEqual(selectRuntime(RUNTIMES, "iOS 17.5").version, "17.5");
});

test("selectRuntime matches an exact identifier", () => {
  const r = selectRuntime(RUNTIMES, "com.apple.CoreSimulator.SimRuntime.iOS-17-5");
  assert.strictEqual(r.version, "17.5");
});

test("selectRuntime throws for an unknown spec", () => {
  assert.throws(() => selectRuntime(RUNTIMES, "99.9"), /not found/);
});

test("selectDeviceType prefers a known iPhone by default", () => {
  assert.strictEqual(selectDeviceType(DEVICE_TYPES, "").name, "iPhone 16 Pro");
});

test("selectDeviceType matches by name and fuzzy", () => {
  assert.strictEqual(selectDeviceType(DEVICE_TYPES, "iPhone 15").name, "iPhone 15");
  assert.strictEqual(selectDeviceType(DEVICE_TYPES, "ipad").name, "iPad Air");
});

test("selectDeviceType throws for an unknown name", () => {
  assert.throws(() => selectDeviceType(DEVICE_TYPES, "Pixel"), /not found/);
});

test("cmpVersionDesc sorts descending", () => {
  assert.ok(cmpVersionDesc("18.2", "17.5") < 0);
  assert.ok(cmpVersionDesc("17.5", "18.2") > 0);
  assert.strictEqual(cmpVersionDesc("18.0", "18.0"), 0);
});

test("normalizeVersionSpec strips an ios prefix", () => {
  assert.strictEqual(normalizeVersionSpec("iOS 18.2"), "18.2");
  assert.strictEqual(normalizeVersionSpec("ios-17.5"), "17.5");
});

test("slugify lowercases and collapses non-alphanumerics", () => {
  assert.strictEqual(slugify("iPhone 16 Pro!"), "iphone-16-pro");
});

test("buildNamePrefix omits the name segment when no name is given", () => {
  const prefix = buildNamePrefix({ label: "simlease", worktreeRoot: "/Users/me/proj" });
  assert.strictEqual(prefix, "simlease-users-me-proj");
});

test("buildNamePrefix appends a slugified name segment when given", () => {
  const root = "/Users/me/proj";
  const web = buildNamePrefix({ label: "simlease", worktreeRoot: root, name: "web" });
  const api = buildNamePrefix({ label: "simlease", worktreeRoot: root, name: "api" });
  assert.strictEqual(web, "simlease-users-me-proj-web");
  assert.notStrictEqual(web, api);
});

function withTempLeaseDir(run) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "simlease-test-"));
  const prev = process.env.SIMLEASE_LEASE_DIR;
  process.env.SIMLEASE_LEASE_DIR = path.join(tmp, "cache");
  try {
    return run(tmp);
  } finally {
    if (prev === undefined) delete process.env.SIMLEASE_LEASE_DIR;
    else process.env.SIMLEASE_LEASE_DIR = prev;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test("prune on empty store removes nothing", () => {
  withTempLeaseDir(() => {
    assert.strictEqual(sim.prune(), 0);
  });
});

test("release with no matching leases reports no change", () => {
  withTempLeaseDir((tmp) => {
    const dir = fs.mkdtempSync(path.join(tmp, "wt-"));
    assert.strictEqual(sim.release({ cwd: dir }), false);
  });
});

test("leaseSimulator refuses to run off macOS", { skip: process.platform === "darwin" }, () => {
  assert.throws(() => sim.leaseSimulator(), /only available on macOS/);
});

test("CLI --help exits cleanly", () => {
  const bin = path.join(__dirname, "..", "bin", "simlease.js");
  const out = execFileSync(process.execPath, [bin, "--help"], { encoding: "utf8" });
  assert.match(out, /simlease \[options\]/);
});

test("CLI rejects unknown arguments", () => {
  const bin = path.join(__dirname, "..", "bin", "simlease.js");
  assert.throws(() =>
    execFileSync(process.execPath, [bin, "--nope"], { encoding: "utf8", stdio: "pipe" })
  );
});

for (const flag of ["--name", "--label"]) {
  test(`CLI accepts ${flag} (does not treat it as unknown)`, () => {
    const bin = path.join(__dirname, "..", "bin", "simlease.js");
    try {
      execFileSync(process.execPath, [bin, flag, "x"], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      // Off macOS (or without Xcode) the lease step fails — that's fine. What we
      // assert is that arg parsing accepted the flag rather than rejecting it.
      assert.doesNotMatch(String(error.stderr || ""), /Unknown argument/);
    }
  });
}

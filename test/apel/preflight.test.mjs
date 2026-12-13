// Deterministic preflight coverage: zero-model doctor output shape.
// The live PEW version and provider CLIs vary by host, so assertions
// pin the contract (10 capabilities, no model invocation, first
// executable phase consistent with statuses), not host specifics.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { commandPath } from "../../scripts/apel/preflight.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("commandPath finds extensionless executables on PATH", () => {
  const dir = mkdtempSync(join(tmpdir(), "apel-path-"));
  try {
    writeFileSync(join(dir, "fake-tool"), "");
    assert.equal(commandPath("fake-tool", dir), join(dir, "fake-tool"));
    assert.equal(commandPath("fake-tool", join(dir, "empty")), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("apel preflight --json reports capabilities without invoking models", () => {
  const script = join(repoRoot, "scripts/apel/preflight.mjs");
  const res = spawnSync(process.execPath, [script, "--json"], { cwd: repoRoot, encoding: "utf8" });
  const report = JSON.parse(res.stdout);
  assert.equal(report.tool, "apel-preflight");
  assert.equal(report.modelsInvoked, 0);
  assert.equal(typeof report.apel.version, "string");
  assert.equal(report.capabilities.length, 10);
  const byName = Object.fromEntries(report.capabilities.map((c) => [c.name, c.status]));
  for (const name of ["verifyOwnerDecision", "verifyLocalCheck", "verifyGga", "verifyRelease", "executeRelease"]) {
    assert.ok(["AVAILABLE", "MISSING"].includes(byName[name]), `${name} status ${byName[name]}`);
  }
  const discoverReady = byName.dataSearch === "AVAILABLE" && byName.restrictPublishCapability === "AVAILABLE" && byName.restrictTestCapability === "AVAILABLE";
  assert.equal(report.firstExecutablePhase, discoverReady ? "Discover" : null);
  assert.equal(res.status, report.firstExecutablePhase ? 0 : 1);
});

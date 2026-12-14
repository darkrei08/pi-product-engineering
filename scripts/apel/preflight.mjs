#!/usr/bin/env node
// APEL capability preflight: zero-model doctor for the lifecycle
// authorization gate (docs/apel/capability-matrix.md, ADR 0003).
// Reports, per trusted ctx capability, whether the installed
// pi-extensible-workflows runtime provides it natively or the APEL
// Wave A adapter can compose it from native host channels
// (shell/tools). Never invokes a model, never starts providers or
// browsers, never runs discovery or composition itself.
import { existsSync, readFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CAPABILITIES = [
  { name: "dataSearch", adapter: "tools.research_search (canonical); transitional fallback tools.exa|web_search + pi-data-search CLI via shell" },
  { name: "gitSubject", adapter: "fixed git commands via shell" },
  { name: "resolvePackageScripts", adapter: "on-disk package.json in trusted extension code" },
  { name: "restrictPublishCapability", adapter: "Discover-only tool-ceiling narrowing in wrapped agent" },
  { name: "restrictTestCapability", adapter: "Discover-only tool-ceiling narrowing in wrapped agent" },
  { name: "verifyOwnerDecision", adapter: null },
  { name: "verifyLocalCheck", adapter: null },
  { name: "verifyGga", adapter: null },
  { name: "verifyRelease", adapter: null },
  { name: "executeRelease", adapter: null },
];

function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

export function resolvePewDir(repoRoot) {
  const candidates = [
    process.env.APEL_PEER_WORKFLOWS_DIR,
    join(repoRoot, "node_modules", "pi-extensible-workflows"),
    join(process.env.HOME ?? "", ".pi", "agent", "npm", "node_modules", "pi-extensible-workflows"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "package.json"))) return resolve(candidate);
  }
  return null;
}

// Native exposure point: the frozen context whitelist PEW passes
// to registered workflow functions in registry invokeFunction:
// `Object.freeze({ run: context.run, settings: ..., ... })`.
// A capability counts as NATIVE only if it is a key of that
// whitelist; a mere textual mention anywhere in the package does
// not count (comments or error strings would false-positive).
function pewContextWhitelist(pewDir) {
  const candidates = [join(pewDir, "dist/src/registry.js"), join(pewDir, "src/registry.ts")];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    let text;
    try { text = readFileSync(file, "utf8"); } catch { continue; }
    const start = text.indexOf("Object.freeze({ run:");
    if (start === -1) continue;
    const segment = text.slice(start, start + 1200);
    const keys = new Set();
    for (const m of segment.matchAll(/(\w+):\s*context\.\w+/g)) keys.add(m[1]);
    const evidence = segment.match(/context\.evidence\s*\?\s*\{\s*(\w+):/);
    if (evidence) keys.add(evidence[1]);
    return keys;
  }
  return new Set();
}
function pewProvidesCapability(whitelist, name) {
  return whitelist.has(name);
}

export function commandPath(name, pathEnv = process.env.PATH ?? "") {
  // Extensionless PATH lookup via the stdlib delimiter; no shell
  // (`command -v` is POSIX-only). Limitation: on Windows this does
  // not append PATHEXT extensions (git.exe etc.), so Windows hosts
  // may under-report providers as missing. That direction is
  // fail-safe for a doctor (MISSING, never false AVAILABLE) and is
  // recorded in docs/apel/capability-matrix.md (Windows: NOT RUN).
  for (const dir of pathEnv.split(delimiter)) {
    if (dir === "") continue;
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function piDataSearchBin() {
  const envBin = process.env.APEL_PI_DATA_SEARCH_BIN;
  if (envBin && envBin.trim() !== "") return envBin.trim();
  const onPath = commandPath("pi-data-search");
  if (onPath) return onPath;
  const candidate = join(process.env.HOME ?? "", ".agents/skills/pi-data-search/bin/search.mjs");
  return existsSync(candidate) ? candidate : null;
}

export function collectPreflight(repoRoot) {
  const repoPkg = readJson(join(repoRoot, "package.json")) ?? {};
  const pewDir = resolvePewDir(repoRoot);
  const pewPkg = pewDir ? readJson(join(pewDir, "package.json")) : null;
  const bin = piDataSearchBin();
  const git = commandPath("git");
  const gga = commandPath("gga");
  const whitelist = pewDir ? pewContextWhitelist(pewDir) : new Set();
  const capabilities = CAPABILITIES.map(({ name, adapter }) => {
    const native = pewProvidesCapability(whitelist, name);
    let status = "MISSING";
    let basis = "absent from installed pi-extensible-workflows runtime; no APEL-side composition";
    if (native) { status = "AVAILABLE"; basis = "key in the frozen workflow-function context whitelist of installed pi-extensible-workflows"; }
    else if (adapter && name === "dataSearch" && bin) { status = "NOT VERIFIED"; basis = `adapter: ${adapter}; pi-data-search CLI at ${bin}; session research tool (research_search preferred, exa/web_search transitional) and its provider/credential cannot be probed zero-model from outside a session`; }
    else if (adapter && name === "gitSubject" && git) { status = "AVAILABLE"; basis = `adapter: ${adapter}; git at ${git}`; }
    else if (adapter && name === "resolvePackageScripts") { status = "AVAILABLE"; basis = `adapter: ${adapter}`; }
    else if (adapter && (name === "restrictPublishCapability" || name === "restrictTestCapability")) { status = "AVAILABLE"; basis = `adapter: ${adapter} (Discover only; all other steps and publish grants stay fail-closed)`; }
    else if (adapter && name === "dataSearch") { status = "NOT VERIFIED"; basis = `adapter: ${adapter}; pi-data-search CLI not located (APEL_PI_DATA_SEARCH_BIN, PATH, or ~/.agents/skills/pi-data-search/bin/search.mjs) but the canonical research_search session path does not need it; session tool/provider cannot be probed zero-model from outside a session`; }
    return { name, status, basis, ...(adapter ? { adapter } : {}) };
  });
  const byName = Object.fromEntries(capabilities.map((c) => [c.name, c.status]));
  const discoverReady = byName.dataSearch === "AVAILABLE" && byName.restrictPublishCapability === "AVAILABLE" && byName.restrictTestCapability === "AVAILABLE";
  // Note: with the Wave A adapter, Discover is runtime-reachable in a
  // session that provides a discovery tool; the doctor cannot prove
  // that from outside, so firstExecutablePhase stays null until a
  // live run passes (see docs/apel/capability-matrix.md).
  return {
    tool: "apel-preflight",
    apel: { name: repoPkg.name ?? null, version: repoPkg.version ?? null },
    piExtensibleWorkflows: pewDir ? { version: pewPkg?.version ?? null, path: pewDir } : { version: null, path: null },
    providers: {
      piDataSearchCli: bin,
      git,
      gga,
    },
    capabilities,
    firstExecutablePhase: discoverReady ? "Discover" : null,
    blockedPhases: {
      Define: "reachable only with a typed research_note from a real Discover run",
      Design: "same transitive gate",
      Build: "same transitive gate",
      Verify: "requires ctx.verifyLocalCheck for bypass and host-enforced scoped production tests; NOT VERIFIED",
      Launch: "requires ctx.verifyGga, ctx.verifyRelease, ctx.executeRelease from the host; MISSING",
      Learn: "requires ctx.verifyRelease from the host; MISSING",
    },
    modelsInvoked: 0,
  };
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const report = collectPreflight(repoRoot);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`APEL ${report.apel.version} preflight (zero-model)`);
    console.log(`pi-extensible-workflows ${report.piExtensibleWorkflows.version ?? "NOT FOUND"} ${report.piExtensibleWorkflows.path ?? ""}`);
    for (const cap of report.capabilities) console.log(`${cap.name}: ${cap.status} - ${cap.basis}`);
    console.log(`first executable phase: ${report.firstExecutablePhase ?? "none"}`);
  }
  process.exit(report.firstExecutablePhase ? 0 : 1);
}

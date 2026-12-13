// Live e2e for apelLifecycle (ticket #19). Gated: skipped unless
// APEL_LIVE_E2E=1, so default `node --test` never spawns a model or spends
// quota. When enabled it spawns a real headless `pi` session
// (`--print --mode json`, never bare `-p`), loads pi-extensible-workflows
// plus this repo's apel extension, and proves the registered
// `apelLifecycle` function actually executes: catalog call, workflow script
// invocation, terminal result {step, artifact, skipped, result}, and a
// completed `apel-Discover` child assistant turn correlated to the
// workflow start/end window. Minimum 2 model calls (root + 1 child).
//
// Bare-import gotcha: extensions/apel-lifecycle/index.js imports bare
// `pi-extensible-workflows`, which is not in this repo's node_modules. The
// harness symlinks the installed package into a temp node_modules/ and loads
// a copy of the extension from inside that temp tree so resolution walks up
// to the symlink.
//
// Fallback if the print-mode path breaks: pi-extensible-workflows exports
// createLocalPiSession() (dist/src/index.js / agent-execution.js), a
// programmatic real Pi session with extensions bound, usable from a node
// test without a top-level model turn (session.dispose() required). It still
// launches real child agents (same child-call quota) but removes root-model
// nondeterminism. The unit test in extensions/apel-lifecycle/ remains the
// CI gate either way.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const enabled = process.env.APEL_LIVE_E2E === "1";
const TIMEOUT_MS = 180_000;

function terminate(child, signal = "SIGTERM") {
  try {
    if (child.pid && process.platform !== "win32") process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch {
    // Already exited.
  }
}

function parseLines(lines) {
  const events = [];
  for (const line of lines) {
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object" && !Array.isArray(value)) events.push(value);
    } catch {
      // Non-JSON diagnostic line: preserved in the trace, ignored here.
    }
  }
  return events;
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return "";
  return result.content
    .filter((part) => part && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");
}

// Find the terminal apelLifecycle output object anywhere inside a tool
// result: foreground workflow results may carry it in details.value or as
// JSON text content, so search both shapes recursively.
function findLifecycleResult(value, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return null;
  seen.add(value);
  if (value.step === "Discover" && value.artifact === "Research note") return value;
  if (typeof value === "string") return null;
  for (const child of Object.values(value)) {
    const found = findLifecycleResult(child, seen);
    if (found) return found;
  }
  return null;
}

function extractLifecycleResult(workflowEnd) {
  if (!workflowEnd) return null;
  const direct = findLifecycleResult(workflowEnd.result?.details?.value);
  if (direct) return direct;
  const found = findLifecycleResult(workflowEnd.result);
  if (found) return found;
  try {
    return findLifecycleResult(JSON.parse(textOf(workflowEnd.result)));
  } catch {
    return null;
  }
}

test("live pi session executes apelLifecycle and returns the Discover route", { skip: !enabled, timeout: TIMEOUT_MS }, async () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const pkgRoot = process.env.APEL_LIVE_E2E_WORKFLOWS_PKG
    ? resolve(process.env.APEL_LIVE_E2E_WORKFLOWS_PKG)
    : join(process.env.HOME ?? tmpdir(), ".pi", "agent", "npm", "node_modules", "pi-extensible-workflows");
  const sourceAgentDir = process.env.APEL_LIVE_E2E_SOURCE_AGENT_DIR
    ?? process.env.PI_WORKFLOW_EVAL_SOURCE_AGENT_DIR
    ?? join(process.env.HOME ?? tmpdir(), ".pi", "agent");

  assert.ok(existsSync(join(pkgRoot, "dist/src/index.js")), `pi-extensible-workflows package not found at ${pkgRoot} (override APEL_LIVE_E2E_WORKFLOWS_PKG)`);
  assert.ok(existsSync(join(sourceAgentDir, "auth.json")), `auth.json not found in ${sourceAgentDir} (override APEL_LIVE_E2E_SOURCE_AGENT_DIR)`);

  // Model: APEL_LIVE_E2E_MODEL as "provider/id" or bare id (provider from
  // APEL_LIVE_E2E_PROVIDER). R3-02 (#23): never blindly trust the old
  // hardcoded default. The pre-flight (pi-model-fit probe, 2026-12-11)
  // found `openai-codex` native lists zero models here and
  // `cliproxyapi/go/deepseek-v4.1-flash` is quota-blocked, while
  // `cliproxyapi/gpt-5.6-luna` completed a root no-tool probe but workflow
  // children (noExtensions) reject it UNKNOWN_MODEL (proven 2026-12-11,
  // workflow state failed, runId in trace).
  // is native (visible with --no-extensions) and probe-verified. cliproxyapi is
  // extension-registered for the root; workflow child sessions load with
  // noExtensions, so the child-model resolution is asserted from trace
  // events below instead of assumed. Override via env when quota moves.
  const modelSpec = process.env.APEL_LIVE_E2E_MODEL ?? "opencode-go/iceman-contributor-free";
  const slash = modelSpec.indexOf("/");
  const provider = slash > 0 ? modelSpec.slice(0, slash) : (process.env.APEL_LIVE_E2E_PROVIDER ?? "cliproxyapi");
  const model = slash > 0 ? modelSpec.slice(slash + 1) : modelSpec;

  const root = mkdtempSync(join(tmpdir(), "apel-live-e2e-"));
  const agentDir = join(root, "agent");
  const sessionDir = join(root, "sessions");
  const workdir = join(root, "work");
  const traceDir = process.env.APEL_LIVE_E2E_TRACE_DIR
    ? resolve(process.env.APEL_LIVE_E2E_TRACE_DIR)
    : mkdtempSync(join(tmpdir(), "apel-live-e2e-trace-"));
  const tracePath = join(traceDir, "trace.jsonl");

  let child;
  let timedOut = false;
  try {
    mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
    mkdirSync(workdir, { recursive: true, mode: 0o700 });
    mkdirSync(traceDir, { recursive: true, mode: 0o700 });

    for (const name of ["auth.json", "models.json", "cliproxyapi.json", "settings.json"]) {
      const source = join(sourceAgentDir, name);
      if (existsSync(source)) {
        copyFileSync(source, join(agentDir, name));
        chmodSync(join(agentDir, name), 0o600);
      }
    }
    assert.ok(existsSync(join(agentDir, "auth.json")), `Missing ${join(agentDir, "auth.json")}`);

    // Temp tree: node_modules/pi-extensible-workflows -> installed package,
    // extension copy inside the tree so its bare import resolves via symlink.
    mkdirSync(join(root, "node_modules"), { recursive: true });
    symlinkSync(pkgRoot, join(root, "node_modules", "pi-extensible-workflows"), "dir");
    const extDir = join(root, "ext", "apel-lifecycle");
    mkdirSync(extDir, { recursive: true });
    copyFileSync(join(repoRoot, "extensions/apel-lifecycle/index.js"), join(extDir, "index.js"));

    const workflowSkill = join(pkgRoot, "skills/pi-extensible-workflows/SKILL.md");
    assert.ok(existsSync(workflowSkill), `workflow skill not found at ${workflowSkill}`);

    // cliproxyapi is a custom provider registered by an extension
    // (@router-for-me/pi-cliproxyapi-provider); explicit -e paths still load
    // under --no-extensions. Only needed for that provider — skip silently
    // when the package is absent or another provider is selected.
    const proxyExt = join(process.env.HOME ?? tmpdir(), ".pi", "agent", "npm", "node_modules", "@router-for-me", "pi-cliproxyapi-provider", "extensions", "index.ts");
    const extraExtensions = provider === "cliproxyapi" && existsSync(proxyExt) ? ["--extension", proxyExt] : [];
    // Wave A discovery: the composed ctx.dataSearch calls tools.exa
    // host-side, so the exa-providing extension must be loaded
    // explicitly under --no-extensions (same pattern as cliproxyapi
    // above). Without it the run fails closed with
    // "tools.exa is not a tool this session can call".
    const exaExt = join(process.env.HOME ?? tmpdir(), ".pi", "agent", "git", "github.com", "gwelinder", "pi-extension-pack", "extensions", "exa", "index.ts");
    if (existsSync(exaExt)) extraExtensions.push("--extension", exaExt);

    const script = 'return await apelLifecycle({inputKind:"idea_no_evidence", task:"Write a research note outline for a fixture idea."})';
    const prompt = [
      "Call the workflow_catalog tool once to confirm apelLifecycle is registered.",
      `Then call the workflow tool exactly once, foreground:true, no budget, omit timeoutMs, name "apel-e2e", with inline script exactly: ${script}`,
      "Then reply with only the returned step, artifact, skipped, and result values.",
      "Do not implement the task yourself; use the workflow tool.",
    ].join("\n");

    const args = [
      "--offline", "--no-extensions",
      "--extension", join(pkgRoot, "dist/src/index.js"),
      "--extension", join(extDir, "index.js"),
      ...extraExtensions,
      "--no-skills", "--skill", workflowSkill,
      "--no-context-files", "--no-prompt-templates", "--no-themes", "--no-approve",
      "--tools", "read,grep,find,ls,workflow,workflow_catalog,exa,web_search",
      "--provider", provider, "--model", model, "--thinking", "low",
      "--mode", "json", "--session-dir", sessionDir, "--session-id", randomUUID(),
      "--print", prompt,
    ];

    const lines = [];
    let buffer = "";
    let stderr = "";
    child = spawn(process.env.APEL_LIVE_E2E_PI ?? "pi", args, {
      cwd: workdir,
      env: {
        ...process.env,
        HOME: root,
        PI_CODING_AGENT_DIR: agentDir,
        PI_CODING_AGENT_SESSION_DIR: sessionDir,
        PI_OFFLINE: "1",
        PI_SKIP_VERSION_CHECK: "1",
        PI_TELEMETRY: "0",
      },
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const complete = buffer.split("\n");
      buffer = complete.pop() ?? "";
      for (const line of complete) if (line) lines.push(line);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      terminate(child, "SIGTERM");
      setTimeout(() => terminate(child, "SIGKILL"), 10_000).unref?.();
    }, TIMEOUT_MS);
    timer.unref?.();

    let exitCode;
    try {
      exitCode = await new Promise((resolveClose, reject) => {
        child.once("error", reject);
        child.once("close", resolveClose);
      });
    } finally {
      clearTimeout(timer);
    }
    if (buffer) lines.push(buffer);
    // Redact before writing: a credential-bearing trace must never
    // reach disk, even when the test then fails.
    const credentialPattern = /sk-[A-Za-z0-9]|Bearer\s+[A-Za-z0-9._-]{12,}|"apiKey"\s*:\s*"[^"]+"/;
    const joinedTrace = `${lines.join("\n")}\n`;
    const traceRedacted = credentialPattern.test(joinedTrace);
    writeFileSync(tracePath, traceRedacted ? "[trace redacted: credential pattern detected before write]\n" : joinedTrace, { mode: 0o600 });
    process.stdout.write(`APEL live e2e trace: ${tracePath}\n`);

    const fail = (message) => assert.fail(`${message}\nTrace: ${tracePath}\nstderr: ${stderr.slice(0, 2000)}`);
    if (timedOut) fail(`pi did not finish within ${TIMEOUT_MS}ms (killed process group on timeout)`);
    if (exitCode !== 0) fail(`pi exited ${String(exitCode)} before completing the workflow run`);

    const events = parseLines(lines);
    const starts = events.filter((e) => e.type === "tool_execution_start");
    const catalogCalls = starts.filter((e) => e.toolName === "workflow_catalog");
    assert.ok(catalogCalls.length > 0, `workflow_catalog was not called. Trace: ${tracePath}`);

    const workflowStart = starts.find((e) => e.toolName === "workflow");
    assert.ok(workflowStart, `workflow tool was not called. Trace: ${tracePath}`);
    assert.equal(typeof workflowStart.args?.script, "string", `Expected an inline workflow script. Trace: ${tracePath}`);
    assert.match(workflowStart.args.script, /apelLifecycle\s*\(/, `Workflow script did not call apelLifecycle. Trace: ${tracePath}`);

    const workflowEnd = events.find(
      (e) => e.type === "tool_execution_end" && e.toolName === "workflow" && e.toolCallId === workflowStart.toolCallId,
    ) ?? events.find((e) => e.type === "tool_execution_end" && e.toolName === "workflow");
    assert.ok(workflowEnd, `workflow tool never completed. Trace: ${tracePath}`);
    assert.notEqual(workflowEnd.isError, true, `workflow tool reported an error. Trace: ${tracePath}`);
    assert.equal(workflowEnd.toolCallId, workflowStart.toolCallId, `workflow end not correlated to its start call id. Trace: ${tracePath}`);

    const output = extractLifecycleResult(workflowEnd);
    assert.ok(output, `terminal workflow result missing step/artifact. Trace: ${tracePath}`);
    assert.equal(output.step, "Discover");
    assert.equal(output.artifact, "Research note");
    assert.deepEqual(output.skipped, []);
    const result = output.result;
    // R3-02 hardening: an error payload must never masquerade as a result.
    // Reject {error|isError|code>=400} shapes and empty/blank values.
    const resultText = typeof result === "string" ? result : JSON.stringify(result ?? "");
    assert.ok(
      result !== undefined && result !== null && !(typeof result === "string" && result.trim() === "")
        && !(typeof result === "object" && Object.keys(result).length === 0),
      `apelLifecycle result is empty. Trace: ${tracePath}`,
    );
    assert.doesNotMatch(resultText, /"(error|isError)"\s*:\s*(true|"[^"]+"|\{)/, `apelLifecycle result is an error payload. Trace: ${tracePath}`);
    assert.doesNotMatch(resultText.trim(), /^(error|failed|UNKNOWN_MODEL|quota|usage limit)/i, `apelLifecycle result looks like a provider error. Trace: ${tracePath}`);

    // Child execution proof, correlated to this workflow call: within
    // the event window between workflow toolExecutionStart and its
    // matching toolExecutionEnd (same toolCallId), require (a) an event
    // carrying the apel-Discover child label, (b) a completed assistant
    // message_end turn, and (c) model/provider evidence. A label string
    // elsewhere in the trace (for example echoed in the root prompt or
    // the workflow script) does not satisfy this.
    const rawTrace = readFileSync(tracePath, "utf8");
    assert.ok(rawTrace.length < 2_000_000, `trace exceeds 2MB bound (${rawTrace.length} bytes)`);
    assert.equal(traceRedacted, false, `trace contained a credential pattern and was redacted before write. Trace: ${tracePath}`);
    const startIndex = events.indexOf(workflowStart);
    const endIndex = events.indexOf(workflowEnd);
    assert.ok(startIndex >= 0 && endIndex > startIndex, `workflow start/end events not ordered in trace. Trace: ${tracePath}`);
    const windowEvents = events.slice(startIndex + 1, endIndex);
    const windowText = windowEvents.map((e) => JSON.stringify(e)).join("\n");
    assert.ok(windowText.includes("apel-Discover"), `child agent label apel-Discover not found between workflow start/end. Trace: ${tracePath}`);
    assert.ok(
      windowEvents.some((e) => e.type === "message_end" && e.message?.role === "assistant"),
      `no completed child assistant turn between workflow start/end. Trace: ${tracePath}`,
    );
    assert.ok(windowText.includes(model) || windowText.includes(provider), `selected model/provider (${provider}/${model}) not evidenced between workflow start/end. Trace: ${tracePath}`);
  } finally {
    if (child) terminate(child);
    rmSync(root, { recursive: true, force: true });
  }
});

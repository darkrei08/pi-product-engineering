// R3-10 (#31): isolated-install smoke for CI. Packs the real tarball,
// installs it into an unrelated directory, and runs the installed
// sampler/grader/verdict-check chain from that directory (no live
// model, no repo checkout on the resolution path). Fail-closed:
// every stage exits 1 on the first mismatch.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
const REQUIRED = [
  "package.json",
  "LICENSE",
  "scripts/apel/sample.mjs",
  "scripts/apel/grade.mjs",
  "scripts/apel/verdict-check.mjs",
  "scripts/apel/internal/text-png.mjs",
  "scripts/apel/NOTICES.md",
  "docs/apel/lifecycle-contracts.md",
  "docs/apel/visual-evidence-contract.md",
  "extensions/apel-lifecycle/index.js",
  "skills/apel-verdict-loop/SKILL.md",
];
const sha = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
function must(cond, msg) {
  if (!cond) throw new Error(msg);
}

function capturePpm() {
  const W = 100, H = 80;
  const px = new Uint8Array(W * H * 3);
  const fill = (x0, y0, w, h, rgb) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const o = (y * W + x) * 3; px[o] = rgb[0]; px[o + 1] = rgb[1]; px[o + 2] = rgb[2];
    }
  };
  fill(0, 0, W, H, [128, 128, 128]);
  fill(10, 10, 48, 20, [37, 99, 235]);
  fill(60, 10, 30, 20, [255, 255, 255]);
  return Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`, "ascii"), Buffer.from(px)]);
}

function main() {
  const tmp = mkdtempSync(join(tmpdir(), "apel-smoke-"));
  try {
    // 1. Real pack.
    const pack = run(NPM, ["pack", "--json", "--pack-destination", tmp], ROOT);
    must(pack.status === 0, `npm pack failed: ${pack.stderr}`);
    const packed = JSON.parse(pack.stdout);
    const info = Array.isArray(packed) ? packed[0] : Object.values(packed)[0];
    must(info?.filename, "npm pack --json unexpected output");
    const tgz = join(tmp, info.filename);
    must(existsSync(tgz), `tarball missing: ${tgz}`);
    console.log(`smoke: packed ${info.filename}`);

    // 2. Tarball contents.
    const list = run("tar", ["-tzf", tgz], tmp);
    must(list.status === 0, `tar list failed: ${list.stderr}`);
    const entries = new Set(list.stdout.split("\n").filter(Boolean).map((p) => p.replace(/^package\//, "")));
    for (const req of REQUIRED) must(entries.has(req), `tarball missing ${req}`);
    console.log(`smoke: tarball contents ok (${entries.size} files)`);

    // 3. Isolated install into an unrelated directory.
    const consumer = join(tmp, "consumer");
    mkdirSync(consumer);
    const inst = run(NPM, ["install", "--prefix", consumer, "--ignore-scripts", "--legacy-peer-deps", "--no-audit", "--no-fund", tgz], consumer);
    must(inst.status === 0, `isolated install failed: ${inst.stderr}`);
    const installed = join(consumer, "node_modules", "pi-product-engineering");
    for (const req of REQUIRED) must(existsSync(join(installed, req)), `installed package missing ${req}`);
    const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
    must(manifest.pi?.extensions?.[0] && existsSync(join(installed, manifest.pi.extensions[0])), "pi.extensions entry does not resolve in install");
    must(manifest.pi?.skills?.[0] && existsSync(join(installed, manifest.pi.skills[0], "SKILL.md")), "pi.skills entry does not resolve in install");
    console.log("smoke: isolated install ok, pi entries resolve");

    // 4. Installed chain from the unrelated cwd (no repo on path).
    const bundleDir = join(consumer, "bundle");
    mkdirSync(bundleDir);
    const captureBytes = capturePpm();
    writeFileSync(join(bundleDir, "capture.ppm"), captureBytes);
    const sampleSpec = {
      controls: [
        { id: "button", role: "button", rect: { x: 10, y: 10, w: 48, h: 20 } },
        { id: "input", role: "input", rect: { x: 60, y: 10, w: 30, h: 20 } },
      ],
    };
    writeFileSync(join(bundleDir, "sample-spec.json"), JSON.stringify(sampleSpec));
    const sample = run(process.execPath, [join(installed, "scripts/apel/sample.mjs"), "capture.ppm", "sample-spec.json"], bundleDir);
    must(sample.status === 0, `installed sampler failed: ${sample.stderr}`);
    const sampled = JSON.parse(sample.stdout);
    const button = sampled.controls.find((c) => c.id === "button");
    must(button?.source === "screenshot" && button.hex === "#2563EB", `unexpected sampled button token: ${JSON.stringify(button)}`);
    console.log("smoke: installed sampler measured button #2563EB");

    const artifact = {
      meta: { size: sampled.meta.size },
      controls: sampled.controls,
      rects: sampleSpec.controls.map((c) => ({ id: c.id, ...c.rect })),
    };
    const artifactBytes = Buffer.from(JSON.stringify(artifact));
    writeFileSync(join(bundleDir, "artifact.json"), artifactBytes);
    const gradeSpec = { task_id: "apel/smoke", checks: [{ id: "c1", kind: "contrast", fg_ref: "controls.button.hex", bg_ref: "controls.input.hex", min: 4.5 }] };
    const gradeSpecBytes = Buffer.from(JSON.stringify(gradeSpec));
    writeFileSync(join(bundleDir, "grader-spec.json"), gradeSpecBytes);
    const grade = run(process.execPath, [join(installed, "scripts/apel/grade.mjs"), "--spec", "grader-spec.json", "--artifact", "artifact.json", "--out", "grader-report.json"], bundleDir);
    must(grade.status === 0, `installed grader failed: ${grade.stderr}`);
    const graderBytes = readFileSync(join(bundleDir, "grader-report.json"));
    const graderReport = JSON.parse(graderBytes.toString("utf8"));
    must(graderReport.verdict === "pass" && graderReport.task_id === "apel/smoke", `unexpected grader verdict: ${graderReport.verdict}`);
    must(graderReport.artifact_sha256 === sha(artifactBytes), "grader artifact_sha256 does not bind artifact bytes");
    console.log("smoke: installed grader pass, report bound to artifact");

    // 5. Installed verdict-check over a coherent 1-round ledger.
    const NOW = Date.now();
    const at = (min) => new Date(NOW + min * 60000).toISOString();
    const stamp = (name, min) => { const d = new Date(NOW + min * 60000); utimesSync(join(bundleDir, name), d, d); };
    stamp("capture.ppm", -60); stamp("grader-spec.json", -50); stamp("artifact.json", -45); stamp("grader-report.json", -30);
    const ledger = {
      taskId: "apel/smoke",
      verdict: "pass",
      rounds: 1,
      judge: { role: "judge", readOnly: true, freshContext: true, mutations: [] },
      askGate: { confirmations: [{ round: 1, confirmedBy: "operator", confirmedAt: at(-270), fixSet: ["F1"] }] },
      initialBlocking: ["F1"],
      iterations: [{ round: 1, blocking: [], improved: true, appliedAt: at(-240), appliedFixes: ["F1"] }],
      blocking: [],
      evidence: [
        { kind: "capture", ref: "capture.ppm", hash: sha(captureBytes), capturedAt: at(-60), viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } },
        { kind: "grader", ref: "grader-report.json", hash: sha(graderBytes), capturedAt: at(-30) },
        { kind: "artifact", ref: "artifact.json", hash: sha(artifactBytes), capturedAt: at(-45) },
        { kind: "spec", ref: "grader-spec.json", hash: sha(gradeSpecBytes), capturedAt: at(-50) },
      ],
    };
    writeFileSync(join(bundleDir, "ledger.json"), JSON.stringify(ledger));
    const check = run(process.execPath, [join(installed, "scripts/apel/verdict-check.mjs"), "--ledger", "ledger.json", "--out", "verdict-report.json"], bundleDir);
    must(check.status === 0, `installed verdict-check failed: ${check.stderr} ${check.stdout}`);
    const verdictReport = JSON.parse(readFileSync(join(bundleDir, "verdict-report.json"), "utf8"));
    must(verdictReport.verdict === "pass" && verdictReport.reasons.length === 0, `unexpected verdict: ${JSON.stringify(verdictReport)}`);
    console.log("smoke: installed verdict-check pass");

    // 6. Tamper probe: one flipped capture byte must not verify.
    const negDir = join(consumer, "bundle-neg");
    mkdirSync(negDir);
    const tampered = Buffer.from(captureBytes);
    tampered[tampered.length - 1] ^= 0xff;
    writeFileSync(join(negDir, "capture.ppm"), tampered);
    for (const name of ["artifact.json", "grader-spec.json", "grader-report.json"]) {
      writeFileSync(join(negDir, name), readFileSync(join(bundleDir, name)));
    }
    for (const [name, min] of [["capture.ppm", -60], ["grader-spec.json", -50], ["artifact.json", -45], ["grader-report.json", -30]]) {
      const d = new Date(NOW + min * 60000);
      utimesSync(join(negDir, name), d, d);
    }
    writeFileSync(join(negDir, "ledger.json"), JSON.stringify(ledger));
    const neg = run(process.execPath, [join(installed, "scripts/apel/verdict-check.mjs"), "--ledger", "ledger.json", "--out", "verdict-report.json"], negDir);
    must(neg.status !== 0, "tampered capture unexpectedly passed installed verdict-check");
    const negReport = JSON.parse(readFileSync(join(negDir, "verdict-report.json"), "utf8"));
    must(negReport.verdict === "NOT VERIFIED", `tampered capture verdict unexpected: ${negReport.verdict}`);
    console.log("smoke: tampered capture rejected (NOT VERIFIED)");

    console.log("smoke: PASS (pack, contents, isolated install, installed chain, tamper probe)");
  } catch (err) {
    console.error(`smoke: FAIL: ${err.message}`);
    process.exitCode = 1;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

main();

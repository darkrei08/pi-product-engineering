// Seam under test: the CLI `node scripts/apel/sample.mjs <image> <spec.json>`
// prints token JSON on stdout. Fixtures are generated in-test (no binaries).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { crc32, paeth } from "../../scripts/apel/internal/text-png.mjs";

const SAMPLER = fileURLToPath(new URL("../../scripts/apel/sample.mjs", import.meta.url));

const W = 20;
const H = 14;
const BG = [255, 0, 0];
const BUTTON = [37, 99, 235]; // #2563EB
const INPUT = [255, 255, 255]; // #FFFFFF
const CARD = [17, 24, 39]; // #111827
const GLYPH = [0, 0, 0];

function makePixels(withGlyph = true) {
  const px = new Uint8Array(W * H * 3);
  const fill = (x, y, w, h, [r, g, b]) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const i = (yy * W + xx) * 3;
        px[i] = r; px[i + 1] = g; px[i + 2] = b;
      }
    }
  };
  fill(0, 0, W, H, BG);
  fill(1, 1, 8, 5, BUTTON);
  fill(11, 1, 8, 5, INPUT);
  fill(1, 8, 18, 5, CARD);
  // Text-glyph-like dark patch inside the card rect: must not move the median.
  if (withGlyph) fill(4, 9, 3, 2, GLYPH);
  return px;
}

function writePpm(px) {
  return Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`, "ascii"), Buffer.from(px)]);
}

// --- test-only PNG writer (filter 0 + Sub/Up/Average/Paeth forward filters) ---
// crc32/paeth come from the shared module scripts/apel/internal/text-png.mjs.
function filterRow(raw, prev, bpp, type) {
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const a = i >= bpp ? raw[i - bpp] : 0;
    const b = prev ? prev[i] : 0;
    const c = prev && i >= bpp ? prev[i - bpp] : 0;
    const pred = type === 0 ? 0 : type === 1 ? a : type === 2 ? b : type === 3 ? Math.floor((a + b) / 2) : paeth(a, b, c);
    out[i] = (raw[i] - pred) & 0xff;
  }
  return out;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function writePng(rows, bpp, { colorType, palette = null, interlace = 0, filterTypes }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = colorType; ihdr[12] = interlace;
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr)];
  if (palette) parts.push(chunk("PLTE", Buffer.from(palette.flat())));
  const stream = [];
  rows.forEach((raw, y) => {
    const type = filterTypes[y % filterTypes.length];
    stream.push(Uint8Array.from([type]), filterRow(raw, y ? rows[y - 1] : null, bpp, type));
  });
  parts.push(chunk("IDAT", deflateSync(Buffer.concat(stream))), chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}
function rgbRows(px) {
  return Array.from({ length: H }, (_, y) => px.subarray(y * W * 3, (y + 1) * W * 3));
}
function rgbaRows(px, alpha) {
  return rgbRows(px).map((row) => {
    const out = new Uint8Array(row.length / 3 * 4);
    for (let i = 0, j = 0; i < row.length; i += 3, j += 4) {
      out[j] = row[i]; out[j + 1] = row[i + 1]; out[j + 2] = row[i + 2]; out[j + 3] = alpha;
    }
    return out;
  });
}
function paletteRows(px) {
  const palette = [], index = new Map();
  const rows = rgbRows(px).map((row) => {
    const out = new Uint8Array(W);
    for (let x = 0; x < W; x++) {
      const key = `${row[x * 3]},${row[x * 3 + 1]},${row[x * 3 + 2]}`;
      if (!index.has(key)) { index.set(key, palette.length); palette.push([row[x * 3], row[x * 3 + 1], row[x * 3 + 2]]); }
      out[x] = index.get(key);
    }
    return out;
  });
  return { rows, palette };
}

const SPEC = {
  controls: [
    { id: "button", role: "button", rect: { x: 1, y: 1, w: 8, h: 5 } },
    { id: "input", role: "input", rect: { x: 11, y: 1, w: 8, h: 5 } },
    { id: "card", role: "card", rect: { x: 1, y: 8, w: 18, h: 5 } },
  ],
};

function run(imageBytes, imageName, spec = SPEC) {
  const dir = mkdtempSync(join(tmpdir(), "apel-sample-"));
  try {
    const imagePath = join(dir, imageName);
    const specPath = join(dir, "spec.json");
    writeFileSync(imagePath, imageBytes);
    writeFileSync(specPath, JSON.stringify(spec));
    const r = spawnSync(process.execPath, [SAMPLER, imagePath, specPath]);
    const stdout = Buffer.from(r.stdout);
    const stderr = Buffer.from(r.stderr).toString("utf8");
    return { status: r.status, stdout, stderr, json: stdout.length ? JSON.parse(stdout.toString("utf8")) : null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const byId = (json, id) => json.controls.find((c) => c.id === id);

function runVerify(payload, { write = true, extraArgs = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "apel-sample-verify-"));
  try {
    const path = join(dir, "annotated.json");
    if (write) writeFileSync(path, typeof payload === "string" ? payload : JSON.stringify(payload));
    const r = spawnSync(process.execPath, [SAMPLER, "--verify-spotcheck", path, ...extraArgs]);
    const stdout = Buffer.from(r.stdout);
    const stderr = Buffer.from(r.stderr).toString("utf8");
    return { status: r.status, stdout, stderr, json: stdout.length ? JSON.parse(stdout.toString("utf8")) : null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const RECT_BUTTON = { x: 1, y: 1, w: 8, h: 5 };
const RECT_INPUT = { x: 11, y: 1, w: 8, h: 5 };
const RECT_CARD = { x: 1, y: 8, w: 18, h: 5 };
const clone = (v) => JSON.parse(JSON.stringify(v));

describe("apel/sample", () => {
  test("PPM: known rects yield expected median hex/rgb with source screenshot", () => {
    const r = run(writePpm(makePixels()), "capture.ppm");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json.meta.sampler, "apel/sample/1");
    assert.deepEqual(r.json.meta.size, { width: W, height: H });
    assert.deepEqual(r.json.inferred, []);
    const button = byId(r.json, "button");
    assert.equal(button.hex, "#2563EB");
    assert.deepEqual(button.rgb, BUTTON);
    assert.equal(button.source, "screenshot");
    assert.equal(button.pixels_sampled, 18); // 8x5 rect, 1px inset -> 6x3
    assert.equal(byId(r.json, "input").hex, "#FFFFFF");
    const card = byId(r.json, "card");
    assert.equal(card.hex, "#111827");
    assert.equal(card.pixels_sampled, 48); // 18x5 rect, 1px inset -> 16x3
  });

  test("PNG RGB (filter 0) and PPM encodings yield byte-identical token output", () => {
    const px = makePixels();
    const ppm = run(writePpm(px), "capture.ppm");
    const png = run(writePng(rgbRows(px), 3, { colorType: 2, filterTypes: [0] }), "capture.png");
    assert.equal(png.status, 0, png.stderr);
    assert.equal(JSON.stringify(png.json.controls), JSON.stringify(ppm.json.controls));
    assert.deepEqual(png.json.meta.size, ppm.json.meta.size);
  });

  test("PNG RGBA with Paeth-filtered scanlines yields byte-identical token output", () => {
    const px = makePixels();
    const ppm = run(writePpm(px), "capture.ppm");
    // filterTypes cycle includes 1,2,3,4 (Paeth) and 0 across rows.
    const png = run(writePng(rgbaRows(px, 255), 4, { colorType: 6, filterTypes: [1, 2, 3, 4, 0] }), "capture.png");
    assert.equal(png.status, 0, png.stderr);
    assert.equal(JSON.stringify(png.json.controls), JSON.stringify(ppm.json.controls));
  });

  test("PNG RGBA with transparent pixels is rejected, not measured", () => {
    const px = makePixels();
    const png = run(writePng(rgbaRows(px, 90), 4, { colorType: 6, filterTypes: [0] }), "capture.png");
    assert.notEqual(png.status, 0, png.stderr);
    assert.match(png.stderr, /transparent/);
  });

  test("PNG palette (color type 3) yields byte-identical token output", () => {
    const px = makePixels();
    const ppm = run(writePpm(px), "capture.ppm");
    const { rows, palette } = paletteRows(px);
    const png = run(writePng(rows, 1, { colorType: 3, palette, filterTypes: [0] }), "capture.png");
    assert.equal(png.status, 0, png.stderr);
    assert.equal(JSON.stringify(png.json.controls), JSON.stringify(ppm.json.controls));
  });

  test("glyph patch inside a control rect does not move the median", () => {
    const withGlyph = run(writePpm(makePixels(true)), "capture.ppm");
    const without = run(writePpm(makePixels(false)), "capture.ppm");
    assert.equal(withGlyph.status, 0, withGlyph.stderr);
    assert.equal(byId(withGlyph.json, "card").hex, byId(without.json, "card").hex);
    assert.equal(byId(withGlyph.json, "card").hex, "#111827");
  });

  test("partially out-of-bounds rect is clamped and flagged clipped:true", () => {
    const spec = { controls: [{ id: "edge", role: "card", rect: { x: 14, y: 9, w: 10, h: 3 } }] };
    const r = run(writePpm(makePixels()), "capture.ppm", spec);
    assert.equal(r.status, 0, r.stderr);
    const edge = byId(r.json, "edge");
    assert.equal(edge.clipped, true);
    assert.equal(edge.hex, "#111827");
    assert.equal(edge.pixels_sampled, 4); // clamped 6x3, 1px inset -> 4x1
  });

  test("fully out-of-bounds rect yields a clipped control entry with hex null plus a named error entry", () => {
    const spec = { controls: [{ id: "ghost", role: "card", rect: { x: 100, y: 100, w: 5, h: 5 } }] };
    const r = run(writePpm(makePixels()), "capture.ppm", spec);
    assert.notEqual(r.status, 0);
    const ghost = byId(r.json, "ghost");
    assert.ok(ghost, "fully out-of-bounds control still produces a control entry");
    assert.equal(ghost.hex, null);
    assert.equal(ghost.clipped, true);
    assert.equal(r.json.errors.length, 1);
    assert.equal(r.json.errors[0].id, "ghost");
    assert.equal(r.json.errors[0].error, "control-outside-image");
  });

  test("unsupported PNG variant (interlaced) returns a named error", () => {
    const px = makePixels();
    const png = writePng(rgbRows(px), 3, { colorType: 2, interlace: 1, filterTypes: [0] });
    const r = run(png, "capture.png");
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout.length, 0);
    assert.match(r.stderr, /UnsupportedPng/);
    assert.match(r.stderr, /interlac/i);
  });

  test("caller-marked inferred control is listed separately, never measured", () => {
    const spec = {
      controls: [
        { id: "button", role: "button", rect: { x: 1, y: 1, w: 8, h: 5 } },
        { id: "caption", role: "text", source: "inferred", hex: "#ABCDEF" },
      ],
    };
    const r = run(writePpm(makePixels()), "capture.ppm", spec);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(byId(r.json, "caption"), undefined);
    assert.deepEqual(r.json.inferred, [{ id: "caption", role: "text", hex: "#ABCDEF", source: "inferred" }]);
  });

  test("determinism: two runs on the same input produce identical stdout bytes", () => {
    const bytes = writePpm(makePixels());
    const a = run(bytes, "capture.ppm");
    const b = run(bytes, "capture.ppm");
    assert.equal(a.status, 0, a.stderr);
    assert.ok(a.stdout.equals(b.stdout));
  });

  // --- spot_check manifest + --verify-spotcheck (ticket #18) ---
  test("spot_check: 7 eligible controls spread to [c1,c3,c4,c6,c7], inferred/clipped excluded", () => {
    const spec = {
      controls: [
        { id: "c1", role: "button", rect: RECT_BUTTON },
        { id: "c2", role: "input", rect: RECT_INPUT },
        { id: "c3", role: "card", rect: RECT_CARD },
        { id: "c4", role: "button", rect: RECT_BUTTON },
        { id: "c5", role: "input", rect: RECT_INPUT },
        { id: "c6", role: "card", rect: RECT_CARD },
        { id: "c7", role: "button", rect: RECT_BUTTON },
        { id: "inf", role: "text", source: "inferred", hex: "#ABCDEF" },
        { id: "clip", role: "card", rect: { x: 14, y: 9, w: 10, h: 3 } },
      ],
    };
    const r = run(writePpm(makePixels()), "capture.ppm", spec);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json.spot_check.required, 5);
    assert.equal(r.json.spot_check.complete, true);
    assert.deepEqual(r.json.spot_check.entries.map((e) => e.id), ["c1", "c3", "c4", "c6", "c7"]);
    const entry = (id, role, hex, rgb) => ({ id, role, hex, rgb, source: "screenshot", human_hex: null });
    assert.deepEqual(r.json.spot_check.entries, [
      entry("c1", "button", "#2563EB", BUTTON),
      entry("c3", "card", "#111827", CARD),
      entry("c4", "button", "#2563EB", BUTTON),
      entry("c6", "card", "#111827", CARD),
      entry("c7", "button", "#2563EB", BUTTON),
    ]);
  });

  test("spot_check: fewer than 5 eligible yields complete:false, all eligible, exit 0", () => {
    const r = run(writePpm(makePixels()), "capture.ppm");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json.spot_check.required, 5);
    assert.equal(r.json.spot_check.complete, false);
    assert.deepEqual(r.json.spot_check.entries.map((e) => e.id), ["button", "input", "card"]);
    assert.ok(r.json.spot_check.entries.every((e) => e.human_hex === null));
  });

  const SPEC5 = {
    controls: [
      { id: "v1", role: "button", rect: RECT_BUTTON },
      { id: "v2", role: "input", rect: RECT_INPUT },
      { id: "v3", role: "card", rect: RECT_CARD },
      { id: "v4", role: "button", rect: RECT_BUTTON },
      { id: "v5", role: "input", rect: RECT_INPUT },
    ],
  };
  const capture5 = () => {
    const r = run(writePpm(makePixels()), "capture.ppm", SPEC5);
    assert.equal(r.status, 0, r.stderr);
    return r.json;
  };
  const fill = (capture, values) => {
    const annotated = clone(capture);
    annotated.spot_check.entries.forEach((e, i) => { e.human_hex = values[i]; });
    return annotated;
  };

  test("verify pass: normalization variants all match, exit 0, deterministic stdout", () => {
    const annotated = fill(capture5(), ["#2563EB", "#fff", "#111827", " #2563EB ", "#FfFfFf"]);
    const a = runVerify(annotated);
    assert.equal(a.status, 0, a.stderr);
    assert.equal(a.json.verdict, "pass");
    assert.equal(a.json.required, 5);
    assert.deepEqual([a.json.matched, a.json.mismatched, a.json.unverified], [5, 0, 0]);
    assert.deepEqual(a.json.results.map((x) => x.id), ["v1", "v2", "v3", "v4", "v5"]);
    assert.deepEqual(a.json.results.map((x) => x.human_hex), ["#2563EB", "#FFFFFF", "#111827", "#2563EB", "#FFFFFF"]);
    assert.deepEqual(a.json.results.map((x) => x.expected_hex), ["#2563EB", "#FFFFFF", "#111827", "#2563EB", "#FFFFFF"]);
    assert.ok(a.json.results.every((x) => x.pass === true));
    const b = runVerify(annotated);
    assert.ok(a.stdout.equals(b.stdout));
  });

  test("verify mismatch: one wrong human_hex fails with exit 1", () => {
    const annotated = fill(capture5(), ["#2563EB", "#FFFFFF", "#000000", "#2563EB", "#FFFFFF"]);
    const r = runVerify(annotated);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.json.verdict, "fail");
    assert.deepEqual([r.json.matched, r.json.mismatched, r.json.unverified], [4, 1, 0]);
    const bad = r.json.results[2];
    assert.equal(bad.pass, false);
    assert.equal(bad.expected_hex, "#111827");
    assert.equal(bad.human_hex, "#000000");
  });

  test("verify unverified: null human_hex counted unverified, exit 1", () => {
    const annotated = fill(capture5(), [null, null, "#111827", "#2563EB", "#FFFFFF"]);
    const r = runVerify(annotated);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.json.verdict, "fail");
    assert.deepEqual([r.json.matched, r.json.mismatched, r.json.unverified], [3, 0, 2]);
    for (const res of [r.json.results[0], r.json.results[1]]) {
      assert.equal(res.human_hex, null);
      assert.equal(res.pass, false);
    }
  });

  test("verify malformed: unparseable human_hex is malformed input, exit 2", () => {
    const annotated = fill(capture5(), ["#GGGGGG", null, "#111827", "#2563EB", "#FFFFFF"]);
    const r = runVerify(annotated);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /human_hex/);
  });

  test("verify incomplete: 3-entry manifest all correct still fails, exit 1", () => {
    const r0 = run(writePpm(makePixels()), "capture.ppm");
    assert.equal(r0.status, 0, r0.stderr);
    const annotated = fill(r0.json, ["#2563EB", "#FFFFFF", "#111827"]);
    const r = runVerify(annotated);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.json.verdict, "fail");
    assert.equal(r.json.matched, 3);
    assert.equal(r.json.required, 5);
  });

  test("verify malformed: tampered/duplicate/bad-JSON/missing file exit 2 SpecError, stdout empty", () => {
    const base = capture5();
    const tampered = fill(base, ["#2563EB", "#FFFFFF", "#111827", "#2563EB", "#FFFFFF"]);
    tampered.spot_check.entries[0].hex = "#000000";
    const dup = fill(base, ["#2563EB", "#FFFFFF", "#111827", "#2563EB", "#FFFFFF"]);
    dup.spot_check.entries[1].id = dup.spot_check.entries[0].id;
    const cases = [
      () => runVerify(tampered),
      () => runVerify(dup),
      () => runVerify("{not json"),
      () => runVerify(null, { write: false }),
    ];
    for (const make of cases) {
      const r = make();
      assert.equal(r.status, 2, r.stderr);
      assert.equal(r.stdout.length, 0);
      assert.match(r.stderr, /SpecError/);
    }
  });

  test("verify malformed branches: required not 5, entries over 5, wrong source, unknown id, missing spot_check exit 2 SpecError, stdout empty", () => {
    const base = capture5();
    const values = ["#2563EB", "#FFFFFF", "#111827", "#2563EB", "#FFFFFF"];
    const badRequired = fill(base, values);
    badRequired.spot_check.required = 4;
    const overEntries = fill(base, values);
    overEntries.spot_check.entries.push({ ...overEntries.spot_check.entries[0], id: "v6" });
    const wrongSource = fill(base, values);
    wrongSource.spot_check.entries[0].source = "inferred";
    const unknownId = fill(base, values);
    unknownId.spot_check.entries[0].id = "ghost";
    const missingSpotCheck = fill(base, values);
    delete missingSpotCheck.spot_check;
    const cases = [
      () => runVerify(badRequired),
      () => runVerify(overEntries),
      () => runVerify(wrongSource),
      () => runVerify(unknownId),
      () => runVerify(missingSpotCheck),
    ];
    for (const make of cases) {
      const r = make();
      assert.equal(r.status, 2, r.stderr);
      assert.equal(r.stdout.length, 0);
      assert.match(r.stderr, /SpecError/);
    }
  });

  test("capture duplicate control id exits 1 SpecError, stdout empty (capture mode maps errors to 1)", () => {
    const spec = { controls: [
      { id: "dup", role: "button", rect: RECT_BUTTON },
      { id: "dup", role: "input", rect: RECT_INPUT },
    ] };
    const r = run(writePpm(makePixels()), "capture.ppm", spec);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout.length, 0);
    assert.match(r.stderr, /duplicate control id/);
  });

  test("verify non-deterministic selection exits 2 SpecError, stdout empty", () => {
    const annotated = fill(capture5(), ["#2563EB", "#FFFFFF", "#111827", "#2563EB", "#FFFFFF"]);
    annotated.spot_check.entries[0].id = "v2";
    const r = runVerify(annotated);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout.length, 0);
    assert.match(r.stderr, /deterministic selection/);
  });

  test("verify usage: flag with no file or two files exits 2 UsageError", () => {
    for (const args of [["--verify-spotcheck"], ["--verify-spotcheck", "a.json", "b.json"]]) {
      const r = spawnSync(process.execPath, [SAMPLER, ...args]);
      assert.equal(r.status, 2);
      assert.equal(Buffer.from(r.stdout).length, 0);
      assert.match(Buffer.from(r.stderr).toString("utf8"), /UsageError/);
    }
  });
});

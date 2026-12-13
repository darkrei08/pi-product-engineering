#!/usr/bin/env node
// APEL Primitive 1 capture sampler: per-control median color measured from a
// PPM (P6) or PNG-subset image. Adapted from upstream sample_colors.py
// (WCF900905/screenshot-to-design-system, MIT; see NOTICES.md), rewritten in
// Node stdlib with per-channel median instead of the upstream center pixel.
// Usage: node scripts/apel/sample.mjs <image> <spec.json>
//        node scripts/apel/sample.mjs --verify-spotcheck <annotated-capture.json>
// The capture output carries a deterministic 5-token `spot_check` manifest
// (human_hex left null); a human fills human_hex from the screenshot, then
// --verify-spotcheck compares it against the measured hex values
// (exit 0 pass / 1 fail / 2 usage or malformed input).
// Spec JSON: {controls:[{id, role, rect:{x,y,w,h}, source?}]}; rects are
// explicit caller inputs; the sampler only measures. A control the caller
// marks source:"inferred" is never sampled and is listed under `inferred`.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { inflateSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { crc32, fail, paeth } from "./internal/text-png.mjs";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function decodePpm(buf) {
  let pos = 0;
  const token = () => {
    while (pos < buf.length) {
      const b = buf[pos];
      if (b === 0x23) { // '#' comment to end of line
        while (pos < buf.length && buf[pos] !== 0x0a) pos++;
      } else if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) {
        pos++;
      } else break;
    }
    const start = pos;
    while (pos < buf.length && ![0x20, 0x09, 0x0a, 0x0d].includes(buf[pos])) pos++;
    return buf.toString("ascii", start, pos);
  };
  const magic = token();
  if (magic !== "P6") fail("UnsupportedPpm", `expected P6 binary PPM, got "${magic || "(empty)"}"`);
  const width = Number(token());
  const height = Number(token());
  const maxval = Number(token());
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    fail("CorruptPpm", `invalid dimensions "${width}x${height}"`);
  }
  if (maxval !== 255) fail("UnsupportedPpm", `maxval ${maxval} not supported (only 255)`);
  // Exactly one whitespace byte separates the header from the raster.
  pos += buf[pos] === 0x0d && buf[pos + 1] === 0x0a ? 2 : 1;
  const need = width * height * 3;
  if (buf.length - pos < need) fail("CorruptPpm", `raster truncated: need ${need} bytes, have ${buf.length - pos}`);
  return { width, height, rgb: new Uint8Array(buf.subarray(pos, pos + need)) };
}

// PNG subset: 8-bit, non-interlaced, color types 2 (RGB), 6 (RGBA), 3 (palette).
// Anything else is a named UnsupportedPng error, never a silent misread.
function decodePng(buf) {
  let ihdr = null;
  let palette = null;
  let trns = null;
  const idat = [];
  let pos = 8;
  let seenIend = false;
  while (pos < buf.length) {
    if (pos + 12 > buf.length) fail("CorruptPng", "truncated chunk");
    const length = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) fail("CorruptPng", `truncated ${type} chunk`);
    const storedCrc = buf.readUInt32BE(dataEnd);
    if (crc32(buf.subarray(pos + 4, dataEnd)) !== storedCrc) {
      fail("CorruptPng", `CRC mismatch in ${type} chunk`);
    }
    const data = buf.subarray(dataStart, dataEnd);
    if (type === "IHDR") ihdr = data;
    else if (type === "PLTE") palette = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idat.push(Buffer.from(data));
    else if (type === "IEND") { seenIend = true; break; }
    pos = dataEnd + 4;
  }
  if (!ihdr || ihdr.length !== 13) fail("CorruptPng", "missing or invalid IHDR chunk");
  if (!seenIend) fail("CorruptPng", "missing IEND chunk");
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const [bitDepth, colorType, compression, filterMethod, interlace] = ihdr.subarray(8, 13);
  if (interlace !== 0) fail("UnsupportedPng", "interlaced PNG not supported");
  if (bitDepth !== 8) fail("UnsupportedPng", `bit depth ${bitDepth} not supported (only 8)`);
  const channels = { 2: 3, 3: 1, 6: 4 }[colorType];
  if (!channels) fail("UnsupportedPng", `color type ${colorType} not supported (only 2, 3, 6)`);
  if (compression !== 0 || filterMethod !== 0) fail("UnsupportedPng", "unknown compression/filter method");
  if (width <= 0 || height <= 0) fail("CorruptPng", `invalid dimensions ${width}x${height}`);
  if (colorType === 3) {
    if (!palette) fail("CorruptPng", "palette image without PLTE chunk");
    if (palette.length % 3 !== 0) fail("CorruptPng", "PLTE length is not a multiple of 3");
  }
  let inflated;
  try {
    inflated = inflateSync(Buffer.concat(idat));
  } catch {
    fail("CorruptPng", "IDAT inflate failed");
  }
  const bpp = channels; // 8-bit only, so one byte per channel per pixel
  const rowBytes = width * bpp;
  const expected = height * (rowBytes + 1);
  if (inflated.length < expected) fail("CorruptPng", `scanline data truncated: need ${expected} bytes, have ${inflated.length}`);

  const recon = new Uint8Array(height * rowBytes);
  let prev = new Uint8Array(rowBytes);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (rowBytes + 1);
    const filterType = inflated[rowStart];
    const filt = inflated.subarray(rowStart + 1, rowStart + 1 + rowBytes);
    const row = recon.subarray(y * rowBytes, (y + 1) * rowBytes);
    if (filterType > 4) fail("UnsupportedPng", `unknown scanline filter type ${filterType}`);
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? row[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      const pred = filterType === 0 ? 0 : filterType === 1 ? a : filterType === 2 ? b
        : filterType === 3 ? Math.floor((a + b) / 2) : paeth(a, b, c);
      row[i] = (filt[i] + pred) & 0xff;
    }
    prev = row;
  }

  const rgb = new Uint8Array(width * height * 3);
  // Transparent pixels have no measured visible color (no known
  // background to composite over), so a capture containing any is
  // rejected rather than letting hidden RGB become a token.
  const transparent = () => fail("UnsupportedPng", "capture contains transparent pixels; not measurable evidence");
  if (colorType === 2) {
    rgb.set(recon);
    if (trns && trns.length >= 6) {
      const tr = trns.readUInt16BE(0), tg = trns.readUInt16BE(2), tb = trns.readUInt16BE(4);
      for (let i = 0; i < recon.length; i += 3) {
        if (recon[i] === tr && recon[i + 1] === tg && recon[i + 2] === tb) transparent();
      }
    }
  } else if (colorType === 6) {
    for (let i = 0, j = 0; i < recon.length; i += 4, j += 3) {
      if (recon[i + 3] !== 255) transparent();
      rgb[j] = recon[i]; rgb[j + 1] = recon[i + 1]; rgb[j + 2] = recon[i + 2];
    }
  } else {
    for (let i = 0; i < recon.length; i++) {
      const p = recon[i] * 3;
      if (p + 2 >= palette.length) fail("CorruptPng", `palette index ${recon[i]} out of range`);
      if (trns && recon[i] < trns.length && trns[recon[i]] !== 255) transparent();
      rgb[i * 3] = palette[p]; rgb[i * 3 + 1] = palette[p + 1]; rgb[i * 3 + 2] = palette[p + 2];
    }
  }
  return { width, height, rgb };
}

function decodeImage(buf) {
  if (PNG_SIGNATURE.every((b, i) => buf[i] === b)) return decodePng(buf);
  return decodePpm(buf);
}

function sampleControls(image, controls) {
  const { width, height, rgb } = image;
  const sampled = [];
  const inferred = [];
  const errors = [];
  const seenIds = new Set();
  const median = (values) => {
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  };
  for (const control of controls) {
    if (!control || typeof control.id !== "string" || !control.id) {
      fail("SpecError", "each control requires a non-empty string id");
    }
    if (seenIds.has(control.id)) fail("SpecError", `duplicate control id "${control.id}"`);
    seenIds.add(control.id);
    const { id, role, source } = control;
    if (source !== undefined && source !== "screenshot" && source !== "inferred") {
      fail("SpecError", `control "${id}" has unknown source "${source}"`);
    }
    // Caller-marked inferred tokens are estimated by the caller, never measured here.
    if (source === "inferred") {
      inferred.push({ id, role, ...(control.hex ? { hex: control.hex } : {}), source: "inferred" });
      continue;
    }
    const rect = control.rect;
    if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isInteger) || rect.w <= 0 || rect.h <= 0) {
      fail("SpecError", `control "${id}" requires rect {x,y,w,h} of positive integers`);
    }
    const x0 = Math.max(0, rect.x), y0 = Math.max(0, rect.y);
    const x1 = Math.min(width, rect.x + rect.w), y1 = Math.min(height, rect.y + rect.h);
    if (x1 <= x0 || y1 <= y0) {
      // Fully out of bounds: still emit a control entry (hex null, clipped)
      // alongside the named error, so consumers see every requested control.
      sampled.push({
        id, role, hex: null, rgb: null, source: "screenshot",
        pixels_sampled: 0, clipped: true,
      });
      errors.push({ id, role, error: "control-outside-image", message: `rect ${JSON.stringify(rect)} does not intersect image ${width}x${height}` });
      continue;
    }
    const clipped = x0 !== rect.x || y0 !== rect.y || x1 !== rect.x + rect.w || y1 !== rect.y + rect.h;
    // Inset 1px to skip rect edges; tiny rects keep their full clamped area.
    const ix0 = x1 - x0 > 2 ? x0 + 1 : x0, ix1 = x1 - x0 > 2 ? x1 - 1 : x1;
    const iy0 = y1 - y0 > 2 ? y0 + 1 : y0, iy1 = y1 - y0 > 2 ? y1 - 1 : y1;
    const rs = [], gs = [], bs = [];
    for (let y = iy0; y < iy1; y++) {
      for (let x = ix0; x < ix1; x++) {
        const i = (y * width + x) * 3;
        rs.push(rgb[i]); gs.push(rgb[i + 1]); bs.push(rgb[i + 2]);
      }
    }
    const r = median(rs), g = median(gs), b = median(bs);
    const hex = "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
    sampled.push({
      id, role, hex, rgb: [r, g, b], source: "screenshot", rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
      pixels_sampled: rs.length, ...(clipped ? { clipped: true } : {}),
    });
  }
  return { sampled, inferred, errors };
}

function buildSpotCheck(sampled) {
  const eligible = sampled.filter((c) => c.source === "screenshot" && c.hex !== null && !c.clipped);
  const n = eligible.length;
  const picked = n >= 5 ? [0, 1, 2, 3, 4].map((i) => eligible[Math.round(i * (n - 1) / 4)]) : eligible;
  return {
    required: 5,
    complete: n >= 5,
    entries: picked.map((c) => ({ id: c.id, role: c.role, hex: c.hex, rgb: c.rgb, source: "screenshot", human_hex: null })),
  };
}

// Canonical uppercase #RRGGBB, or null. Mirrors grade.mjs parseHex (trim,
// case-insensitive, #RGB expanded); deliberately not a shared refactor.
// shortcut: deliberate duplication of grade.mjs parseHex keeps each script
// standalone; upgrade to a shared internal module if the hex rules change
// in more than one place or a third copy appears.
function normalizeHex(value) {
  if (typeof value !== "string") return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return "#" + h.toUpperCase();
}

function verifySpotCheck(capture) {
  if (!capture || typeof capture !== "object" || Array.isArray(capture)) {
    fail("SpecError", "annotated capture must be a JSON object");
  }
  const spot = capture.spot_check;
  if (!spot || typeof spot !== "object" || Array.isArray(spot)) {
    fail("SpecError", "annotated capture requires a spot_check object");
  }
  if (spot.required !== 5) fail("SpecError", `spot_check.required must be 5, got ${JSON.stringify(spot.required)}`);
  if (!Array.isArray(spot.entries) || spot.entries.length > 5) {
    fail("SpecError", "spot_check.entries must be an array of at most 5 entries");
  }
  const controlsById = new Map();
  if (Array.isArray(capture.controls)) {
    for (const c of capture.controls) {
      if (c && typeof c === "object" && typeof c.id === "string") {
        if (controlsById.has(c.id)) fail("SpecError", `duplicate control id "${c.id}"`);
        controlsById.set(c.id, c);
      }
    }
  }
  // Recompute the deterministic selection from controls: the manifest must
  // be exactly what the sampler would emit, not a human-picked subset.
  const expected = Array.isArray(capture.controls) ? buildSpotCheck(capture.controls) : null;
  const expectedIds = expected ? expected.entries.map((e) => e.id) : [];
  const expectedComplete = expected ? expected.complete : false;
  if (spot.complete !== expectedComplete) {
    fail("SpecError", `spot_check.complete must be ${expectedComplete} for this control set; got ${JSON.stringify(spot.complete)}`);
  }
  const actualIds = spot.entries.filter((e) => e && typeof e.id === "string").map((e) => e.id);
  if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) {
    fail("SpecError", `spot_check entries must be the deterministic selection [${expectedIds.join(", ")}]; got [${actualIds.join(", ")}]`);
  }
  const seen = new Set();
  for (const entry of spot.entries) {
    if (!entry || typeof entry !== "object" || typeof entry.id !== "string" || !entry.id) {
      fail("SpecError", "each spot_check entry requires a non-empty string id");
    }
    if (seen.has(entry.id)) fail("SpecError", `duplicate spot_check entry id "${entry.id}"`);
    seen.add(entry.id);
    if (!normalizeHex(entry.hex)) fail("SpecError", `spot_check entry "${entry.id}" has an invalid measured hex`);
    if (entry.human_hex !== null && !normalizeHex(entry.human_hex)) {
      fail("SpecError", `spot_check entry "${entry.id}" human_hex must be null or a valid color`);
    }
    if (entry.source !== "screenshot") fail("SpecError", `spot_check entry "${entry.id}" source must be "screenshot"`);
    const control = controlsById.get(entry.id);
    if (!control) fail("SpecError", `spot_check entry "${entry.id}" is absent from controls`);
    if (entry.hex !== control.hex) {
      fail("SpecError", `spot_check entry "${entry.id}" hex ${JSON.stringify(entry.hex)} does not match controls hex ${JSON.stringify(control.hex)}`);
    }
    if (entry.role !== control.role) {
      fail("SpecError", `spot_check entry "${entry.id}" role ${JSON.stringify(entry.role)} does not match controls role ${JSON.stringify(control.role)}`);
    }
    if (JSON.stringify(entry.rgb) !== JSON.stringify(control.rgb)) {
      fail("SpecError", `spot_check entry "${entry.id}" rgb ${JSON.stringify(entry.rgb)} does not match controls rgb ${JSON.stringify(control.rgb)}`);
    }
  }
  let matched = 0, mismatched = 0, unverified = 0;
  const results = spot.entries.map((entry) => {
    const expectedHex = normalizeHex(entry.hex);
    const humanHex = normalizeHex(entry.human_hex);
    let pass = false;
    if (humanHex === null) unverified++;
    else if (humanHex === expectedHex) { matched++; pass = true; }
    else mismatched++;
    return { id: entry.id, expected_hex: expectedHex, human_hex: humanHex, pass };
  });
  const verdict = matched === 5 && mismatched === 0 && unverified === 0 ? "pass" : "fail";
  return { verdict, required: 5, matched, mismatched, unverified, results };
}

function mainVerifySpotCheck(args) {
  try {
    if (args.length !== 1) {
      fail("UsageError", "usage: node scripts/apel/sample.mjs --verify-spotcheck <annotated-capture.json>");
    }
    let text;
    try {
      text = readFileSync(args[0], "utf8");
    } catch {
      fail("SpecError", `cannot read annotated capture file "${args[0]}"`);
    }
    let capture;
    try {
      capture = JSON.parse(text);
    } catch (err) {
      fail("SpecError", `annotated capture file "${args[0]}" is not valid JSON: ${err.message}`);
    }
    const report = verifySpotCheck(capture);
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    process.exitCode = report.verdict === "pass" ? 0 : 1;
  } catch (err) {
    console.error(`apel/sample: ${err.message}`);
    process.exitCode = 2;
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--verify-spotcheck") { mainVerifySpotCheck(args.slice(1)); return; }
  const [imagePath, specPath, ...extra] = args;
  if (!imagePath || !specPath || extra.length > 0) {
    console.error("usage: node scripts/apel/sample.mjs <image> <spec.json>");
    process.exitCode = 2;
    return;
  }
  try {
    const image = decodeImage(readFileSync(imagePath));
    let spec;
    try {
      spec = JSON.parse(readFileSync(specPath, "utf8"));
    } catch (err) {
      if (err instanceof SyntaxError) fail("SpecError", `spec is not valid JSON: ${err.message}`);
      throw err;
    }
    if (!spec || typeof spec !== "object" || !Array.isArray(spec.controls)) {
      fail("SpecError", "spec must be an object with a controls array");
    }
    const { sampled, inferred, errors } = sampleControls(image, spec.controls);
    const out = {
      meta: { source_image: basename(imagePath), size: { width: image.width, height: image.height }, sampler: "apel/sample/1" },
      controls: sampled,
      spot_check: buildSpotCheck(sampled),
      inferred,
      errors,
    };
    process.stdout.write(JSON.stringify(out, null, 2) + "\n");
    if (errors.length > 0) process.exitCode = 1;
  } catch (err) {
    console.error(`apel/sample: ${err.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

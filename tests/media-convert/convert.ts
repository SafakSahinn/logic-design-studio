// Checks of the media converters (src/mediaConvert) on synthetic inputs:
//   1. image: fit rectangles, area resizing, colour quantizing per format, Floyd-Steinberg (mean colour kept),
//   2. packing: a gradient's packed words exactly, split wide values, row padding, unpack as the inverse,
//   3. audio: mono mix, trim, resample, normalize, unsigned quantizing,
//   4. pitch: a sine at every buzzer note maps to that note, octave folding, rests, note events and their words,
//   5. writers: "v2.0 raw" / plain hex through the app's own importer (rawTextToMem), C arrays, loading into a ROM,
//   6. the en / tr texts: same keys, and every key the window uses is there (run from the repo root).
import '../fast-diff/det';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createComponentInstance, configureRam } from '../../src/utils/componentModel';
import { rawTextToMem } from '../../src/utils/memImage';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { videoRgb } from '../../src/parts/rgbVideo/model';
import en from '../../src/mediaConvert/locales/en.json';
import tr from '../../src/mediaConvert/locales/tr.json';
import {
  BUZZER_NOTES, COLOR_FORMATS, NOTE_REST, aspectHeight, cArrayOf, cIdentifier, cNoteArrayOf, decodeColor, dequantizeUnsigned,
  detectPitch, fitRect, formatPalette, loadFit, loadedPages, memoryTargets, mixToMono, nearestNote, normalize, noteEvents,
  packNoteEvents, packValues, plainHexOf, quantizeImage, quantizeUnsigned, rawTextOf, renderNoteEvents, resample, resizeImage,
  trackNotes, trimSamples, unpackWords, wordsToPages, type RgbaImage,
} from '../../src/mediaConvert';

let failures = 0;
let checks = 0;
const check = (ok: boolean, what: string) => {
  checks++;
  if (!ok) {
    failures++;
    if (failures <= 40) console.log('  FAIL ' + what);
  }
};
const eq = (got: unknown, want: unknown, what: string) =>
  check(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
const near = (got: number, want: number, tol: number, what: string) => check(Math.abs(got - want) <= tol, `${what}: ${got} want ${want} +-${tol}`);

/** An opaque image from a colour function */
function image(width: number, height: number, color: (x: number, y: number) => number, alpha = 255): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = color(x, y);
      const o = (y * width + x) * 4;
      data[o] = (c >> 16) & 255;
      data[o + 1] = (c >> 8) & 255;
      data[o + 2] = c & 255;
      data[o + 3] = alpha;
    }
  }
  return { width, height, data };
}
const px = (img: RgbaImage, x: number, y: number) => {
  const o = (y * img.width + x) * 4;
  return (img.data[o] << 16) | (img.data[o + 1] << 8) | img.data[o + 2];
};
const sine = (freq: number, rate: number, seconds: number, amp = 0.8) =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / rate));

// ---------- 1. image
{
  eq(fitRect(200, 100, 64, 64, 'stretch'), { sx: 0, sy: 0, sw: 200, sh: 100, dx: 0, dy: 0, dw: 64, dh: 64 }, 'fit stretch');
  eq(fitRect(200, 100, 64, 64, 'keep'), { sx: 0, sy: 0, sw: 200, sh: 100, dx: 0, dy: 16, dw: 64, dh: 32 }, 'fit keep letterboxes');
  eq(fitRect(200, 100, 64, 64, 'crop'), { sx: 50, sy: 0, sw: 100, sh: 100, dx: 0, dy: 0, dw: 64, dh: 64 }, 'fit crop cuts the centre');
  eq(aspectHeight(200, 100, 64), 32, 'aspect height');

  // a 4x4 two-colour checker of 2x2 blocks halves to its block colours; a 2x1 doubles with hard edges
  const blocks = image(4, 4, (x, y) => ((x >> 1) + (y >> 1)) % 2 ? 0xffffff : 0x000000);
  const half = resizeImage(blocks, 2, 2, 'stretch');
  eq([px(half, 0, 0), px(half, 1, 0), px(half, 0, 1), px(half, 1, 1)], [0, 0xffffff, 0xffffff, 0], 'halving averages whole blocks');
  const pair = image(2, 1, (x) => (x ? 0xff0000 : 0x0000ff));
  const big = resizeImage(pair, 4, 2, 'stretch');
  eq([px(big, 0, 0), px(big, 1, 1), px(big, 2, 0), px(big, 3, 1)], [0x0000ff, 0x0000ff, 0xff0000, 0xff0000], 'doubling keeps hard edges');
  // averaging: a 2x1 black / white to 1x1 is mid grey
  eq(px(resizeImage(image(2, 1, (x) => (x ? 0xffffff : 0)), 1, 1, 'stretch'), 0, 0), 0x808080, 'area average');
  // keep: the border is the background
  const kept = resizeImage(image(4, 2, () => 0x00ff00), 4, 4, 'keep', 0x123456);
  eq([px(kept, 0, 0), px(kept, 0, 1), px(kept, 3, 2), px(kept, 3, 3)], [0x123456, 0x00ff00, 0x00ff00, 0x123456], 'keep border');
  // transparency goes over the background
  eq(px(resizeImage(image(1, 1, () => 0xffffff, 0), 1, 1, 'stretch', 0x0000ff), 0, 0), 0x0000ff, 'transparent pixel shows the background');

  // quantizing: exact colours stay; formats decode as the RGB video part shows them
  const q565 = quantizeImage(image(1, 1, () => 0xff8000), 'rgb565', { dither: 'none' });
  eq(q565.values, [(31 << 11) | (32 << 5) | 0], 'rgb565 of orange');
  const q332 = quantizeImage(image(3, 1, (x) => [0xff0000, 0x00ff00, 0x0000ff][x]), 'rgb332', { dither: 'none' });
  eq(q332.values, [0xe0, 0x1c, 0x03], 'rgb332 RRRGGGBB primaries');
  eq(quantizeImage(image(2, 1, (x) => (x ? 0x707070 : 0x909090)), 'mono', { dither: 'none', threshold: 128 }).values, [1, 0], 'mono threshold');
  eq(quantizeImage(image(1, 1, () => 0x808080), 'gray8', { dither: 'none' }).values, [128], 'gray8');
  eq(quantizeImage(image(1, 1, () => 0xffffff), 'gray4', { dither: 'none' }).values, [15], 'gray4 white');
  // xterm16: every palette colour maps to its own index (the 8 / 7 duplicates aside)
  const pal = formatPalette('xterm16');
  eq(pal.length, 16, 'xterm16 palette size');
  const qx = quantizeImage(image(16, 1, (x) => pal[x]), 'xterm16', { dither: 'none' });
  eq(qx.values.map((v) => pal[v]), pal, 'xterm16 palette colours map to themselves');
  // the formats that the video part also has decode the same way
  for (const f of COLOR_FORMATS) {
    if (!f.video) continue;
    const top = 2 ** f.bits;
    let same = true;
    for (let v = 0; v < Math.min(top, 4096); v += Math.max(1, Math.floor(top / 512))) {
      if (f.id === 'atari' && v >= 128) break;
      if (decodeColor(f.id, v) !== videoRgb(f.video, v)) same = false;
    }
    check(same, `${f.id} decodes like the RGB video part`);
    // every format: quantize of a decoded value gives the value back (direct / gray: always; palettes: same colour)
    const v0 = Math.min(top - 1, 5);
    const back = quantizeImage(image(1, 1, () => decodeColor(f.id, v0)), f.id, { dither: 'none' }).values[0];
    eq(decodeColor(f.id, back), decodeColor(f.id, v0), `${f.id} round trip of a value's colour`);
  }
  // Floyd-Steinberg on a flat 25% grey in mono: about a quarter of the pixels white, the mean kept
  const grey = image(32, 32, () => 0x404040);
  const fs = quantizeImage(grey, 'mono', { dither: 'floyd', threshold: 128 });
  const ones = fs.values.reduce((t, v) => t + v, 0);
  near(ones / fs.values.length, 0x40 / 255, 0.02, 'Floyd-Steinberg keeps the mean grey');
  eq(quantizeImage(grey, 'mono', { dither: 'none', threshold: 128 }).values.every((v) => v === 0), true, 'no dither: flat grey all black');
  // dither of a gradient in rgb111: the mean red follows the source
  const ramp = image(64, 8, (x) => (x * 4) << 16);
  const fr = quantizeImage(ramp, 'rgb111', { dither: 'floyd' });
  let meanRed = 0;
  for (let i = 0; i < fr.values.length; i++) meanRed += fr.preview.data[i * 4];
  let srcRed = 0;
  for (let i = 0; i < fr.values.length; i++) srcRed += ramp.data[i * 4];
  near(meanRed / srcRed, 1, 0.03, 'rgb111 dither keeps the mean red');
  eq(fs.preview.data.length, 32 * 32 * 4, 'preview size');
}

// ---------- 2. packing
{
  // a 16-pixel gray4 gradient 0..15
  const grad = quantizeImage(image(16, 1, (x) => x * 0x111111), 'gray4', { dither: 'none' }).values;
  eq(grad, Array.from({ length: 16 }, (_, i) => i), 'gray4 gradient values');
  eq(packValues(grad, { bits: 4, dataWidth: 8, perWord: 2, order: 'lsb' }), [0x10, 0x32, 0x54, 0x76, 0x98, 0xba, 0xdc, 0xfe], 'gradient in bytes, low nibble first');
  eq(packValues(grad, { bits: 4, dataWidth: 8, perWord: 2, order: 'msb' }), [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef], 'gradient in bytes, high nibble first');
  eq(packValues(grad, { bits: 4, dataWidth: 32, perWord: 8, order: 'lsb' }), [0x76543210, 0xfedcba98], 'gradient in 32-bit words');
  eq(packValues(grad, { bits: 4, dataWidth: 16, perWord: 1, order: 'lsb' }).slice(0, 3), [0, 1, 2], 'one value a word');
  // an 8-bit gradient packed 4 to a 32-bit word (little-endian bytes, as an RV32I program reads them)
  const g8 = Array.from({ length: 8 }, (_, i) => i * 0x11);
  eq(packValues(g8, { bits: 8, dataWidth: 32, perWord: 4, order: 'lsb' }), [0x33221100, 0x77665544], 'bytes in words');
  // 24-bit pixels into 8-bit words: three bytes each
  eq(packValues([0x123456, 0xabcdef], { bits: 24, dataWidth: 8, perWord: 1, order: 'lsb' }), [0x56, 0x34, 0x12, 0xef, 0xcd, 0xab], 'split low first');
  eq(packValues([0x123456], { bits: 24, dataWidth: 8, perWord: 1, order: 'msb' }), [0x12, 0x34, 0x56], 'split high first');
  eq(packValues([0x1234], { bits: 16, dataWidth: 12, perWord: 1, order: 'lsb' }), [0x234, 0x1], 'split uneven');
  // rows of 3 one-bit pixels in bytes: padded rows start a fresh word
  const bits = [1, 0, 1, 1, 1, 0];
  eq(packValues(bits, { bits: 1, dataWidth: 8, perWord: 8, order: 'lsb', rowLength: 3, rowPad: true }), [0b101, 0b011], 'row padding');
  eq(packValues(bits, { bits: 1, dataWidth: 8, perWord: 8, order: 'lsb' }), [0b011101], 'no row padding');
  eq(packValues(bits, { bits: 1, dataWidth: 8, perWord: 8, order: 'msb' }), [0b10111000], 'msb first bits');
  // perWord is limited to what fits
  eq(packValues([3, 3, 3], { bits: 2, dataWidth: 4, perWord: 9, order: 'lsb' }), [15, 3], 'perWord limited');
  // full 32-bit words stay unsigned
  eq(packValues([0xff, 0xff, 0xff, 0xff], { bits: 8, dataWidth: 32, perWord: 4, order: 'lsb' }), [0xffffffff], 'unsigned 32-bit');
  // unpack inverts pack
  const vals = Array.from({ length: 37 }, (_, i) => (i * 2654435761) % 4096);
  for (const o of [
    { bits: 12, dataWidth: 32, perWord: 2, order: 'lsb' as const },
    { bits: 12, dataWidth: 8, perWord: 1, order: 'msb' as const },
    { bits: 12, dataWidth: 16, perWord: 1, order: 'lsb' as const, rowLength: 5, rowPad: true },
    { bits: 3, dataWidth: 16, perWord: 5, order: 'msb' as const, rowLength: 7, rowPad: true },
  ]) {
    const v = vals.map((x) => x % 2 ** o.bits);
    eq(unpackWords(packValues(v, o), v.length, o), v, `unpack(pack) ${JSON.stringify(o)}`);
  }
}

// ---------- 3. audio PCM
{
  eq(Array.from(mixToMono([Float32Array.from([1, 0.5]), Float32Array.from([0, -0.5])])), [0.5, 0], 'mono mix');
  const ramp = Float32Array.from({ length: 100 }, (_, i) => i);
  eq(Array.from(trimSamples(ramp, 10, 2, 3)), [20, 21, 22, 23, 24, 25, 26, 27, 28, 29], 'trim 2..3 s');
  eq(trimSamples(ramp, 10, 9, 0).length, 10, 'trim to the end');
  // resampling: length and a sine's frequency kept (zero crossings)
  const s = sine(440, 44100, 1);
  const r8 = resample(s, 44100, 8000);
  eq(r8.length, 8000, 'resampled length');
  let crossings = 0;
  for (let i = 1; i < r8.length; i++) if (r8[i - 1] < 0 !== r8[i] < 0) crossings++;
  near(crossings, 880, 4, 'resampled sine keeps 440 Hz');
  const up = resample(Float32Array.from([0, 1]), 1, 2);
  eq(Array.from(up), [0, 0.5, 1, 1], 'linear upsampling');
  eq(Array.from(resample(Float32Array.from([1, 3, 5, 7]), 2, 1)), [2, 6], 'box downsampling');
  const n = normalize(Float32Array.from([0.1, 0.3, 0.2]));
  near(Math.max(...Array.from(n).map(Math.abs)), 1, 1e-6, 'normalize to full scale');
  near(n[0] + n[1] + n[2], 0, 1e-6, 'normalize takes the mean out');
  eq(quantizeUnsigned(Float32Array.from([-1, 0, 1, 2]), 8), [0, 128, 255, 255], '8-bit unsigned');
  eq(quantizeUnsigned(Float32Array.from([-1, 0, 1]), 4), [0, 8, 15], '4-bit unsigned');
  const dq = dequantizeUnsigned([0, 255], 8);
  eq([dq[0], dq[1]], [-1, 1], 'dequantize');
  // 4-bit samples two to a byte
  eq(packValues(quantizeUnsigned(Float32Array.from([-1, 1]), 4), { bits: 4, dataWidth: 8, perWord: 2, order: 'lsb' }), [0xf0], 'PCM nibbles');
}

// ---------- 4. pitch
{
  for (let note = 0; note < 15; note++) {
    const f = BUZZER_NOTES[note];
    for (const rate of [8000, 22050, 44100]) {
      const p = detectPitch(resample(sine(f, rate, 0.1), rate, 11025).subarray(0, 512), 11025);
      check(!!p && Math.abs(Math.log2(p.freq / f)) < 0.02, `pitch of ${f} Hz at ${rate}: ${p?.freq}`);
      const track = trackNotes(sine(f, rate, 0.5), rate, { fps: 30, minLevel: 0.1, minClarity: 0.6, fold: true });
      eq(noteEvents(track), [{ note, frames: 15 }], `sine at note ${note} (${f} Hz, ${rate} Hz) tracks as that note`);
    }
  }
  // a square wave (rich in harmonics) still finds its fundamental
  const sq = Float32Array.from(sine(392, 22050, 0.5), (v) => (v >= 0 ? 0.5 : -0.5));
  eq(new Set(trackNotes(sq, 22050)), new Set([4]), 'square wave at G4');
  // a semitone between two white keys goes to the nearest; octaves fold
  eq(nearestNote(277.18), 0, 'C#4 -> C4 (equal distance, first)');
  eq(nearestNote(130.81), 0, 'C3 folds to C4');
  eq(nearestNote(2093), 14, 'C7 folds to C6');
  eq(nearestNote(130.81, false), NOTE_REST, 'C3 without folding is a rest');
  eq(nearestNote(880), 12, 'A5');
  // silence and noise between notes are rests
  const rate = 16000;
  const tune = new Float32Array(rate);
  tune.set(sine(BUZZER_NOTES[0], rate, 0.5), 0);
  tune.set(sine(BUZZER_NOTES[9], rate, 0.25), rate * 0.75);
  const ev = noteEvents(trackNotes(tune, rate, { fps: 20, minLevel: 0.1, minClarity: 0.6, fold: true }), 2);
  eq(ev.map((e) => e.note), [0, NOTE_REST, 9], 'note, rest, note');
  near(ev[0].frames, 10, 1, 'first note length');
  eq(ev.reduce((t, e) => t + e.frames, 0), 20, 'events cover every frame');
  // events: runs merged, short blips folded in
  eq(noteEvents([1, 1, 2, 2, 2, 15, 15]), [{ note: 1, frames: 2 }, { note: 2, frames: 3 }, { note: 15, frames: 2 }], 'note runs');
  eq(noteEvents([3, 3, 3, 5, 3, 3], 2), [{ note: 3, frames: 6 }], 'a one-frame blip joins the note');
  // words: (frames << 4) | note, long events split, a 0 word at the end
  eq(packNoteEvents([{ note: 4, frames: 3 }, { note: 15, frames: 20 }], 8), [0x34, 0xff, 0x5f, 0], 'note words, split at 15 frames');
  eq(packNoteEvents([{ note: 14, frames: 300 }], 16), [300 * 16 + 14, 0], 'note words in 16 bits');
  // the preview render: length and silence in rests
  const wav = renderNoteEvents([{ note: 5, frames: 3 }, { note: NOTE_REST, frames: 3 }], 30, 8000);
  eq(wav.length, 1600, 'render length');
  eq(wav.subarray(800).every((v) => v === 0), true, 'rest is silent');
  const p = detectPitch(wav.subarray(0, 512), 8000);
  check(!!p && Math.abs(p.freq - 440) < 5, `rendered A4 sounds at 440 Hz: ${p?.freq}`);
}

// ---------- 5. writers and loading
{
  const words = [0x12, 0, 0, 0, 0, 0, 0xab, 0xab, 0xab, 0xab, 0xab, 7];
  const raw = rawTextOf(words, 300, 8);
  check(raw.startsWith('v2.0 raw\n'), 'raw header');
  const back = rawTextToMem(raw, 1024, 0xff);
  check(typeof back !== 'string', 'raw reads back');
  if (typeof back !== 'string') {
    eq(back.pages, wordsToPages(words, 300, 8), 'raw round trip at start 300');
    const at = (a: number) => back.pages[Math.floor(a / MEM_PAGE_SIZE)]?.[a % MEM_PAGE_SIZE] ?? 0;
    eq([at(299), at(300), at(306), at(311), at(312)], [0, 0x12, 0xab, 7, 0], 'raw words at their addresses');
  }
  // 32-bit words in raw
  const w32 = [0xffffffff, 0x80000000, 1];
  const b32 = rawTextToMem(rawTextOf(w32, 0, 32), 16, 0xffffffff);
  eq(typeof b32 !== 'string' && [0, 1, 2].map((i) => b32.pages['0'][i]), w32, 'raw 32-bit round trip');
  // plain hex: padded digits, reads back from address 0
  const hex = plainHexOf([0x1, 0xabc, 0xffff], 16);
  eq(hex, '0001\n0abc\nffff\n', 'plain hex text');
  const bh = rawTextToMem(hex, 16, 0xffff);
  eq(typeof bh !== 'string' && bh.pages['0'].slice(0, 4), [1, 0xabc, 0xffff, 0], 'plain hex round trip');
  // values wider than the data width are cut
  eq(wordsToPages([0x1ff], 0, 8)['0'][0], 0xff, 'pages keep the data bits');
  eq(wordsToPages([0, 0], 0, 8), {}, 'all-zero pages left out');
  // C arrays
  eq(cIdentifier('my image (2).png'), 'my_image_2', 'C identifier');
  eq(cIdentifier('8bit.wav'), '_8bit', 'C identifier starting with a digit');
  const c = cArrayOf('logo.png', [1, 0x234], 16, { WIDTH: 2, HEIGHT: 1 });
  eq(
    c,
    '#define LOGO_WIDTH 2\n#define LOGO_HEIGHT 1\n#define LOGO_LENGTH 2\n\nstatic const unsigned short logo[LOGO_LENGTH] = {\n  0x0001, 0x0234,\n};\n',
    'C array text',
  );
  check(cArrayOf('x', [1], 8).includes('unsigned char x['), 'C byte array');
  check(cArrayOf('x', [1], 24).includes('unsigned int x['), 'C int array');
  // the C array's values read back as the words
  const parsed = [...cArrayOf('img', Array.from({ length: 40 }, (_, i) => (i * 7) & 255), 8).matchAll(/0x([0-9a-f]+)/g)].map((m) => parseInt(m[1], 16));
  eq(parsed, Array.from({ length: 40 }, (_, i) => (i * 7) & 255), 'C array values');
  const cn = cNoteArrayOf('tune', [{ note: 0, frames: 10 }, { note: 15, frames: 5 }], 30);
  check(cn.includes('#define TUNE_FPS 30') && cn.includes('#define TUNE_LENGTH 2') && cn.includes('static const unsigned short tune[TUNE_LENGTH][2] = {\n  {0, 10}, {15, 5},\n};'), `C note array: ${cn}`);

  // loading into a ROM: the targets, the fit and the pages (the rest of the contents kept)
  const rom = configureRam(createComponentInstance('rom', 0, 0, 'IMG', 'IMG_rom'), { addrWidth: 4, dataWidth: 8 });
  const romWithOld = { ...rom, state: { ...rom.state, memPages: { '0': Array.from({ length: MEM_PAGE_SIZE }, (_, i) => (i === 0 ? 0x55 : 0)) } } };
  const ram = configureRam(createComponentInstance('ram', 0, 0, 'BUF', 'BUF_ram'), { addrWidth: 10, dataWidth: 32 });
  const not = createComponentInstance('not', 0, 0, 'N', 'N_not');
  const targets = memoryTargets([romWithOld, not, ram]);
  eq(targets.map((t) => [t.type, t.label, t.addrWidth, t.dataWidth, t.capacity]), [['rom', 'IMG', 4, 8, 16], ['ram', 'BUF', 10, 32, 1024]], 'memory targets');
  eq(loadFit(targets[0], 10, 10), { stored: 6, dropped: 4 }, 'load fit cut');
  const pg = loadedPages(romWithOld, 10, [0x101, 2, 3, 4, 5, 6, 7, 8]);
  eq(pg['0'].slice(0, 16), [0x55, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6], 'loaded pages: data bits, old word kept, cut at capacity');
  check(romWithOld.state.memPages!['0'][10] === 0, 'the part state is not changed');
}

// ---------- 6. texts
{
  const keys = (o: Record<string, unknown>, p = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]));
  const ke = keys(en).sort();
  const kt = keys(tr).sort();
  eq(ke.filter((k) => !kt.includes(k)), [], 'keys missing in tr');
  eq(kt.filter((k) => !ke.includes(k)), [], 'keys missing in en');
  const src = readFileSync(join(process.cwd(), 'src/mediaConvert/ui/MediaConvertDialog.tsx'), 'utf8');
  const used = [...src.matchAll(/\bt\('([a-zA-Z0-9_.]+)'/g)].map((m) => m[1]);
  check(used.length > 20, `the window's keys are found (${used.length})`);
  eq([...new Set(used.filter((k) => !ke.includes(k)))], [], 'keys the window uses that are missing');
  // keys built from ids (t(`format.${id}`) and the like)
  for (const f of COLOR_FORMATS) check(ke.includes(`format.${f.id}`), `format.${f.id} text`);
}

console.log(`media-convert: ${checks - failures}/${checks} checks passed`);
if (failures) process.exitCode = 1;

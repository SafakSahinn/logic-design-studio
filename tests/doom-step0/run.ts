// Doom step 0 / 1: the ELF on the OS machine (profile V, bare, 64 MB RAM, instruction timebase), the WAD in RAM at
// 0x8200_0000 with a header (magic, length) at 0x81ff_fff0. dg_lds.c draws on the machine's display; the frames its
// "LDS snap N" lines name become PNGs. The RTC follows the instructions (INSTRUCTIONS_PER_MS), so a run is the same
// on every host. Mode "keys": the game without -timedemo; keys typed on the title screen must open and walk the menu.
// Mode "saves": a new game, saved to the first slot (F2, a name, Enter), walked on, then loaded back (F3): the save
// file is written in RAM (libc.c) and read back whole, and the loaded view is the saved one, not the walked one. Then
// the machine is reset: the save store (0x1000_4000) kept the slot's file, the port reads it back at start, and F3 on
// the title screen loads the saved view again. Before the reset F8 turns the messages off: the port writes default.cfg
// to the store, and after the reset it starts with the messages off.
// In every mode the host takes the sound output's frames at the RTC's clock, as the page's audio output would (an
// underrun when the port is late). Mode "sound": the title screen is silent, the menu's keys make sounds, and a shot
// fired in a new game is the pistol's lump (DSPISTOL) mixed at the game's volume, frame for frame; the music: the
// title's song is handed over as a MIDI file to play once, the level's to loop, and both read as MIDI.
// Bundled by run.mjs. usage: node run.mjs <repo> <doom.elf> <wad> <frames dir> [timedemo | keys | saves | sound]
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf } from '../../src/soc/program';
import { OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';
import { GoldfishRtc } from '../../src/soc/profileV/goldfishRtc';
import { parseMidi } from '../../src/parts/osMachine/midi';

/** The RTC's clock in the headless run: this many instructions make a millisecond (15 MIPS, step 0's nominal speed) */
const INSTRUCTIONS_PER_MS = 15_000;
const savesMode = process.argv[6] === 'saves';
const soundMode = process.argv[6] === 'sound';
const keysMode = process.argv[6] === 'keys' || savesMode || soundMode;
const outDir = process.argv[5] ?? '.';

const [, , , elfPath, wadPath] = process.argv;
const image = programFromElf(readElf(new Uint8Array(readFileSync(elfPath)), { machine: EM_RISCV, littleEndian: true }));
const m = new OsMachine({ profile: PROFILE_V, ramBytes: 64 * 1024 * 1024, timebaseHz: 0 });
const display = m.display;
if (!display) throw new Error('profile V has no display');
const rtc = (m.devices as readonly unknown[]).find((d): d is GoldfishRtc => d instanceof GoldfishRtc);
if (!rtc) throw new Error('profile V has no goldfish RTC');
rtc.now = () => m.core.csr.instret / INSTRUCTIONS_PER_MS;
const simMs = () => m.core.csr.instret / INSTRUCTIONS_PER_MS;
// the last few shown frames by PRESENT number: an "LDS snap N" line reaches the console after frame N's PRESENT
const shown = new Map<number, Uint8ClampedArray>();
display.onPresent = () => {
  shown.set(display.presents, display.frame.slice());
  shown.delete(display.presents - 8);
};
let n = 0;
let line = '';
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (b: Uint8Array) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function png(w: number, h: number, rgb: Uint8Array): Buffer {
  const chunk = (t: string, d: Uint8Array) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); Buffer.from(d).copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgb.subarray(y * w * 3, (y + 1) * w * 3)).copy(raw, y * (w * 3 + 1) + 1);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]);
}
function savePng(tag: string, rgba: Uint8ClampedArray): void {
  const W = 320, H = 200, rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) { rgb[i * 3] = rgba[i * 4]; rgb[i * 3 + 1] = rgba[i * 4 + 1]; rgb[i * 3 + 2] = rgba[i * 4 + 2]; }
  writeFileSync(`${outDir}/snap-${tag}.png`, png(W, H, rgb));
}
/** Frame N of dg_lds.c is the display's PRESENT N + 1 */
function snap(frame: number): void {
  const f = shown.get(frame + 1);
  if (!f) throw new Error(`frame ${frame} (PRESENT ${frame + 1}) is no longer kept; ${display!.presents} shown`);
  savePng(String(frame), f);
}
const lines: string[] = [];
m.onOutput = (b) => {
  if (b === 10) { lines.push(line); console.log(line); const sm = /^LDS snap (\d+)/.exec(line); if (sm) snap(Number(sm[1])); line = ''; }
  else if (b !== 13) line += String.fromCharCode(b);
};
const r = m.load(image);
if (!r.ok) throw new Error(`load failed at 0x${r.address.toString(16)} (${r.reason})`);
// the WAD as the machine's data file (machine.ts: at 0x8200_0000, its header at 0x81ff_fff0), put back at every reset
const wad = readFileSync(wadPath);
if (!m.setDataFile({ bytes: new Uint8Array(wad.buffer, wad.byteOffset, wad.length), name: 'freedoom1.wad' })) throw new Error('the WAD does not fit the RAM');

// the keys test: the title screen, then Escape (the menu opens), Down (the skull moves to the next item), Enter
// (Options, the item Down moved to). Times are the RTC's milliseconds; each shot is compared with the one before.
type Step = { at: number; key?: number; down?: boolean; shot?: string; reset?: true };
/** A key pressed at `at` ms and let go `hold` ms later */
const press = (at: number, key: number, hold = 80): Step[] => [{ at, key, down: true }, { at: at + hold, key, down: false }];
const ENTER = 0x28, ESC = 0x29, UP = 0x52, F2 = 0x3b, F3 = 0x3c, F8 = 0x41;
// the saves test: Escape, then Enter three times (New Game, the first episode, the default skill); in the game F2
// opens the save menu, Enter takes the first slot, "ab" names it and Enter saves; Up held walks on; F3 and Enter load it
const SAVE_SCRIPT: Step[] = [
  { at: 2400, shot: 'title' },
  ...press(2600, ESC), ...press(3000, ENTER), ...press(3400, ENTER), ...press(3800, ENTER),
  { at: 5000, shot: 'game' },
  ...press(5200, F2), ...press(5600, ENTER), ...press(5900, 0x04), ...press(6100, 0x05), ...press(6400, ENTER),
  { at: 7000, shot: 'saved' },
  ...press(7200, UP, 1500),
  { at: 9000, shot: 'walked' },
  ...press(9200, F3), ...press(9600, ENTER),
  // (after the screen wipe the load starts with)
  { at: 12500, shot: 'loaded' },
  // F8: the messages off (a setting: default.cfg is written within a second)
  ...press(12600, F8),
  // a machine reset: the RTC and the times below start from 0 again
  { at: 14200, reset: true },
  { at: 2400, shot: 'title-again' },
  ...press(2600, F3), ...press(3000, ENTER),
  { at: 6500, shot: 'reloaded' },
];
// the sound test: the title screen (no effects: silence), the menu opened and walked (its sounds), a new game, then
// Ctrl (fire) once; the windows are the RTC's milliseconds the checks below read the frames of
const CTRL = 0xe0;
const SOUND_SCRIPT: Step[] = [
  { at: 2400, shot: 'title-music' },
  ...press(2600, ESC), ...press(3000, ENTER), ...press(3400, ENTER), ...press(3800, ENTER),
  { at: 5200, shot: 'game' },
  ...press(6000, CTRL, 100),
  { at: 7500, shot: 'fired' },
];
const SOUND_WINDOWS = { title: [1000, 2500], menu: [2600, 4400], quiet: [5000, 6000], shot: [6000, 7500] } as const;
const KEY_SCRIPT: Step[] = soundMode ? SOUND_SCRIPT : savesMode ? SAVE_SCRIPT : [
  { at: 2400, shot: 'title-a' },
  { at: 2500, shot: 'title-b' },
  { at: 2600, key: 0x29, down: true }, { at: 2700, key: 0x29, down: false },
  { at: 3000, shot: 'menu' },
  { at: 3100, key: 0x51, down: true }, { at: 3200, key: 0x51, down: false },
  { at: 3500, shot: 'menu-down' },
  { at: 3600, key: 0x28, down: true }, { at: 3700, key: 0x28, down: false },
  { at: 4200, shot: 'options' },
];
const shots = new Map<string, Uint8ClampedArray>();
/** The song the sound output had at each shot */
const songs = new Map<string, { seq: number; bytes: Uint8Array | null; loop: boolean; paused: boolean; volume: number }>();
let step = 0;

// the sound output, taken at the RTC's clock from the moment the port turns it on: frames[i] is the frame played at
// audioStart + i / rate ms (a frame the FIFO did not have is silence, and counted)
const audio = m.audio;
if (!audio) throw new Error('profile V has no sound output');
let audioStart = -1;
let audioFrames = new Uint32Array(1 << 16);
let audioLen = 0;
let audioMissing = 0;
/** audioLen and audioMissing when the game had shown its first frame (the port's start-up, the WAD read, is over) */
let firstFrame = -1;
let missingBefore = 0;
const takeBuf = new Uint32Array(4096);
function takeSound(): void {
  if (!audio!.on) return;
  if (audioStart < 0) audioStart = simMs();
  if (firstFrame < 0 && display!.presents > 0) {
    firstFrame = audioLen;
    missingBefore = audioMissing;
  }
  const want = Math.floor(((simMs() - audioStart) * audio!.rate) / 1000) - audioLen;
  for (let left = want; left > 0; ) {
    const ask = Math.min(left, takeBuf.length);
    const got = m.takeAudio(takeBuf, ask);
    if (audioLen + ask > audioFrames.length) {
      const grown = new Uint32Array(audioFrames.length * 2);
      grown.set(audioFrames);
      audioFrames = grown;
    }
    audioFrames.set(takeBuf.subarray(0, got), audioLen);
    audioFrames.fill(0, audioLen + got, audioLen + ask);
    audioMissing += ask - got;
    audioLen += ask;
    left -= ask;
  }
}
const frameAt = (ms: number) => Math.max(0, Math.min(audioLen, Math.floor(((ms - audioStart) * audio!.rate) / 1000)));
const left16 = (f: number) => (f << 16) >> 16;
const right16 = (f: number) => f >> 16;
/** The loudest sample (either side) in the frames between two RTC times */
function peakIn(from: number, to: number): number {
  let p = 0;
  for (let i = frameAt(from); i < frameAt(to); i++) p = Math.max(p, Math.abs(left16(audioFrames[i])), Math.abs(right16(audioFrames[i])));
  return p;
}

if (m.core.runState !== 'running') m.core.toggleRun();
const t0 = performance.now();
let lastReport = t0;
for (;;) {
  m.updateIrqs();
  const res = m.run(keysMode ? 30000 : 200000);
  n += res.executed;
  takeSound();
  if (m.exitCode !== null || res.reason === 'halt') break;
  if (keysMode) {
    while (step < KEY_SCRIPT.length && simMs() >= KEY_SCRIPT[step].at) {
      const s = KEY_SCRIPT[step++];
      if (s.reset) {
        m.reset();
        if (m.core.runState !== 'running') m.core.toggleRun();
        // (the sound starts over with the port)
        audioStart = -1;
        audioLen = 0;
        firstFrame = -1;
        console.log('[host] machine reset');
        break;
      }
      if (s.key !== undefined) {
        if (!m.keyEvent(s.key, s.down!)) throw new Error('the keyboard FIFO is full');
      } else if (s.shot) {
        if (display.presents === 0) throw new Error(`nothing shown by ${s.at} ms`);
        shots.set(s.shot, display.frame.slice());
        songs.set(s.shot, { ...audio.music });
        savePng(`keys-${s.shot}`, display.frame);
        console.log(`[host] ${s.shot} at ${s.at} ms: PRESENT ${display.presents}`);
      }
    }
    if (step === KEY_SCRIPT.length) break;
  }
  const now = performance.now();
  if (now - lastReport > 30000) { console.log(`[host] ${(n / 1e6).toFixed(0)} M instructions, ${(n / (now - t0) / 1000).toFixed(1)} MIPS`); lastReport = now; }
}
const ms = performance.now() - t0;
console.log(`[host] exit ${m.exitCode}, ${n} instructions in ${(ms / 1000).toFixed(1)} s = ${(n / ms / 1000).toFixed(2)} MIPS on this host`);
// a -timedemo run ends at I_Error ("timed N gametics ..."): the numbers over the whole demo
const timed = lines.map((l) => /^timed (\d+) gametics/.exec(l)).find(Boolean);
const at = (re: RegExp) => Number(lines.map((l) => re.exec(l)).find(Boolean)?.[1] ?? NaN);
if (timed) {
  const tics = Number(timed[1]);
  const nodraw = !lines.some((l) => l.startsWith('LDS first frame'));
  const start = nodraw ? at(/^LDS init done at (\d+)/) : at(/^LDS first frame after (\d+)/);
  console.log(`[host] whole demo: ${tics} tics, ${Math.round((n - start) / tics)} instructions per ${nodraw ? 'tic (game logic, no drawing)' : 'frame (one tic + drawing)'}`);
}
console.log(`[host] sound: ${audioLen} frames at ${audio.rate} Hz from ${audioStart < 0 ? '-' : audioStart.toFixed(0)} ms, ${audio.queued} queued by the port, ${audioMissing} missing (underrun)`);
/** The music's checks: the title's song once, the level's looping, both MIDI files the host's reader takes */
function musicChecks(): [string, boolean][] {
  const read = (shot: string) => {
    const s = songs.get(shot);
    if (!s?.bytes) return null;
    try {
      const song = parseMidi(s.bytes);
      return { ...s, notes: song.events.filter((e) => e.type === 'on').length, seconds: song.duration };
    } catch (e) {
      return { ...s, notes: -1, seconds: 0, error: String(e) };
    }
  };
  const title = read('title-music'), level = read('game');
  const say = (x: ReturnType<typeof read>) => (x ? `${x.bytes!.length} bytes, ${x.loop ? 'looping' : 'once'}, ${x.notes} notes, ${x.seconds.toFixed(1)} s, volume ${x.volume}` : 'none');
  console.log(`[host] music: title ${say(title)}; level ${say(level)}`);
  return [
    ['the title\'s song is handed over as a MIDI file to play once', !!title && !title.loop && title.notes > 20 && title.volume > 0],
    ['the level\'s song replaces it, looping, a MIDI file too', !!level && level.loop && level.notes > 100 && level.seq !== title?.seq],
  ];
}
if (soundMode) {
  const same = (a: string, b: string) => { const x = shots.get(a)!, y = shots.get(b)!; return x.every((v, i) => v === y[i]); };
  // DSPISTOL from the WAD's directory: the samples after DMX's 16 padding bytes, as the port plays them
  const w = readFileSync(wadPath);
  let pistol: Uint8Array | null = null;
  let pistolRate = 0;
  for (let i = 0, dir = w.readUInt32LE(8); i < w.readUInt32LE(4); i++, dir += 16)
    if (w.toString('latin1', dir + 8, dir + 16).replace(/\0.*$/s, '') === 'DSPISTOL') {
      const at = w.readUInt32LE(dir), len = w.readUInt32LE(at + 4);
      pistol = new Uint8Array(w.buffer, w.byteOffset + at + 8 + 16, len - 32);
      pistolRate = w.readUInt16LE(at + 2);
    }
  if (!pistol) throw new Error('no DSPISTOL in the WAD');
  // the player's own sound: volume snd_SfxVolume (8 * 8), separation 128, so left 63 and right 64 (i_ldssound.c)
  const vol = 64, lv = Math.trunc((126 * vol) / 127), rv = Math.trunc((128 * vol) / 127);
  const start = (() => { for (let i = frameAt(SOUND_WINDOWS.shot[0]); i < frameAt(SOUND_WINDOWS.shot[1]); i++) if (audioFrames[i] !== 0) return i; return -1; })();
  // the port's resampling: source sample (i * step) >> 16 for output frame i, step = rate / mix rate in 16.16
  const step = Math.floor((pistolRate * 65536) / audio.rate);
  const sampleOf = (i: number) => pistol![Math.floor((i * step) / 65536)];
  const n = Math.min(Math.floor((pistol.length * 65536) / step), 2000);
  let mismatch = start < 0 ? n : 0;
  // (the first samples may be 128, silence: line the shot up by the first frame that is not)
  let skip = 0;
  while (skip < n && sampleOf(skip) === 128) skip++;
  if (start >= 0)
    for (let i = skip; i < n; i++) {
      const x = sampleOf(i) - 128, f = audioFrames[start + i - skip];
      if (left16(f) !== (x * lv) >> 1 || right16(f) !== (x * rv) >> 1) mismatch++;
    }
  const missingAfter = audioMissing - missingBefore;
  console.log(`[host] sound frames missing before the first frame ${missingBefore}, after it ${missingAfter} of ${audioLen - firstFrame}`);
  const peaks = Object.fromEntries(Object.entries(SOUND_WINDOWS).map(([k, [a, b]]) => [k, peakIn(a, b)]));
  console.log(`[host] sound peaks: ${Object.entries(peaks).map(([k, p]) => `${k} ${p}`).join(', ')}; the shot starts at ${start < 0 ? '-' : ((start / audio.rate) * 1000 + audioStart).toFixed(0)} ms, ${mismatch} of its first ${n - skip} frames unlike DSPISTOL`);
  const checks: [string, boolean][] = [
    ['the port turns the sound output on at 22,050 Hz', audioStart >= 0 && audio.rate === 22050],
    ['the title screen is silent (no effect plays)', audioLen > frameAt(SOUND_WINDOWS.title[1]) - 1 && peaks.title === 0],
    ['the menu\'s keys make sounds', peaks.menu > 1000],
    ['the new game starts, quiet before the shot', !same('game', 'fired') && peaks.quiet === 0],
    ['Ctrl fires: the pistol\'s lump at the game\'s volume (left 63, right 64), frame for frame', start >= 0 && mismatch === 0],
    ...musicChecks(),
    ['the port keeps the FIFO filled once the game runs (under 1 % of the frames missing after the first frame)', missingAfter < (audioLen - firstFrame) / 100],
  ];
  for (const [what, ok] of checks) console.log(`[host] ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
} else if (savesMode) {
  const same = (a: string, b: string) => { const x = shots.get(a)!, y = shots.get(b)!; return x.every((v, i) => v === y[i]); };
  /** Pixels that differ between two shots, above the status bar (the view and the messages) */
  const differ = (a: string, b: string) => { const x = shots.get(a)!, y = shots.get(b)!; let d = 0; for (let i = 0; i < 320 * 168; i++) if (x[i * 4] !== y[i * 4] || x[i * 4 + 1] !== y[i * 4 + 1] || x[i * 4 + 2] !== y[i * 4 + 2]) d++; return d; };
  const saveLines = (re: RegExp) => lines.map((l) => re.exec(l)).filter((r): r is RegExpExecArray => !!r && r[1].endsWith('.dsg'));
  const written = saveLines(/^LDS save file (\S+): (\d+) bytes written/);
  const read = saveLines(/^LDS save file (\S+): (\d+) bytes read/);
  const fromStore = saveLines(/^LDS save file (\S+): (\d+) bytes from the save store/);
  const stored = [...m.saves!.files].filter(([k]) => k.endsWith('.dsg')).map(([k, v]) => `${k} ${v.length}`);
  // the settings: as the port started (before and after the reset), the file in the store
  const settings = lines.map((l) => /^LDS settings (read|default):(.*)$/.exec(l)).filter(Boolean).map((r) => ({ from: r![1], values: r![2].trim() }));
  const setting = (i: number, name: string) => Number(new RegExp(`\\b${name} (-?\\d+)`).exec(settings[i]?.values ?? '')?.[1] ?? NaN);
  const cfg = m.saves!.files.get('default.cfg');
  const cfgText = cfg ? new TextDecoder().decode(cfg) : '';
  console.log(`[host] settings at the start: ${settings.map((s) => `${s.from}: ${s.values}`).join('; after the reset ')}`);
  console.log(`[host] default.cfg in the store: ${cfg ? `${cfg.length} bytes, ${JSON.stringify(cfgText)}` : 'none'}`);
  const reloaded = differ('saved', 'reloaded');
  const size = written.length ? Number(written[written.length - 1][2]) : 0;
  const walked = differ('saved', 'walked'), loaded = differ('saved', 'loaded');
  console.log(`[host] save files: ${written.map((w) => `${w[1]} ${w[2]} written`).join(', ')}; ${read.map((r) => `${r[1]} ${r[2]} read`).join(', ')}`);
  console.log(`[host] pixels of the view unlike the saved one: walked ${walked}, loaded ${loaded}, loaded after the reset ${reloaded}`);
  console.log(`[host] the save store holds: ${stored.join(', ') || 'nothing'}; read back after the reset: ${fromStore.map((r) => `${r[1]} ${r[2]}`).join(', ') || 'nothing'}`);
  const checks: [string, boolean][] = [
    ['the new game starts (the view is no longer the title screen)', !same('title', 'game')],
    ['F2 and Enter write the save (temp.dsg, renamed to the slot\'s file)', written.length === 1 && /temp\.dsg$/.test(written[0][1]) && size > 1000],
    ['walking changes the view', walked > 2000],
    ['F3 and Enter read the slot\'s file back whole', read.some((r) => /doomsav0\.dsg$/.test(r[1]) && Number(r[2]) === size)],
    ['the loaded view is the saved one, not the walked one', loaded * 4 < walked],
    ['the save store keeps the slot\'s file (and not temp.dsg)', stored.length === 1 && stored[0] === `doomsav0.dsg ${size}`],
    ['after a reset the port reads it back from the store', fromStore.length === 1 && fromStore[0][1] === 'doomsav0.dsg' && Number(fromStore[0][2]) === size],
    ['F3 on the title screen after the reset loads the saved view', !same('title-again', 'reloaded') && reloaded * 4 < walked],
    ['the first start has the default settings (messages on)', settings.length === 2 && settings[0].from === 'default' && setting(0, 'show_messages') === 1],
    ['F8 writes default.cfg to the store, with the messages off', lines.filter((l) => l === 'LDS settings written').length === 1 && /^show_messages +0$/m.test(cfgText) && /^screenblocks +10$/m.test(cfgText)],
    ['after the reset the port reads it back: the messages stay off, the rest as before', settings[1]?.from === 'read' && setting(1, 'show_messages') === 0 && settings[1].values === settings[0].values.replace('show_messages 1', 'show_messages 0')],
  ];
  for (const [what, ok] of checks) console.log(`[host] ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
} else if (keysMode) {
  const same = (a: string, b: string) => { const x = shots.get(a)!, y = shots.get(b)!; return x.every((v, i) => v === y[i]); };
  const checks: [string, boolean][] = [
    ['the title screen stays as it is with no key', same('title-a', 'title-b')],
    ['Escape opens the menu', !same('title-b', 'menu')],
    ['Down moves in the menu', !same('menu', 'menu-down')],
    ['Enter opens the chosen item (Options)', !same('menu-down', 'options')],
  ];
  for (const [what, ok] of checks) console.log(`[host] ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
} else process.exitCode = m.exitCode === 0 || timed ? 0 : 1;

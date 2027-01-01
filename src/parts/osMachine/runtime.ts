// Run-time side of the OS machine part: one machine (src/soc/osMachine) and its runner per component id, outside the
// circuit, with the terminal screen its console writes to. The machine runs on the page's thread in time slices
// (OsRunner: at most `sliceMs` at a time, about `duty` of the time), not on the circuit's clock: it is not wired to
// the circuit, and its window, the GDB stub and the registers view read it synchronously (see
// docs/design/os-machine.md for why not the simulation worker).
//
// The machines are kept per sheet (setMachineSheet): a part's machine is its sheet's and its component id's, so two
// sheets holding the same id (an older file, a lesson's sheet, a part cut on one sheet and pasted on another) do not
// share one machine, program and console. Only the shown sheet's machines run; another sheet's keep their state.
//
// A change of the profile or the ROM / RAM sizes builds a new machine (the program is loaded into it again); a change of the
// timebase applies at once. A machine whose part left the circuit pauses (syncRun); it is dropped beyond CACHE_LIMIT.
// In the Linux mode the payload (a kernel Image or an ELF) boots in S-mode under the built-in SBI with the part's
// bootargs and the initramfs chosen in the window (kept here, not in the circuit file, as the program is).
//
// Pins (track O, pins.ts): the part's simulate() hands the circuit's levels to the machine between its slices; a
// change of the GPIO port's outputs asks the canvas to simulate again once the slice that made it has ended (so the
// circuit sees the outputs as each slice left them); while the simulation worker runs the circuit, the change goes to
// the worker instead (pinLink.ts). A machine made or built anew takes the levels the part's input pins already show
// (inputs.ts): nothing else would hand them over until the circuit is simulated again or a worker snapshot changes
// them. A part with a built-in program (a preset's ELF) loads it when
// its machine is made, and starts it when the part says so; a part with builtIn 'doom' fetches the ELF and its WAD
// from the desktop app (builtIn.ts) instead, sets the WAD as the data file and starts Doom.
//
// The data file (bare mode, machine.ts): a file the machine puts into its RAM at every reset (0x8200_0000, a header
// below it), kept here as the initramfs is (not in the circuit file), and given to every machine built anew.
//
// Pin sync (OsRunner.pinSync; os-machine.md §9 "Latency"): while the part's GPIO out is wired (as the last
// simulation on the page found it), a change of the outputs ends the machine's slice and the machine waits until the
// circuit has taken them: on the page, the next simulation of the part (pinsTakenOnPage); during a worker run, the
// first snapshot whose circuit took the post that carried them (pinLink.ts); at most PIN_WAIT_MS.
//
// Sound (profile V's sound output, sound.ts): while a machine of the shown sheet runs and its program has the output
// on, a timer pumps its frames out at the page's audio clock every SOUND_PUMP_MS (between the slices); the window's
// Mute and the app's sound switch drop them instead. The timer runs only while some machine runs or still has a pump.
//
// Saves (profile V's save store, saves.ts): a machine's store holds its program's saves (the built-in Doom's, or the
// loaded ELF's by its file name), shared by every machine of that program and kept by the desktop app or IndexedDB.
// Doom starts once they are loaded.
import { EM_RISCV, ElfError, SOC_NAMESPACE, programFromElf, readElf, type ProgramImage } from '../../soc';
import { DATA_FILE_ADDRESS, OsMachine, OsRunner, PROFILE_T, PROFILE_V, isInitramfs, type OsDataFile, type OsRunnerHost } from '../../soc/osMachine';
import i18n from '../../i18n';
import { termBlank, termFeed, type TermOptions, type TermScreen } from '../../terminal/screen';
import type { CircuitComponentInstance } from '../../types/circuit';
import { requestSimulation } from '../registry';
import { trim } from '../shared/socRuntime';
import { SCREEN_COLS, SCREEN_ROWS, isLinux, machineState, runDuty, type OsMachinePartState } from './model';
import { doomBridge, type BuiltInState } from './builtIn';
import { hex, t } from './text';
import { osPinsChanged, osPinsLinked, osPinsSeq, setOsEdgesHandler, setOsPinOutsProvider, setOsSnapshotHandler, type OsPinOuts } from './pinLink';
import { applyPins, applyPinsOf } from './inputs';
import { MachineMusic, pumpSound, soundPlan, type SoundPump, type SoundState } from './sound';
import { persistChange, programSaves, resetSavesForTests, storeNameOf, subscribeSaves, type ProgramSaves } from './saves';

export { setAppSoundMuted } from './sound';

const CACHE_LIMIT = 16;
/** The console's screen options: LF starts a new line (as the toolchain's '\n'), Backspace erases */
const TERM_OPTIONS: TermOptions = { lineEnd: 'lf', bsErase: true, scrollback: 1000 };
/** Console bytes kept for one screen update at most (more than the screen and its scrollback hold) */
const PENDING_LIMIT = 128 * 1024;
/** How often the windows and the body hear of console output and status changes */
const NOTIFY_MS = 50;
/** How often the sound of the running machines is pumped */
const SOUND_PUMP_MS = 10;

export interface MachineRuntime {
  /** The map's key: the sheet and the component id (keyOf) */
  key: string;
  /** The sheet the machine belongs to, and its part's component id */
  sheet: string;
  id: string;
  machine: OsMachine;
  runner: OsRunner;
  /** The console's screen (the window and the body draw it) */
  screen: TermScreen;
  /** The loaded program and its file name */
  image: ProgramImage | null;
  programName: string | null;
  /** Bumped on every change the windows show */
  version: number;
  config: string;
  pending: number[];
  /** The Linux mode's initramfs and its file name */
  initrd: Uint8Array | null;
  initrdName: string | null;
  /** The bare mode's data file (the machine holds it too when it fits its RAM) */
  dataFile: OsDataFile | null;
  /** A built-in program the desktop app ships (builtIn 'doom'): how its fetch went, null for none */
  builtIn: { state: BuiltInState; message?: string } | null;
  /** The pins' inputs as last handed to the machine (pins.ts), '' before the first */
  pinsIn: string;
  /** GPIO out is wired, as the last simulation of the part on the page found it (pin sync) */
  outWired: boolean;
  /** During a worker run: the post (osPinsSeq) of the outputs the machine waits for, 0 none */
  pinsWait: number;
  /** The window's Mute (not in the circuit file) */
  soundMuted: boolean;
  /** The sound being pumped out, null while off */
  sound: SoundPump | null;
  /** What the sound does now (the window shows it) */
  soundState: SoundState;
  /** The music's synthesizer, made with the machine's first song */
  music: MachineMusic | null;
  /** The saves of the loaded program (the machine's save store holds them), null for none */
  saves: ProgramSaves | null;
}

const runtimes = new Map<string, MachineRuntime>();
const listeners = new Set<() => void>();
let version = 0;
/** The sheet the canvas shows: the part ids the hooks, windows and the worker name are this sheet's */
let shownSheet = '';
const keyOf = (id: string, sheet = shownSheet): string => `${sheet}\n${id}`;

/**
 * The canvas shows another sheet (CircuitSimulator, at the commit that shows it, before its simulation): the ids the
 * part's hooks and windows name from now on are that sheet's parts. The bodies draw again at once
 */
export function setMachineSheet(sheet: string): void {
  if (sheet === shownSheet) return;
  shownSheet = sheet;
  version++;
  for (const l of listeners) l();
}
let notifyTimer: ReturnType<typeof setTimeout> | null = null;

/** The page's scheduler: a zero delay through a MessageChannel (setTimeout(0) is clamped to 4 ms when nested) */
let channel: MessageChannel | null = null;
const soon: (() => void)[] = [];
const pageHost: OsRunnerHost = {
  now: () => performance.now(),
  schedule(fn, ms) {
    if (ms <= 0 && typeof MessageChannel !== 'undefined') {
      if (!channel) {
        channel = new MessageChannel();
        channel.port1.onmessage = () => soon.shift()?.();
      }
      let live = true;
      soon.push(() => {
        if (live) fn();
      });
      channel.port2.postMessage(0);
      return () => {
        live = false;
      };
    }
    const id = setTimeout(fn, Math.max(0, ms));
    return () => clearTimeout(id);
  },
};

function flush(): void {
  notifyTimer = null;
  for (const rt of runtimes.values()) {
    if (rt.pending.length === 0) continue;
    rt.screen = termFeed(rt.screen, rt.pending, TERM_OPTIONS);
    rt.pending = [];
    rt.version++;
  }
  version++;
  for (const l of listeners) l();
}

/** Tells the windows and bodies soon (at most every NOTIFY_MS) */
export function notifyMachines(): void {
  if (notifyTimer === null) notifyTimer = setTimeout(flush, NOTIFY_MS);
}

export function subscribeMachines(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Changes whenever a machine changed (for useSyncExternalStore) */
export const machinesVersion = (): number => version;

const configOf = (s: OsMachinePartState) => `${s.profile}:${s.romBytes}:${s.ramBytes}:${isLinux(s) ? 'linux' : 'bare'}`;

function build(rt: Pick<MachineRuntime, 'pending' | 'initrd' | 'dataFile'>, s: OsMachinePartState): OsMachine {
  const linux = isLinux(s);
  const m = new OsMachine({ profile: s.profile === 'V' ? PROFILE_V : PROFILE_T, romBytes: s.romBytes, ramBytes: s.ramBytes, timebaseHz: s.timebaseHz, linux });
  if (linux) m.setBoot({ bootargs: s.bootargs, initrd: rt.initrd });
  // (a data file too large for this RAM stays in the runtime, not in the machine: the window says so)
  else if (rt.dataFile) m.setDataFile(rt.dataFile);
  m.onOutput = (b) => {
    rt.pending.push(b);
    if (rt.pending.length > PENDING_LIMIT) rt.pending.splice(0, rt.pending.length - PENDING_LIMIT / 2);
    notifyMachines();
  };
  m.onPinsChange = pinsChanged;
  return m;
}

/**
 * The GPIO outputs changed: the canvas simulates again after the current slice (once, however often they changed), or
 * the worker run takes them (pinLink.ts)
 */
let pinsQueued = false;
function pinsChanged(): void {
  if (pinsQueued) return;
  pinsQueued = true;
  // (the page's zero delay: a machine waiting for the circuit must not wait for a clamped timer)
  pageHost.schedule(() => {
    pinsQueued = false;
    if (!osPinsChanged()) return requestSimulation();
    // (a worker run: the machines waiting for these outputs go on at the snapshot that names this post)
    const posted = osPinsSeq();
    for (const rt of runtimes.values()) if (rt.runner.holding && rt.pinsWait === 0) rt.pinsWait = posted;
  }, 0);
}

setOsSnapshotHandler((taken) => {
  for (const rt of runtimes.values())
    if (rt.pinsWait !== 0 && rt.pinsWait <= taken) {
      rt.pinsWait = 0;
      rt.runner.pinsTaken();
    }
});

// The input levels the worker's circuit gave a part between two snapshots, in order: each edge latches in the
// machine (the port's pending bits, the PLIC's gateway) as on the page. They are the shown sheet's: the session shows
// a snapshot only while the page's lists are the ones the worker runs, and a sheet shown anew is an edit first (a new
// epoch, the older snapshots dropped)
setOsEdgesHandler((edges) => {
  for (const id of Object.keys(edges)) {
    const rt = runtimes.get(keyOf(id));
    const log = edges[id];
    if (rt) for (let i = 0; i + 2 < log.length; i += 3) applyPins(rt, { value: log[i], driven: log[i + 1] }, log[i + 2]);
  }
});

/** The part was simulated on the page with GPIO out as its machine drives it now: a machine waiting for that goes on */
export function pinsTakenOnPage(rt: MachineRuntime, wired: boolean): void {
  rt.outWired = wired;
  if (!osPinsLinked()) rt.runner.pinsTaken();
}

// GPIO out of every machine, for a worker run (pinLink.ts)
setOsPinOutsProvider(() => {
  const outs: OsPinOuts = {};
  for (const rt of runtimes.values()) {
    const o = rt.sheet === shownSheet ? rt.machine.gpio?.outputs() : undefined;
    if (o) outs[rt.id] = [o.value >>> 0, o.enable >>> 0];
  }
  return outs;
});

const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** A part's built-in program (a preset's ELF): loaded into its new machine, started when the part says so */
function loadBuiltIn(rt: MachineRuntime, s: OsMachinePartState): void {
  if (s.builtIn === 'doom') {
    void fetchDoom(rt, s.autorun === true);
    return;
  }
  if (!s.elf) return;
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(s.elf);
  } catch {
    return;
  }
  if (loadElf(rt, bytes, s.elfName ?? 'program.elf').ok && s.autorun) rt.runner.start();
}

const builtInState = (rt: MachineRuntime, state: BuiltInState, message?: string): void => {
  rt.builtIn = { state, message };
  rt.version++;
  notifyMachines();
};

/**
 * Doom from the desktop app: its ELF and freedoom1.wad, the WAD as the data file (unless the user has set one of
 * their own meanwhile), then Doom starts. The web edition and a build without the files say why not
 */
async function fetchDoom(rt: MachineRuntime, autorun: boolean): Promise<void> {
  const bridge = doomBridge();
  if (!bridge) return builtInState(rt, 'web');
  builtInState(rt, 'loading');
  try {
    const [elf, wad] = await Promise.all([bridge.read('doom.elf'), bridge.read('freedoom1.wad')]);
    // (the part left the circuit and its machine was dropped meanwhile)
    if (runtimes.get(rt.key) !== rt) return;
    if (!elf.ok || !wad.ok) return builtInState(rt, 'missing');
    if (!rt.dataFile) {
      const d = setDataFile(rt, wad.bytes, 'freedoom1.wad');
      if (!d.ok) return builtInState(rt, 'error', d.message);
    }
    const l = loadElf(rt, elf.bytes, 'doom.elf');
    if (!l.ok) return builtInState(rt, 'error', l.message);
    // (Doom reads its saves at start: they are in the store first)
    await rt.saves?.loaded;
    if (runtimes.get(rt.key) !== rt) return;
    builtInState(rt, 'ready');
    if (autorun) rt.runner.start();
  } catch (e) {
    if (runtimes.get(rt.key) === rt) builtInState(rt, 'error', e instanceof Error ? e.message : String(e));
  }
}

function newRunner(rt: MachineRuntime, s: OsMachinePartState): OsRunner {
  const r = new OsRunner(rt.machine, pageHost, { duty: runDuty(s) });
  r.pinSync = () => rt.outWired;
  rt.pinsWait = 0;
  r.onChange = () => {
    rt.version++;
    notifyMachines();
    soundTimerOn();
  };
  return r;
}

// ---- sound

let soundTimer: ReturnType<typeof setInterval> | null = null;
const isRunning = (rt: MachineRuntime) => rt.runner.status === 'running' || rt.runner.status === 'waiting';

/** The sound timer runs while a machine with a sound output runs (or still has a pump to take down) */
function soundTimerOn(): void {
  if (soundTimer === null && [...runtimes.values()].some((rt) => rt.machine.audio && isRunning(rt))) soundTimer = setInterval(soundTick, SOUND_PUMP_MS);
}

function soundTick(): void {
  let keep = false;
  for (const rt of runtimes.values()) {
    const running = rt.sheet === shownSheet && isRunning(rt);
    const plan = soundPlan(rt.machine, running, rt.soundMuted);
    rt.sound = pumpSound(rt.machine, rt.sound, plan);
    if (rt.machine.audio && (rt.music || (plan === 'playing' && rt.machine.audio.music.bytes))) (rt.music ??= new MachineMusic()).sync(rt.machine, plan);
    // (a program asleep in WFI waiting for room in the FIFO: the half-full interrupt wakes it)
    if (rt.runner.status === 'waiting' && rt.machine.audio?.irqLevel()) rt.runner.wake();
    if (plan !== rt.soundState) {
      rt.soundState = plan;
      rt.version++;
      notifyMachines();
    }
    keep ||= rt.sound !== null || (rt.machine.audio !== null && isRunning(rt));
  }
  if (!keep && soundTimer !== null) {
    clearInterval(soundTimer);
    soundTimer = null;
  }
}

function dropSound(rt: MachineRuntime): void {
  rt.sound?.dispose();
  rt.sound = null;
  rt.music?.dispose();
  rt.music = null;
  rt.soundState = 'off';
}

// ---- saves

/** The machine's save store takes the loaded program's saves (a program with no store name: a map of its own) */
function attachSaves(rt: MachineRuntime): void {
  const device = rt.machine.saves;
  if (!device) return;
  const store = rt.image ? storeNameOf(rt.programName, rt.builtIn !== null && rt.programName === 'doom.elf') : null;
  const p = store ? programSaves(store) : null;
  rt.saves = p;
  device.attach(p ? p.files : new Map(), p ? (name, bytes) => persistChange(p, name, bytes) : null);
}

// (a program's saves changed: the windows show their lists again)
subscribeSaves(() => {
  for (const rt of runtimes.values()) if (rt.saves) rt.version++;
  notifyMachines();
});

/** The window's Mute */
export function setMachineMuted(rt: MachineRuntime, muted: boolean): void {
  rt.soundMuted = muted;
  rt.version++;
  notifyMachines();
}

/** The part's machine, made on first use, brought in line with the part's attributes */
export function machineRuntime(comp: CircuitComponentInstance): MachineRuntime {
  const s = machineState(comp);
  const key = keyOf(comp.id);
  let rt = runtimes.get(key);
  if (!rt) {
    const holder = { key, sheet: shownSheet, id: comp.id, screen: termBlank(SCREEN_COLS, SCREEN_ROWS), image: null, programName: null, version: 0, config: configOf(s), pending: [], initrd: null, initrdName: null, dataFile: null, builtIn: null, pinsIn: '', outWired: false, pinsWait: 0, soundMuted: false, sound: null, soundState: 'off', music: null, saves: null } as unknown as MachineRuntime;
    holder.machine = build(holder, s);
    holder.runner = newRunner(holder, s);
    rt = holder;
    runtimes.set(key, rt);
    applyPinsOf(rt, comp);
    const before = [...runtimes.values()];
    trim(runtimes, (k) => k === key, CACHE_LIMIT);
    for (const r of before)
      if (runtimes.get(r.key) !== r) {
        r.runner.dispose();
        dropSound(r);
        // (its outputs are gone)
        pinsChanged();
      }
    loadBuiltIn(rt, s);
    return rt;
  }
  configure(rt, comp, s);
  return rt;
}

/** The machine of the part with this component id on the shown sheet, when one exists (drawing) */
export function peekMachine(id: string): MachineRuntime | undefined {
  return runtimes.get(keyOf(id));
}

function configure(rt: MachineRuntime, comp: CircuitComponentInstance, s: OsMachinePartState = machineState(comp)): void {
  const config = configOf(s);
  if (config !== rt.config) {
    rt.runner.dispose();
    dropSound(rt);
    rt.config = config;
    rt.machine = build(rt, s);
    rt.runner = newRunner(rt, s);
    rt.pinsIn = '';
    applyPinsOf(rt, comp);
    // (a new machine: its port drives nothing yet)
    pinsChanged();
    if (rt.image && !rt.machine.load(rt.image).ok) {
      rt.image = null;
      rt.programName = null;
    }
    attachSaves(rt);
    rt.version++;
    notifyMachines();
  }
  if (rt.machine.sbi && rt.machine.boot.bootargs !== s.bootargs) applyBoot(rt, { bootargs: s.bootargs });
  if (rt.machine.timebaseHz !== s.timebaseHz) {
    const running = rt.runner.status === 'running' || rt.runner.status === 'waiting';
    if (running) rt.runner.pause();
    rt.machine.setTimebase(s.timebaseHz);
    if (running) rt.runner.start();
    rt.version++;
    notifyMachines();
  }
}

/**
 * Parts no longer in the circuit, and the machines of the sheets not shown: they pause (they keep their state; Start
 * goes on)
 */
export function syncMachines(comps: readonly CircuitComponentInstance[]): void {
  const here = new Set<string>();
  for (const c of comps) {
    const key = keyOf(c.id);
    here.add(key);
    const rt = runtimes.get(key);
    if (rt) configure(rt, c);
  }
  for (const [key, rt] of runtimes) if (!here.has(key) && (rt.runner.status === 'running' || rt.runner.status === 'waiting')) rt.runner.pause();
}

export type LoadOutcome = { ok: boolean; message: string };

const socText = (key: string, args: Record<string, unknown> = {}) => i18n.t(`${SOC_NAMESPACE}:${key}`, args);

/** Loads an RV32 ELF into the machine (paused at its entry point) */
export function loadElf(rt: MachineRuntime, bytes: Uint8Array, name: string): LoadOutcome {
  let image: ProgramImage;
  try {
    image = programFromElf(readElf(bytes, { machine: EM_RISCV, littleEndian: true }));
  } catch (e) {
    if (e instanceof ElfError) return { ok: false, message: socText(`elf.error.${e.code}`, e.args) };
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  rt.runner.pause();
  const r = rt.machine.load(image);
  if (!r.ok) return { ok: false, message: t(`load.${r.reason}`, { address: hex(r.address) }) };
  rt.runner.reset();
  rt.image = image;
  rt.programName = name;
  attachSaves(rt);
  rt.version++;
  notifyMachines();
  return { ok: true, message: t('load.done', { name, bytes: r.bytes, entry: hex(image.entry) }) };
}

/** Applies the Linux mode's boot configuration: a loaded payload boots again with it (paused); false: it does not fit */
function applyBoot(rt: MachineRuntime, patch: Parameters<OsMachine['setBoot']>[0]): boolean {
  if (rt.image) rt.runner.pause();
  const ok = rt.machine.setBoot(patch);
  if (ok && rt.image) rt.runner.reset();
  rt.version++;
  notifyMachines();
  return ok;
}

/** Linux mode: loads a kernel Image (or an ELF payload) and boots it, paused at its entry in S-mode */
export function loadKernel(rt: MachineRuntime, bytes: Uint8Array, name: string): LoadOutcome {
  rt.runner.pause();
  const r = rt.machine.loadKernel(bytes);
  if (!r.ok) return { ok: false, message: 'error' in r ? t(`linux.error.${r.error}`) : t(`load.${r.reason}`, { address: hex(r.address) }) };
  rt.runner.reset();
  rt.image = rt.machine.program;
  rt.programName = name;
  rt.version++;
  notifyMachines();
  const b = rt.machine.bootLayout;
  return { ok: true, message: t('linux.booted', { name, entry: hex(rt.machine.core.pc), dtb: b ? hex(b.dtbAddress) : '-' }) };
}

/** Linux mode: sets (or with null clears) the initramfs; a loaded payload boots again with it */
export function setInitrd(rt: MachineRuntime, bytes: Uint8Array | null, name: string | null): LoadOutcome {
  if (bytes && !isInitramfs(bytes)) return { ok: false, message: t('linux.notInitramfs') };
  if (!applyBoot(rt, { initrd: bytes })) return { ok: false, message: t('linux.initrdTooLarge') };
  rt.initrd = bytes;
  rt.initrdName = bytes ? name : null;
  return { ok: true, message: bytes ? t('linux.initrdSet', { name, bytes: bytes.length }) : t('linux.initrdCleared') };
}

/**
 * The bare mode: sets (or with null clears) the data file the machine puts into its RAM at every reset
 * (DATA_FILE_ADDRESS); the machine resets, paused
 */
export function setDataFile(rt: MachineRuntime, bytes: Uint8Array | null, name: string | null): LoadOutcome {
  const file = bytes ? { bytes, name: name ?? 'data.bin' } : null;
  rt.runner.pause();
  if (!rt.machine.setDataFile(file)) {
    const m = rt.machine;
    const room = Math.max(0, m.ram.base + m.ram.size - DATA_FILE_ADDRESS);
    return { ok: false, message: m.sbi ? t('dataFile.linux') : t('dataFile.tooLarge', { bytes: bytes?.length ?? 0, room }) };
  }
  rt.runner.reset();
  rt.dataFile = file;
  rt.version++;
  notifyMachines();
  return { ok: true, message: file ? t('dataFile.set', { name: file.name, bytes: file.bytes.length, address: hex(DATA_FILE_ADDRESS) }) : t('dataFile.cleared') };
}

/** Bytes typed into the console */
export function typeInto(rt: MachineRuntime, bytes: readonly number[]): void {
  if (bytes.length === 0) return;
  rt.runner.type(bytes);
  rt.version++;
  notifyMachines();
}

/**
 * A key went down or up on the machine's keyboard (profile V; a USB HID usage ID, hidUsageOf): a machine asleep in
 * WFI wakes to take the interrupt. Without a keyboard nothing happens
 */
export function keyInto(rt: MachineRuntime, usage: number, down: boolean): void {
  if (!rt.machine.keyboard || usage === 0) return;
  rt.machine.keyEvent(usage, down);
  rt.runner.wake();
  rt.version++;
  notifyMachines();
}

/** Clears the console's screen (not the program's state) */
export function clearScreen(rt: MachineRuntime): void {
  rt.pending = [];
  rt.screen = termBlank(SCREEN_COLS, SCREEN_ROWS);
  rt.version++;
  notifyMachines();
}

/** Test hook */
export function resetMachineRuntimeForTests(): void {
  for (const rt of runtimes.values()) {
    rt.runner.dispose();
    dropSound(rt);
  }
  runtimes.clear();
  resetSavesForTests();
  if (soundTimer !== null) clearInterval(soundTimer);
  soundTimer = null;
  shownSheet = '';
}

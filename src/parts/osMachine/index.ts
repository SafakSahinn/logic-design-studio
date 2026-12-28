// The OS machine (v4 phase C, track C1): a whole RV32IM computer in one part, free-running at its own speed, not on
// the circuit's clock: the core, a flat ROM and RAM, the machine timer, the PLIC and a UART to its own terminal, in
// the LDS-M profile T or profile V memory map (src/soc/osMachine, docs/design/os-machine.md). Its window runs it, loads programs,
// shows the console, the registers and the speed, and hosts the GDB server. Its pins (pins.ts, track O): a 32-bit GPIO
// port (GPIO in, GPIO out) and eight external interrupt inputs, which meet the circuit between the machine's slices.
// The RV32IM part stays the teaching processor on the circuit's clock.
import { registerNamespace } from '../../i18n';
import { EDGE_ALL_LEVEL } from '../shared/edgeRoles';
import { partNamespace, registerPart, type PartAttrEdit } from '../registry';
import { OsMachineEditorRow } from './editor';
import { drawOsMachine } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { BODY_HEIGHT, BODY_WIDTH, BOOTARGS_MAX, MODES, PROFILES, defaultRam, defaultTimebase, modePatch, RAM_SIZES, ROM_SIZES, TIMEBASES, machineState, newMachine, sizeText, withMachineState, type MachineCommand, type OsMachinePartState } from './model';
import { OS_MACHINE_INPUTS, OS_MACHINE_OUTPUTS, applyPinsShown, compileOsMachine, simulateOsMachine } from './pins';
import { peekMachine, syncMachines } from './runtime';
import { statusLine, t, timebaseText } from './text';
import { OsMachineWindow } from './window';

registerNamespace(partNamespace(PART_ID), { en, tr });

const sizeOptions = (sizes: readonly number[]) => sizes.map((n) => ({ value: n, label: sizeText(n) }));

/** A state edit, or null when nothing changes */
const edit = (comp: Parameters<typeof machineState>[0], patch: Partial<OsMachinePartState>): PartAttrEdit | null => {
  const s = machineState(comp);
  const changed = (Object.keys(patch) as (keyof OsMachinePartState)[]).some((k) => s[k] !== patch[k]);
  return changed ? { comp: withMachineState(comp, patch), stateOnly: true } : null;
};

registerPart({
  id: PART_ID,
  category: 'sequential',
  group: 'soc',
  width: BODY_WIDTH,
  height: BODY_HEIGHT,
  inputs: OS_MACHINE_INPUTS,
  outputs: OS_MACHINE_OUTPUTS,
  simulate: simulateOsMachine,
  // fast mode on the compiled kernel, on the page and in the simulation worker (pinLink.ts)
  kernel: { compile: compileOsMachine },
  // a worker run: the machine on the page takes the levels on its inputs from each snapshot
  fromWorker: applyPinsShown,
  // GPIO in and IRQ0-7 reach the free-running machine at any time
  edge: EDGE_ALL_LEVEL,
  // its outputs follow the machine, which runs outside the circuit
  volatile: true,
  attributes: [
    {
      key: 'profile',
      kind: 'select',
      options: () => PROFILES.map((p) => ({ value: p, label: t(`attributes.profile.${p}`) })),
      get: (comp) => machineState(comp).profile,
      set: (comp, value) => {
        const profile = String(value);
        if (!PROFILES.includes(profile)) return null;
        // a RAM or a timebase left at the old profile's default takes the new one's
        const s = machineState(comp);
        return edit(comp, {
          profile,
          ...(s.ramBytes === defaultRam(s.profile) ? { ramBytes: defaultRam(profile) } : {}),
          ...(s.timebaseHz === defaultTimebase(s.profile) ? { timebaseHz: defaultTimebase(profile) } : {}),
        });
      },
    },
    {
      key: 'mode',
      kind: 'select',
      // profile V only
      visible: (comp) => machineState(comp).profile === 'V',
      options: () => MODES.map((m) => ({ value: m, label: t(`attributes.mode.${m}`) })),
      get: (comp) => machineState(comp).mode,
      set: (comp, value) => {
        const p = modePatch(machineState(comp), String(value));
        return p ? edit(comp, p) : null;
      },
    },
    {
      key: 'romBytes',
      kind: 'select',
      // profile V has no ROM
      visible: (comp) => machineState(comp).profile === 'T',
      options: sizeOptions(ROM_SIZES),
      get: (comp) => machineState(comp).romBytes,
      set: (comp, value) => edit(comp, { romBytes: Number(value) }),
    },
    {
      key: 'ramBytes',
      kind: 'select',
      options: sizeOptions(RAM_SIZES),
      get: (comp) => machineState(comp).ramBytes,
      set: (comp, value) => edit(comp, { ramBytes: Number(value) }),
    },
    {
      key: 'timebase',
      kind: 'select',
      options: () => TIMEBASES.map((hz) => ({ value: hz, label: timebaseText(hz) })),
      get: (comp) => machineState(comp).timebaseHz,
      set: (comp, value) => edit(comp, { timebaseHz: Number(value) }),
    },
    {
      key: 'machine',
      kind: 'editor',
      singleOnly: true,
      editor: OsMachineEditorRow,
      get: () => '',
      set: (comp, value) => {
        let cmd: MachineCommand;
        try {
          cmd = JSON.parse(String(value)) as MachineCommand;
        } catch {
          return null;
        }
        if (cmd?.op === 'timebase' && TIMEBASES.includes(cmd.hz)) return edit(comp, { timebaseHz: cmd.hz });
        if (cmd?.op === 'ram' && RAM_SIZES.includes(cmd.bytes)) return edit(comp, { ramBytes: cmd.bytes });
        if (cmd?.op === 'bootargs' && typeof cmd.text === 'string') return edit(comp, { bootargs: cmd.text.slice(0, BOOTARGS_MAX) });
        if (cmd?.op === 'mode' && typeof cmd.mode === 'string') {
          const p = modePatch(machineState(comp), cmd.mode);
          return p ? edit(comp, p) : null;
        }
        return null;
      },
    },
    {
      key: 'status',
      kind: 'info',
      get: (comp) => statusLine(peekMachine(comp.id)).text,
    },
  ],
  dialog: { attribute: 'machine', component: OsMachineWindow },
  draw: drawOsMachine,
  create: newMachine,
  // a copy is a new machine (its component id): no program, not running
  syncRun(comps) {
    syncMachines(comps);
  },
});

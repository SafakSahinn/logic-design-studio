// The OS machine window's profile V row: the mode (bare M-mode, or Linux: S / U modes, Sv32, the built-in SBI) and
// the RAM size, and in the Linux mode the boot payload: a kernel Image (or an ELF payload), an initramfs, the
// bootargs of the device tree; in the bare mode the data file (a file the machine puts into its RAM at 0x8200_0000 at
// every reset, for a program without a disk: Doom's WAD).
import { useRef, useState, type ReactNode } from 'react';
import { FileArchive, FileUp, HardDrive, X } from 'lucide-react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { BOOTARGS_MAX, MODES, RAM_SIZES, isLinux, machineState, sizeText, type MachineCommand } from './model';
import { loadKernel, setDataFile, setInitrd, type LoadOutcome, type MachineRuntime } from './runtime';
import { t } from './text';

/** A kernel Image of a few tens of MB at most (the RAM is 64 MB at most) */
const MAX_FILE_BYTES = 64 * 1024 * 1024;

/** "27.3 MB", "12 KB" */
const fileSize = (n: number): string => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export interface LinuxRowProps {
  comp: CircuitComponentInstance;
  rt: MachineRuntime;
  dark: boolean;
  apply(value: string): void;
  onOutcome(o: LoadOutcome): void;
}

async function readFile(e: React.ChangeEvent<HTMLInputElement>): Promise<{ bytes: Uint8Array; name: string } | null | 'large'> {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return null;
  if (file.size > MAX_FILE_BYTES) return 'large';
  return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name };
}

export function LinuxRow({ comp, rt, dark, apply, onOutcome }: LinuxRowProps): ReactNode {
  const s = machineState(comp);
  const linux = isLinux(s);
  const kernelRef = useRef<HTMLInputElement>(null);
  const initrdRef = useRef<HTMLInputElement>(null);
  const dataRef = useRef<HTMLInputElement>(null);
  const data = rt.dataFile;
  // (kept in the runtime, but too large for the RAM chosen since: the machine does not hold it)
  const dataOut = !!data && rt.machine.dataFile !== data;
  // the bootargs being edited (null: the part's own)
  const [draft, setDraft] = useState<string | null>(null);
  const args = draft ?? s.bootargs;
  const cmd = (c: MachineCommand) => apply(JSON.stringify(c));
  const btn = `inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${
    dark ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600' : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
  }`;
  const field = `text-[11px] rounded-md px-1.5 py-1 border ${dark ? 'bg-slate-800 text-slate-200 border-slate-600' : 'bg-white text-slate-800 border-slate-300'}`;
  const sub = dark ? 'text-slate-400' : 'text-slate-500';
  const pick = (take: (bytes: Uint8Array, name: string) => LoadOutcome) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      const f = await readFile(e);
      if (f === 'large') onOutcome({ ok: false, message: t('linux.tooLarge') });
      else if (f) onOutcome(take(f.bytes, f.name));
    } catch (err) {
      onOutcome({ ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  };
  const commitArgs = () => {
    if (draft !== null && draft !== s.bootargs) cmd({ op: 'bootargs', text: draft });
    setDraft(null);
  };

  return (
    <div data-os-machine="linux-row" className={`flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-b ${dark ? 'border-slate-700' : 'border-slate-200'}`}>
      <label className={`inline-flex items-center gap-1 ${sub}`} title={t('attributes.mode.title')}>
        {t('attributes.mode.label')}
        <select data-os-machine="mode" value={s.mode} onChange={(e) => cmd({ op: 'mode', mode: e.target.value })} className={`${field} cursor-pointer`}>
          {MODES.map((m) => (
            <option key={m} value={m}>
              {t(`attributes.mode.${m}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={`inline-flex items-center gap-1 ${sub}`} title={t('attributes.ramBytes.title')}>
        {t('attributes.ramBytes.label')}
        <select data-os-machine="ram" value={s.ramBytes} onChange={(e) => cmd({ op: 'ram', bytes: Number(e.target.value) })} className={`${field} cursor-pointer`}>
          {RAM_SIZES.map((n) => (
            <option key={n} value={n}>
              {sizeText(n)}
            </option>
          ))}
        </select>
      </label>
      {!linux && (
        <>
          <span className={`mx-1 h-4 border-l ${dark ? 'border-slate-700' : 'border-slate-300'}`} />
          <span className={`inline-flex items-center gap-1 ${sub}`} title={t('dataFile.title')}>
            <HardDrive size={13} /> {t('dataFile.label')}
          </span>
          <span data-os-machine="data-file" className={`font-mono text-[11px] ${dataOut ? 'text-red-500' : ''}`} title={dataOut ? t('dataFile.notInRam') : undefined}>
            {data ? t('dataFile.info', { name: data.name, size: fileSize(data.bytes.length) }) : t('dataFile.none')}
          </span>
          <button type="button" data-os-machine="data-load" className={btn} onClick={() => dataRef.current?.click()} title={t('dataFile.loadTitle')}>
            <FileUp size={13} /> {t('dataFile.load')}
          </button>
          {data && (
            <button type="button" data-os-machine="data-clear" className={btn} onClick={() => onOutcome(setDataFile(rt, null, null))} title={t('dataFile.clearTitle')}>
              <X size={13} /> {t('dataFile.clear')}
            </button>
          )}
          <input ref={dataRef} type="file" data-os-machine="data-input" className="hidden" onChange={pick((b, n) => setDataFile(rt, b, n))} />
        </>
      )}
      {linux && (
        <>
          <span className={`mx-1 h-4 border-l ${dark ? 'border-slate-700' : 'border-slate-300'}`} />
          <button type="button" data-os-machine="kernel" className={btn} onClick={() => kernelRef.current?.click()} title={t('linux.kernelTitle')}>
            <FileUp size={13} /> {t('linux.kernel')}
          </button>
          <input ref={kernelRef} type="file" data-os-machine="kernel-input" className="hidden" onChange={pick((b, n) => loadKernel(rt, b, n))} />
          <button type="button" data-os-machine="initrd" className={btn} onClick={() => initrdRef.current?.click()} title={t('linux.initrdTitle')}>
            <FileArchive size={13} /> {rt.initrdName ?? t('linux.initrd')}
          </button>
          {rt.initrdName && (
            <button type="button" data-os-machine="initrd-clear" className={btn} onClick={() => onOutcome(setInitrd(rt, null, null))} title={t('linux.initrdClear')}>
              <X size={13} />
            </button>
          )}
          <input ref={initrdRef} type="file" data-os-machine="initrd-input" className="hidden" onChange={pick((b, n) => setInitrd(rt, b, n))} />
          <label className={`inline-flex items-center gap-1 flex-1 min-w-[180px] ${sub}`} title={t('linux.bootargsTitle')}>
            {t('linux.bootargs')}
            <input
              data-os-machine="bootargs"
              value={args}
              maxLength={BOOTARGS_MAX}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitArgs}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitArgs();
              }}
              spellCheck={false}
              autoComplete="off"
              className={`flex-1 min-w-0 font-mono outline-none focus:border-blue-500 ${field}`}
            />
          </label>
        </>
      )}
    </div>
  );
}

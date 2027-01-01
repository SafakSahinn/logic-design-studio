// The "C / C++ program…" window of the RV32I template (v2.0 step C-3c-2), opened from the Tools menu. It edits the
// circuit's program (src/rv32iProgram/model.ts): a file list with add, rename, delete, open from disk and save to
// disk, a source editor with a line gutter (Tab inserts 4 spaces, Ctrl+Enter compiles), the -O level, and Compile /
// Cancel with the clang status line. The web build compiles in the browser (src/tools/rv32iClang, step C-7): the
// first compile asks to download the compiler (ToolDownloadDialog) and shows the download's progress.
//
// After a compile (C-3c-3) the window lists the diagnostics: a click opens the file at line:col, error and warning
// lines are marked in the gutter, the raw clang / ld.lld log folds open below, and "Save ELF" downloads the result.
// Diagnostics of a file edited after the compile are kept but marked "changed", and its gutter marks are hidden, as
// their lines may have moved.
//
// "External editor" (C-3c-4, desktop only) writes the files into a working folder the app owns and starts an editor
// on it (src/tools/rv32iSources.ts). Files saved there come into the program, and with "Compile on save" (on by
// default) each save compiles, replacing a compile still running. Edits made here are written to the folder. When a
// save there meets unsaved text here, the save wins and the bar names the file. Closing the window ends the link.
//
// "Load into circuit" (C-4b) puts the last compile's ELF into the template's ROM and RAM and resets the processor;
// "Load after compiling" (on by default) does it after every successful compile, and "Load ELF…" loads a file from
// disk (the web build too). After a load outside fast mode, or with a slow clock, a bar offers fast mode at the
// highest clock rate, as the template crawls otherwise; "Don't ask again" is remembered. When the program ends, the
// bar says how (C-4c): its exit code, or the ECALL / EBREAK it stopped at.
//
// "Samples" (step D) puts a sample program (samples.ts) in place of the files, asking first when they hold work of the
// user's own; a game sample notes that it needs the RV32I Game Console circuit.
// The box shows the sample the files are as it comes, else its placeholder.
//
// The editor colours C, C++ and assembly: a highlighted layer (SourceHighlight.tsx, ../highlight.ts) lies under the
// textarea, whose text is transparent, so editing stays the textarea's own.
//
// The program belongs to the circuit and the caller keeps it; every change goes through rv32iProgramReducer. Typing
// is held in a local draft and handed over after a short pause (and before any other action), so the large canvas
// component does not render on every key.
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, ChevronDown, ChevronRight, CircleStop, Code2, Cpu, Download, ExternalLink, FilePlus2, FileUp, FolderOpen, Gauge, Link2, Pencil, RefreshCw, Save, Trash2, Unlink, Upload, X } from 'lucide-react';
import i18n from '../../i18n';
import { MAX_ELF_FILE_BYTES, SOC_NAMESPACE } from '../../soc';
import { haltMessage, type Rv32iHalt } from '../halt';
import type { Rv32iImageResult, Rv32iLoadProblem } from '../load';
import { FAST_CLOCK_HZ, runsSlowly } from '../speed';
import { RV32I_SAMPLES, loadedSample, programIsUserWork, rv32iSample, sampleProgram, samplePresetKeys, type Rv32iSample } from '../samples';
import { sourceLanguage } from '../highlight';
import { SourceHighlight } from './SourceHighlight';
import { formatHz } from '../../parts/clock/model';
import { saveBinaryFile, saveTextFile } from '../../parts/shared/cExport';
import {
  RV32I_OPTIMIZATIONS,
  RV32I_TARGETS,
  compileRv32i,
  grantWebCompilerConsent,
  rv32iCompileSupported,
  rv32iCompilerStatus,
  webCompilerNeedsConsent,
  type WebCompileProgress,
  type Rv32iCompileResult,
  type Rv32iCompilerStatus,
  type Rv32iDiagnostic,
  type Rv32iOptimization,
  type Rv32iTarget,
} from '../../tools/rv32iCompile';
import {
  onRv32iSourcesChanged,
  openRv32iSources,
  revealRv32iSources,
  rv32iSourcesSupported,
  stopRv32iSources,
  writeRv32iSources,
  type Rv32iSourcesChange,
  type Rv32iSourcesShown,
} from '../../tools/rv32iSources';
import { useToolDownloadConsent } from '../../tools/useToolDownloadConsent';
import { setLastCompiledElf } from '../lastElf';
import {
  RV32I_DEFAULT_OPTIMIZATION,
  RV32I_PROGRAM_LIMITS,
  RV32I_PROGRAM_NAMESPACE,
  checkFileName,
  compileFiles,
  defaultProgram,
  elfFileName,
  isHeaderName,
  nameKey,
  normalizeName,
  problemMessage,
  programProblems,
  rv32iProgramReducer,
  type Rv32iProgram,
  type Rv32iProgramAction,
  type Rv32iProgramProblem,
} from '../index';

const LINE_HEIGHT = 18;
/** The editor's padding (the highlight layer under it has the same), in pixels */
const EDITOR_PADDING = 8;
/** How long typing may pause before the text is handed to the circuit */
const DRAFT_DELAY_MS = 400;

function colors(dark: boolean) {
  return dark
    ? { panel: 'bg-slate-900 border-slate-700 text-slate-100', head: 'border-slate-700 bg-slate-800/60', field: 'bg-slate-950 border-slate-600 text-slate-100', gutter: 'bg-slate-900 text-slate-500 border-slate-700', btn: 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600', sub: 'text-slate-400', ok: 'text-emerald-400', warn: 'text-amber-400', err: 'text-red-400', row: 'hover:bg-slate-800', active: 'bg-blue-900/60 text-white', side: 'border-slate-700 bg-slate-900', markErr: 'bg-red-500/30 text-red-200', markWarn: 'bg-amber-500/25 text-amber-200', link: 'hover:bg-slate-800', caret: 'caret-slate-100 selection:bg-blue-400/35' }
    : { panel: 'bg-white border-slate-200 text-slate-900', head: 'border-slate-200 bg-slate-50', field: 'bg-white border-slate-300 text-slate-900', gutter: 'bg-slate-50 text-slate-400 border-slate-200', btn: 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300', sub: 'text-slate-500', ok: 'text-emerald-700', warn: 'text-amber-700', err: 'text-red-600', row: 'hover:bg-slate-100', active: 'bg-blue-100 text-blue-900', side: 'border-slate-200 bg-slate-50', markErr: 'bg-red-200 text-red-800', markWarn: 'bg-amber-200 text-amber-800', link: 'hover:bg-slate-100', caret: 'caret-slate-900 selection:bg-blue-500/25' };
}

/** The data-* test hook of a control */
const hook = (name: string) => ({ 'data-rv32i-program': name });

/** "clang version 23.1.7 (https://github.com/...)" -> "23.1.7" */
const shortVersion = (v: string | undefined) => (v ? (/version\s+(\S+)/.exec(v)?.[1] ?? v) : '?');

/** The last folder-less part of a name: what a saved copy is called */
const baseName = (name: string) => name.slice(name.lastIndexOf('/') + 1);

type Notice = { tone: 'ok' | 'warn' | 'err'; text: string } | null;

/** "Compile on save" is remembered across sessions; on unless switched off */
const COMPILE_ON_SAVE_KEY = 'lds.rv32iProgram.compileOnSave';
function readCompileOnSave(): boolean {
  try {
    return localStorage.getItem(COMPILE_ON_SAVE_KEY) !== '0';
  } catch {
    return true;
  }
}

/** A remembered on/off choice of the window (localStorage), `fallback` until one is made */
function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v !== '0';
  } catch {
    return fallback;
  }
}
function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* kept for this session */
  }
}
/** "Load after compiling": on unless switched off */
const LOAD_AFTER_COMPILE_KEY = 'lds.rv32iProgram.loadAfterCompile';
/** The fast-mode offer after a load: shown unless "Don't ask again" was clicked */
const FAST_OFFER_KEY = 'lds.rv32iProgram.fastOffer';

/** "lib/util.c:12:5" */
const placeText = (file: string, line: number | null, col: number | null) => `${file}${line != null ? `:${line}` : ''}${line != null && col != null ? `:${col}` : ''}`;


export interface ProgramDialogProps {
  /** The circuit's program; null while it has none (the window then shows the default one) */
  program: Rv32iProgram | null;
  setProgram: Dispatch<SetStateAction<Rv32iProgram | null>>;
  /** Names the saved ELF; null or empty saves "program.elf" */
  circuitName?: string | null;
  dark: boolean;
  onClose(): void;
  /**
   * Puts an ELF into the circuit's RV32I template and resets it (C-4b): the image on success, else why not. Without
   * it the window has no load controls.
   */
  onLoadElf?(elf: Uint8Array): Rv32iImageResult;
  /** The canvas timing mode and clock rate: a load while the template runs slowly offers onFastMode (speed.ts) */
  timing?: 'unit' | 'timed' | 'fast';
  clockHz?: number;
  /** Fast mode with the clock at FAST_CLOCK_HZ */
  onFastMode?(): void;
  /** How the program on the template ended; null while it runs */
  halt?: Rv32iHalt | null;
}

export function ProgramDialog(props: ProgramDialogProps): ReactNode {
  const { t } = useTranslation(RV32I_PROGRAM_NAMESPACE);
  const { dark, setProgram } = props;
  const c = colors(dark);
  /** This edition has a compiler: the desktop app's clang, or the browser's WebAssembly one */
  const canCompile = rv32iCompileSupported();
  const { confirmDownload, downloadDialog } = useToolDownloadConsent(dark);

  // The compiler, asked once when the window opens (and again on request)
  const [status, setStatus] = useState<Rv32iCompilerStatus | null>(null);
  const runProbe = useCallback(
    () =>
      rv32iCompilerStatus()
        .then(setStatus)
        .catch(() => setStatus({ available: false, reason: 'no-clang', optimizations: [] })),
    [],
  );
  useEffect(() => void runProbe(), [runProbe]);
  const probe = () => {
    setStatus(null);
    void runProbe();
  };

  // Until the first change the circuit has no program: the window shows a default one, at the toolchain's level
  const base = useMemo<Rv32iProgram>(() => ({ ...defaultProgram(), optimization: status?.default ?? RV32I_DEFAULT_OPTIMIZATION }), [status]);
  const stored = props.program ?? base;

  const dispatch = useCallback(
    (action: Rv32iProgramAction) => setProgram((p) => rv32iProgramReducer(p ?? base, action)),
    [setProgram, base],
  );

  // Typing goes into the draft of the open file; flush() hands it over
  const [draft, setDraft] = useState<{ name: string; text: string } | null>(null);
  /** The draft as the handlers see it, ahead of the next render */
  const draftRef = useRef<{ name: string; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const d = draftRef.current;
    if (!d) return;
    draftRef.current = null;
    setDraft(null);
    dispatch({ type: 'edit', name: d.name, text: d.text });
  }, [dispatch]);
  useEffect(() => flush, [flush]);

  // The program as the user sees it: the stored one with the draft on top
  const program = useMemo(
    () => (draft ? rv32iProgramReducer(stored, { type: 'edit', name: draft.name, text: draft.text }) : stored),
    [stored, draft],
  );
  const activeFile = program.files.find((f) => f.name === program.active) ?? null;
  const text = activeFile?.text ?? '';

  const edit = (value: string) => {
    if (!activeFile) return;
    const next = { name: activeFile.name, text: value };
    draftRef.current = next;
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, DRAFT_DELAY_MS);
  };

  /** Every action other than typing hands the draft over first */
  const act = (action: Rv32iProgramAction) => {
    flush();
    dispatch(action);
  };

  // Samples: one replaces the files; asked first when they are the user's own work
  const [sampleAsk, setSampleAsk] = useState<Rv32iSample | null>(null);
  const applySample = (s: Rv32iSample) => {
    setSampleAsk(null);
    act({ type: 'replace', program: { ...sampleProgram(s), optimization: program.optimization } });
    const name = t(s.nameKey);
    setNotice({ tone: 'ok', text: t(samplePresetKeys(s).loaded, { name, step: s.preset.replace(/^rv32i_brick_/, '') }) });
  };
  // The box shows the sample the files are as it comes, else its placeholder (the user's own work, the default)
  const programFiles = program.files;
  const shownSample = useMemo(() => loadedSample({ files: programFiles })?.id ?? '', [programFiles]);
  const chooseSample = (id: string) => {
    const s = rv32iSample(id);
    if (!s) return;
    flush();
    if (programIsUserWork(program, base)) setSampleAsk(s);
    else applySample(s);
  };

  // Compile / Cancel
  const [running, setRunning] = useState<AbortController | null>(null);
  const runningRef = useRef<AbortController | null>(null);
  useEffect(() => () => runningRef.current?.abort(), []);
  const [result, setResult] = useState<Rv32iCompileResult | null>(null);
  const [problems, setProblems] = useState<Rv32iProgramProblem[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  /** Each file's text as the last compile saw it, by name: tells which diagnostics are out of date */
  const [compiled, setCompiled] = useState<Record<string, string>>({});
  const [showLog, setShowLog] = useState(false);

  /** Compiles the program as shown, or `given` (a save in the external editor), which replaces a running compile */
  const compile = async (given?: Rv32iProgram) => {
    if (runningRef.current) {
      if (!given) return;
      runningRef.current.abort();
      runningRef.current = null;
    }
    if (!given) flush();
    const now = given ?? program;
    const found = programProblems(now);
    setProblems(found);
    setResult(null);
    if (found.length > 0) {
      setNotice({ tone: 'err', text: t('compile.problems', { count: found.length }) });
      return;
    }
    if (!canCompile || !status?.available) {
      setNotice({ tone: 'err', text: t(canCompile ? 'compile.unavailable' : 'compile.webOnly') });
      return;
    }
    // The web edition downloads the compiler on first use, once the user agrees
    const download = webCompilerNeedsConsent();
    if (download) {
      const agreed = await confirmDownload({ tool: 'rv32i-clang', displayName: download.displayName, downloadMB: download.downloadMB });
      if (!agreed) {
        setNotice({ tone: 'err', text: t('compile.declined') });
        return;
      }
      grantWebCompilerConsent();
    }
    const controller = new AbortController();
    runningRef.current = controller;
    setRunning(controller);
    setNotice({ tone: 'ok', text: t('compile.running') });
    const onProgress = (p: WebCompileProgress) => {
      if (runningRef.current !== controller) return;
      const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
      const text =
        p.phase === 'download'
          ? t('compile.downloading', { done: mb(p.done), total: mb(p.total) })
          : p.file === 'program.elf'
            ? t('compile.linking')
            : t('compile.step', { file: (p.file ?? '').split('/').pop(), n: p.done + 1, total: p.total });
      setNotice({ tone: 'ok', text });
    };
    try {
      const r = await compileRv32i({ files: compileFiles(now), optimization: now.optimization, target: now.target }, controller.signal, onProgress);
      // A newer compile took over: its result is the one to show
      if (runningRef.current !== controller) return;
      if (controller.signal.aborted && r.error?.kind !== 'cancelled') return;
      setResult(r);
      // other parts can load it too (the OS machine's window)
      if (r.ok && r.elf) setLastCompiledElf(r.elf, elfFileName(props.circuitName));
      setCompiled(Object.fromEntries(now.files.map((f) => [f.name, f.text])));
      const done = summary(r);
      // (a profile V program is linked at 0x8000_0000 for the OS machine, which loads it in its own window: the
      // template's ROM and RAM can never take it, so it is not tried after every compile)
      const loaded = r.ok && r.elf && canLoad && loadAfterCompile && now.target !== 'v' ? loadElf(r.elf) : null;
      setNotice(loaded ? { tone: loaded.tone === 'ok' ? (done?.tone ?? 'ok') : loaded.tone, text: `${done?.text ?? ''} · ${loaded.text}` } : done);
    } catch (err) {
      setNotice({ tone: 'err', text: t('compile.failed', { message: err instanceof Error ? err.message : String(err) }) });
    } finally {
      if (runningRef.current === controller) {
        runningRef.current = null;
        setRunning(null);
      }
    }
  };

  const cancel = () => runningRef.current?.abort();

  // Loading into the circuit (C-4b)
  const { onLoadElf, onFastMode } = props;
  const canLoad = onLoadElf !== undefined;
  const [loadAfterCompile, setLoadAfterCompile] = useState(() => readFlag(LOAD_AFTER_COMPILE_KEY, true));
  const toggleLoadAfterCompile = (on: boolean) => {
    setLoadAfterCompile(on);
    writeFlag(LOAD_AFTER_COMPILE_KEY, on);
  };
  const [fastOffer, setFastOffer] = useState(false);
  const { timing = 'fast', clockHz = FAST_CLOCK_HZ } = props;
  const slow = runsSlowly(timing, clockHz);
  const problemText = (p: Rv32iLoadProblem): string =>
    p.code === 'elf' ? i18n.t(`${SOC_NAMESPACE}:elf.error.${p.elf.code}`, p.elf.args) : t(`load.error.${p.code}`, 'params' in p ? p.params : {});
  /** Loads the ELF (`file`: the name of a file from disk); the outcome as a notice */
  const loadElf = (elf: Uint8Array, file?: string): Notice => {
    if (!onLoadElf) return null;
    const r = onLoadElf(elf);
    if (!r.ok) {
      setFastOffer(false);
      return { tone: 'err', text: problemText(r.problem) };
    }
    if (slow && onFastMode && readFlag(FAST_OFFER_KEY, true)) setFastOffer(true);
    const params = { rom: r.image.romBytes, ram: r.image.ramBytes, file: file ?? '' };
    return { tone: 'ok', text: t(file ? 'load.doneFile' : 'load.done', params) };
  };
  const elfRef = useRef<HTMLInputElement>(null);
  const loadFile = async (file: File) => {
    if (file.size > MAX_ELF_FILE_BYTES) return setNotice({ tone: 'err', text: i18n.t(`${SOC_NAMESPACE}:elf.error.tooLarge`) });
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      return setNotice({ tone: 'err', text: t('load.readError', { file: file.name }) });
    }
    setNotice(loadElf(bytes, file.name));
  };
  const switchToFast = () => {
    onFastMode?.();
    setFastOffer(false);
    setNotice({ tone: 'ok', text: t('fast.switched', { clock: formatHz(FAST_CLOCK_HZ) }) });
  };
  // The same settings made elsewhere answer the offer too
  const showFastOffer = fastOffer && slow;
  const halted = props.halt ? haltMessage(props.halt) : null;
  const haltOk = props.halt?.cause === 'exit' && props.halt.code === 0;

  const summary = (r: Rv32iCompileResult): Notice => {
    const errors = r.diagnostics.filter((d) => d.severity === 'error').length;
    const warnings = r.diagnostics.filter((d) => d.severity === 'warning').length;
    if (r.ok)
      return {
        tone: warnings > 0 ? 'warn' : 'ok',
        text: t('compile.ok', { bytes: r.elf?.length ?? 0, ms: Math.round(r.durationMs ?? 0), warnings }),
      };
    if (r.error) return { tone: 'err', text: t(`compile.error.${r.error.kind}`, { message: r.error.message }) };
    return { tone: 'err', text: t('compile.errors', { errors, warnings }) };
  };

  // The external editor (desktop): the working folder's link, null while there is none
  const externalOk = rv32iSourcesSupported();
  const [linked, setLinked] = useState<{ dir: string; editor: string | null } | null>(null);
  const linkedRef = useRef(false);
  /** Each file's text as the working folder holds it, by name */
  const synced = useRef(new Map<string, string>());
  const [extNote, setExtNote] = useState<Notice>(null);
  const [compileOnSave, setCompileOnSave] = useState(readCompileOnSave);
  const toggleCompileOnSave = (on: boolean) => {
    setCompileOnSave(on);
    try {
      localStorage.setItem(COMPILE_ON_SAVE_KEY, on ? '1' : '0');
    } catch {
      /* kept for this session */
    }
  };
  const shownNotice = (r: Rv32iSourcesShown): Notice =>
    r.ok
      ? { tone: 'ok', text: r.opened === 'editor' ? t('external.openedEditor', { editor: r.editor ?? '' }) : t('external.openedFolder') }
      : { tone: 'err', text: t('external.failed', { message: r.error ?? '' }) };

  const openExternal = async () => {
    flush();
    const now = program;
    const r = await openRv32iSources(
      now.files.map((f) => ({ name: f.name, text: f.text })),
      now.active,
    );
    if (r.dir) {
      synced.current = new Map(now.files.map((f) => [f.name, f.text]));
      linkedRef.current = true;
      setLinked({ dir: r.dir, editor: r.opened === 'editor' ? (r.editor ?? null) : null });
    }
    setExtNote(null);
    setNotice(shownNotice(r));
  };
  const revealExternal = async () => setNotice(shownNotice(await revealRv32iSources()));
  const stopExternal = () => {
    linkedRef.current = false;
    synced.current = new Map();
    setLinked(null);
    setExtNote(null);
    void stopRv32iSources();
  };
  // Closing the window ends the link
  useEffect(
    () => () => {
      if (linkedRef.current) void stopRv32iSources();
    },
    [],
  );

  // Edits made here go to the folder (after the draft is handed over), renamed and removed files included
  useEffect(() => {
    if (!linked) return;
    const files = stored.files.filter((f) => synced.current.get(f.name) !== f.text);
    const names = new Set(stored.files.map((f) => f.name));
    const removed = [...synced.current.keys()].filter((n) => !names.has(n));
    if (files.length === 0 && removed.length === 0) return;
    for (const f of files) synced.current.set(f.name, f.text);
    for (const n of removed) synced.current.delete(n);
    void writeRv32iSources(
      files.map((f) => ({ name: f.name, text: f.text })),
      removed,
    ).then((r) => {
      if (!r.ok) setExtNote({ tone: 'err', text: t('external.writeFailed', { message: r.error ?? '' }) });
    });
  }, [stored, linked, t]);

  // Files saved in the folder come in; the external save wins over unsaved text here
  const onExternal = (change: Rv32iSourcesChange) => {
    if (!linkedRef.current) return;
    if (change.stopped) {
      linkedRef.current = false;
      synced.current = new Map();
      setLinked(null);
      setNotice({ tone: 'err', text: t('external.stopped', { message: change.message ?? '' }) });
      return;
    }
    const skipped = (change.skipped ?? []).map((s) => t(`external.skip.${s.reason}`, { file: s.name }));
    const files = change.files ?? [];
    let next = program;
    let taken = 0;
    const conflicts: string[] = [];
    if (files.length > 0) {
      flush();
      for (const f of files) {
        const here = program.files.find((x) => nameKey(x.name) === nameKey(f.name));
        const was = here ? synced.current.get(here.name) : undefined;
        if (here && was !== undefined && here.text !== was && here.text !== f.text) conflicts.push(here.name);
      }
      next = rv32iProgramReducer(program, { type: 'sync', files });
      for (const f of files) {
        const got = next.files.find((x) => nameKey(x.name) === nameKey(f.name));
        if (got && got.text === f.text) {
          synced.current.set(got.name, got.text);
          taken++;
        } else skipped.push(t('external.skip.refused', { file: f.name }));
      }
      if (next !== program) setProgram(next);
    }
    if (conflicts.length) setExtNote({ tone: 'warn', text: t('external.conflict', { files: conflicts.join(', ') }) });
    else if (skipped.length) setExtNote({ tone: 'err', text: skipped.join(' · ') });
    else if (taken > 0) setExtNote({ tone: 'ok', text: t('external.synced', { count: taken, files: files.map((f) => f.name).join(', ') }) });
    if (compileOnSave && next !== program) void compile(next);
  };
  const onExternalRef = useRef(onExternal);
  useEffect(() => {
    onExternalRef.current = onExternal;
  });
  useEffect(() => onRv32iSourcesChanged((c) => onExternalRef.current(c)), []);

  // Adding and renaming: one name field at a time
  const [naming, setNaming] = useState<{ mode: 'add' } | { mode: 'rename'; from: string } | null>(null);
  const [nameText, setNameText] = useState('');
  const nameProblem = naming ? checkFileName(program, nameText, naming.mode === 'rename' ? naming.from : undefined) : null;
  const startNaming = (n: { mode: 'add' } | { mode: 'rename'; from: string }) => {
    flush();
    setNaming(n);
    setNameText(n.mode === 'rename' ? n.from : '');
    setArmed(null);
  };
  const commitName = () => {
    if (!naming || nameProblem) return;
    if (naming.mode === 'add') {
      if (program.files.length >= RV32I_PROGRAM_LIMITS.files) {
        setNotice({ tone: 'err', text: t('problem.limit.files', { count: program.files.length + 1, max: RV32I_PROGRAM_LIMITS.files }) });
        return;
      }
      act({ type: 'add', name: nameText });
    } else if (normalizeName(nameText) !== naming.from) act({ type: 'rename', from: naming.from, to: nameText });
    setNaming(null);
  };

  // Deleting takes a second click on the same button
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(null), 3000);
    return () => clearTimeout(id);
  }, [armed]);

  // Open from disk: a known name replaces that file's text, a new one is added
  const fileRef = useRef<HTMLInputElement>(null);
  const openFiles = async (list: FileList) => {
    flush();
    const failed: string[] = [];
    // The program as shown, draft included (flush() above has not reached the stored one yet)
    let current = program;
    let last: string | null = null;
    for (const file of Array.from(list)) {
      const name = normalizeName(file.name);
      if (file.size > RV32I_PROGRAM_LIMITS.fileBytes) {
        failed.push(t('problem.limit.fileBytes', { file: name, max: RV32I_PROGRAM_LIMITS.fileBytes }));
        continue;
      }
      let body: string;
      try {
        body = (await file.text()).replace(/\r\n?/g, '\n');
      } catch {
        failed.push(t('open.readError', { file: name }));
        continue;
      }
      const known = current.files.find((f) => nameKey(f.name) === nameKey(name));
      const action: Rv32iProgramAction = known ? { type: 'sync', files: [{ name: known.name, text: body }] } : { type: 'add', name, text: body };
      const next = rv32iProgramReducer(current, action);
      if (next === current && !known) {
        const p = checkFileName(current, name);
        const m = p ? problemMessage(p) : { key: 'problem.limit.files', params: { count: current.files.length + 1, max: RV32I_PROGRAM_LIMITS.files } };
        failed.push(t(m.key, m.params));
        continue;
      }
      current = next;
      last = known?.name ?? name;
    }
    if (last) {
      const chosen = last;
      const final = rv32iProgramReducer(current, { type: 'select', name: chosen });
      setProgram(final);
    }
    setNotice(failed.length ? { tone: 'err', text: failed.join(' · ') } : last ? { tone: 'ok', text: t('open.done', { count: list.length }) } : null);
  };

  // The editor
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => text.split('\n').length, [text]);
  useEffect(() => {
    if (gutter.current && area.current) gutter.current.scrollTop = area.current.scrollTop;
  }, [program.active]);

  // Diagnostics: a compiler place names one of the program's files (exactly, or as the file system matched it)
  const findFile = (name: string | null): string | null => {
    if (!name) return null;
    return program.files.find((f) => f.name === name)?.name ?? program.files.find((f) => nameKey(f.name) === nameKey(name))?.name ?? null;
  };
  /** The file changed (or went away) since the compile that reported on it */
  const isStale = (name: string | null): boolean => {
    if (!name || !result) return false;
    const now = findFile(name);
    const then = compiled[name] ?? (now ? compiled[now] : undefined);
    return now === null || then === undefined || program.files.find((f) => f.name === now)?.text !== then;
  };

  // Going to a place: select the file, then (once its editor is up) put the caret on line:col, both 1-based; with no
  // line (an ld.lld message names only the file) the file just opens
  const jumpRef = useRef<{ name: string; line: number | null; col: number | null } | null>(null);
  const [jumpSeq, setJumpSeq] = useState(0);
  const goTo = (file: string, line: number | null, col: number | null) => {
    const name = findFile(file);
    if (!name) return;
    jumpRef.current = { name, line, col };
    if (program.active !== name) act({ type: 'select', name });
    setJumpSeq((n) => n + 1);
  };
  useEffect(() => {
    const j = jumpRef.current;
    const el = area.current;
    if (!j || !el || program.active !== j.name) return;
    jumpRef.current = null;
    el.focus();
    if (j.line == null) return;
    const all = el.value.split('\n');
    const row = Math.min(Math.max(j.line, 1), all.length) - 1;
    let pos = 0;
    for (let i = 0; i < row; i++) pos += all[i].length + 1;
    const len = all[row].length;
    if (j.col == null) el.setSelectionRange(pos, pos + len);
    else {
      // clang counts columns in UTF-8 bytes: walk the line to the character at that byte
      const line = all[row];
      let at = 0;
      for (let bytes = 0; at < line.length && bytes < j.col - 1; ) {
        const cp = line.codePointAt(at) ?? 0;
        bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
        at += cp > 0xffff ? 2 : 1;
      }
      el.setSelectionRange(pos + at, pos + Math.min(at + 1, len));
    }
    el.scrollTop = Math.max(0, row * LINE_HEIGHT - el.clientHeight / 2);
    if (gutter.current) gutter.current.scrollTop = el.scrollTop;
  }, [jumpSeq, program.active]);

  /** Gutter marks of the open file: the worst severity on each line, with its messages */
  const marks = useMemo(() => {
    const out = new Map<number, { severity: 'error' | 'warning'; messages: string[] }>();
    if (!result || !activeFile) return out;
    const then = compiled[activeFile.name];
    if (then === undefined || then !== activeFile.text) return out;
    for (const d of result.diagnostics) {
      if (d.system || d.line == null || (d.severity !== 'error' && d.severity !== 'warning')) continue;
      if (!d.file || (d.file !== activeFile.name && nameKey(d.file) !== nameKey(activeFile.name))) continue;
      const m = out.get(d.line) ?? { severity: d.severity, messages: [] };
      if (d.severity === 'error') m.severity = 'error';
      m.messages.push(`${d.severity}: ${d.message}`);
      out.set(d.line, m);
    }
    return out;
  }, [result, activeFile, compiled]);

  const close = () => {
    flush();
    props.onClose();
  };

  const busy = running !== null;
  const optimizationLabel = (o: Rv32iOptimization) => (status?.default === o ? t('compile.defaultLevel', { level: o }) : o);
  // The build targets the compiler offers (build.json), the default first; a program without one uses the default
  const targets: readonly Rv32iTarget[] = status?.targets?.length ? status.targets : RV32I_TARGETS;
  const defaultTarget: Rv32iTarget = status?.defaultTarget ?? RV32I_TARGETS[0];
  const shownTarget = program.target ?? defaultTarget;

  const statusLine = (): ReactNode => {
    if (!canCompile) return <span {...hook('status')} className={c.sub}>{t('status.web')}</span>;
    if (!status) return <span {...hook('status')} className={c.sub}>{t('status.probing')}</span>;
    if (status.available)
      return (
        <span {...hook('status')} className={c.sub} title={status.clang}>
          {t('status.ready', { version: shortVersion(status.version), source: t(`source.${status.source ?? 'path'}`, { defaultValue: status.source ?? '' }) })}
        </span>
      );
    return (
      <span {...hook('status')} className={c.warn} title={status.clang}>
        {t(`status.${status.reason ?? 'no-clang'}`)}
      </span>
    );
  };

  const btn = `inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default ${c.btn}`;
  const iconBtn = `p-1 rounded-md cursor-pointer ${c.row}`;

  const footer = (
    <>
      {busy ? (
        <button type="button" {...hook('cancel')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer bg-red-600 hover:bg-red-500 text-white" onClick={cancel} title={t('compile.cancelTitle')}>
          <Ban size={13} /> {t('compile.cancel')}
        </button>
      ) : (
        <button
          type="button"
          {...hook('compile')}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40 disabled:cursor-default"
          onClick={() => void compile()}
          disabled={!canCompile}
          title={t(canCompile ? 'compile.runTitle' : 'compile.webOnly')}
        >
          <Code2 size={13} /> {t('compile.run')}
        </button>
      )}
      <label className={`inline-flex items-center gap-1 text-xs ${c.sub}`} title={t('compile.levelTitle')}>
        {t('compile.level')}
        <select
          {...hook('optimization')}
          className={`rounded-md border px-1 py-0.5 text-xs ${c.field}`}
          value={program.optimization}
          disabled={busy}
          onChange={(e) => act({ type: 'optimization', value: e.target.value as Rv32iOptimization })}
        >
          {RV32I_OPTIMIZATIONS.map((o) => (
            <option key={o} value={o}>
              {optimizationLabel(o)}
            </option>
          ))}
        </select>
      </label>
      <label className={`inline-flex items-center gap-1 text-xs ${c.sub}`} title={t('compile.targetTitle')}>
        {t('compile.target')}
        <select
          {...hook('target')}
          className={`rounded-md border px-1 py-0.5 text-xs ${c.field}`}
          value={shownTarget}
          disabled={busy}
          onChange={(e) => {
            const value = e.target.value as Rv32iTarget;
            act({ type: 'target', value: value === defaultTarget ? undefined : value });
          }}
        >
          {(targets.includes(shownTarget) ? targets : [...targets, shownTarget]).map((tg) => (
            <option key={tg} value={tg} title={t(`compile.targetHint.${tg}`)}>
              {t(`compile.targetName.${tg}`)}
            </option>
          ))}
        </select>
      </label>
      {result?.ok && result.elf && (
        <button
          type="button"
          {...hook('save-elf')}
          className={btn}
          onClick={() => result.elf && saveBinaryFile(result.elf, elfFileName(props.circuitName))}
          title={t('result.saveElfTitle')}
        >
          <Download size={13} /> {t('result.saveElf')}
        </button>
      )}
      {canLoad && result?.ok && result.elf && (
        <button type="button" {...hook('load')} className={btn} onClick={() => result.elf && setNotice(loadElf(result.elf))} disabled={busy} title={t('load.runTitle')}>
          <Cpu size={13} /> {t('load.run')}
        </button>
      )}
      {canLoad && canCompile && (
        <label className={`inline-flex items-center gap-1 text-xs cursor-pointer ${c.sub}`} title={t('load.afterCompileTitle')}>
          <input type="checkbox" {...hook('load-after-compile')} checked={loadAfterCompile} onChange={(e) => toggleLoadAfterCompile(e.target.checked)} />
          {t('load.afterCompile')}
        </label>
      )}
      {canLoad && (
        <>
          <button type="button" {...hook('load-file')} className={btn} onClick={() => elfRef.current?.click()} disabled={busy} title={t('load.fileTitle')}>
            <Upload size={13} /> {t('load.file')}
          </button>
          <input
            ref={elfRef}
            {...hook('load-file-input')}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void loadFile(f).finally(() => (e.target.value = ''));
            }}
          />
        </>
      )}
      {notice && (
        <span {...hook('notice')} className={`text-[11px] ${notice.tone === 'ok' ? c.ok : notice.tone === 'warn' ? c.warn : c.err}`}>
          {notice.text}
        </span>
      )}
      {halted && (
        <span {...hook('halt')} title={t('halt.tip')} className={`inline-flex items-center gap-1 text-[11px] font-semibold ${haltOk ? c.ok : c.warn}`}>
          <CircleStop size={13} /> {t(halted.key, halted.params)}
        </span>
      )}
      <span className="flex-1" />
      <span className="text-[11px] inline-flex items-center gap-1">
        {statusLine()}
        {canCompile && (
          <button type="button" {...hook('probe')} className={iconBtn} onClick={probe} title={t('status.probeTitle')} aria-label={t('status.probeTitle')}>
            <RefreshCw size={11} />
          </button>
        )}
      </span>
    </>
  );

  /** One place of a diagnostic: a link when it is one of the program's files */
  const place = (file: string | null, line: number | null, col: number | null, key?: number): ReactNode => {
    if (!file) return null;
    const label = placeText(file, line, col);
    if (!findFile(file)) return <span key={key}>{label}</span>;
    return (
      <button
        key={key}
        type="button"
        className="underline decoration-dotted hover:decoration-solid cursor-pointer"
        onClick={(e) => {
          e.stopPropagation();
          goTo(file, line, col);
        }}
        title={t('result.goTo')}
      >
        {label}
      </button>
    );
  };

  const diagnosticRow = (d: Rv32iDiagnostic, i: number): ReactNode => {
    const tone = d.severity === 'error' ? c.err : d.severity === 'warning' ? c.warn : c.sub;
    const target = !d.system ? findFile(d.file) : null;
    const stale = !d.system && d.file != null && isStale(d.file);
    const title = d.system ? t('result.system') : d.file && !findFile(d.file) ? t('result.missing') : stale ? t('result.staleTitle') : target ? t('result.goTo') : undefined;
    return (
      <div
        key={i}
        data-diag={i}
        data-severity={d.severity}
        data-clickable={target ? 'true' : 'false'}
        data-stale={stale ? 'true' : 'false'}
        className={`px-1 rounded ${tone} ${target ? `cursor-pointer ${c.link}` : ''} ${stale ? 'opacity-60' : ''}`}
        onClick={target ? () => goTo(target, d.line, d.col) : undefined}
        title={title}
      >
        <div className="whitespace-pre-wrap break-words">
          {d.file ? <span className={d.system ? c.sub : ''}>{placeText(d.file, d.line, d.col)}: </span> : null}
          {d.severity}: {d.message}
          {stale && <span className={`ml-1 px-1 rounded border text-[10px] ${c.sub}`}>{t('result.stale')}</span>}
        </div>
        {d.includedFrom && d.includedFrom.length > 0 && (
          <div className={`pl-3 ${c.sub}`}>
            {t('result.includedFrom')}
            {d.includedFrom.map((p, k) => (
              <span key={k}>
                {k > 0 && ' › '}
                {place(p.file, p.line, null)}
              </span>
            ))}
          </div>
        )}
        {d.related && d.related.length > 0 && (
          <div className={`pl-3 ${c.sub}`}>
            {t('result.related')}
            {d.related.map((p, k) => (
              <span key={k}>
                {k > 0 && ', '}
                {place(p.file, p.line, null)}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  const resultPanel = (r: Rv32iCompileResult): ReactNode => {
    const count = (s: Rv32iDiagnostic['severity']) => r.diagnostics.filter((d) => d.severity === s).length;
    const anyStale = r.diagnostics.some((d) => !d.system && d.file != null && isStale(d.file));
    return (
      <div {...hook('result')} className={`border-t flex flex-col min-h-0 max-h-[45%] text-[11px] ${c.head}`}>
        <div className="px-3 py-1 flex items-center gap-2">
          <button type="button" {...hook('log-toggle')} className={`inline-flex items-center gap-0.5 font-semibold cursor-pointer ${c.sub}`} onClick={() => setShowLog((v) => !v)} title={t('result.logTitle')} aria-expanded={showLog}>
            {showLog ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {t('result.log')}
          </button>
          <span className={c.sub}>{r.diagnostics.length ? t('result.counts', { errors: count('error'), warnings: count('warning'), notes: count('note') }) : t('result.noDiagnostics')}</span>
          {anyStale && (
            <span {...hook('stale-hint')} className={c.warn}>
              {t('result.staleHint')}
            </span>
          )}
        </div>
        {r.diagnostics.length > 0 && (
          <div {...hook('diagnostics')} className="max-h-40 overflow-y-auto px-2 pb-1.5 flex flex-col gap-0.5 font-mono">
            {r.diagnostics.map(diagnosticRow)}
          </div>
        )}
        {showLog && (
          <pre {...hook('log')} className={`max-h-48 overflow-auto mx-2 mb-2 p-2 rounded-md border font-mono text-[11px] whitespace-pre ${c.field}`}>
            {r.log.trim() !== '' ? r.log : t('result.logEmpty')}
          </pre>
        )}
      </div>
    );
  };

  return (
    <>
    <div
      className="fixed inset-0 z-[90] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={t('dialog.title')} {...hook('dialog')} className={`rounded-2xl w-full max-w-5xl h-[85vh] border shadow-2xl overflow-hidden flex flex-col ${c.panel}`}>
        <div className={`px-4 py-2.5 border-b flex items-center gap-2 ${c.head}`}>
          <h2 className="font-semibold text-sm truncate flex-1">{t('dialog.title')}</h2>
          <button type="button" {...hook('close')} className={`p-1.5 rounded-lg border cursor-pointer ${c.btn}`} onClick={close} aria-label={t('dialog.close')} title={t('dialog.close')}>
            <X size={16} />
          </button>
        </div>

        {!canCompile && <div {...hook('web-note')} className={`px-4 py-1.5 border-b text-[11px] ${c.head} ${c.warn}`}>{t('compile.webOnly')}</div>}

        <div className="flex-1 min-h-0 flex">
          {/* The file list */}
          <div className={`w-56 shrink-0 border-r flex flex-col ${c.side}`}>
            <div className="p-2 flex flex-wrap gap-1">
              <button type="button" {...hook('add')} className={btn} onClick={() => startNaming({ mode: 'add' })} disabled={busy} title={t('files.addTitle')}>
                <FilePlus2 size={13} /> {t('files.add')}
              </button>
              <button type="button" {...hook('open')} className={btn} onClick={() => fileRef.current?.click()} disabled={busy} title={t('files.openTitle')}>
                <FileUp size={13} /> {t('files.open')}
              </button>
              <select
                {...hook('samples')}
                className={`w-full min-w-0 rounded-lg border px-1 py-1 text-xs font-semibold cursor-pointer disabled:opacity-40 ${c.btn}`}
                value={shownSample}
                disabled={busy}
                title={t('samples.title')}
                aria-label={t('samples.title')}
                onChange={(e) => chooseSample(e.target.value)}
              >
                <option value="">{t('samples.pick')}</option>
                {RV32I_SAMPLES.map((s) => (
                  <option key={s.id} value={s.id} title={t(s.descriptionKey)}>
                    {t(s.nameKey)}
                    {samplePresetKeys(s).mark && ` (${t(samplePresetKeys(s).mark)})`}
                  </option>
                ))}
              </select>
              {externalOk && !linked && (
                <button type="button" {...hook('external')} className={btn} onClick={() => void openExternal()} title={t('external.openTitle')}>
                  <ExternalLink size={13} /> {t('external.open')}
                </button>
              )}
              <input
                ref={fileRef}
                {...hook('open-input')}
                type="file"
                multiple
                accept=".c,.cc,.cpp,.cxx,.s,.S,.h,.hh,.hpp,.hxx,.inc,text/plain"
                className="hidden"
                onChange={(e) => {
                  const list = e.target.files;
                  if (list && list.length > 0) void openFiles(list).finally(() => (e.target.value = ''));
                }}
              />
            </div>
            {sampleAsk && (
              <div {...hook('sample-confirm')} className={`mx-2 mb-2 p-2 rounded-lg border text-[11px] ${c.field}`}>
                <div className={c.warn}>{t('samples.confirm', { name: t(sampleAsk.nameKey) })}</div>
                <div className="mt-1 flex gap-1">
                  <button type="button" {...hook('sample-replace')} className={btn} onClick={() => applySample(sampleAsk)}>
                    {t('samples.replace')}
                  </button>
                  <button type="button" {...hook('sample-cancel')} className={btn} onClick={() => setSampleAsk(null)}>
                    {t('files.cancel')}
                  </button>
                </div>
              </div>
            )}
            {naming && (
              <div className="px-2 pb-2">
                <input
                  {...hook('name')}
                  autoFocus
                  className={`w-full rounded-md border px-1.5 py-1 font-mono text-xs outline-none ${c.field}`}
                  placeholder={t('files.namePlaceholder')}
                  value={nameText}
                  spellCheck={false}
                  onChange={(e) => setNameText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitName();
                    } else if (e.key === 'Escape') {
                      e.stopPropagation();
                      setNaming(null);
                    }
                  }}
                />
                {nameProblem && nameText !== '' && (
                  <div {...hook('name-problem')} className={`mt-1 text-[11px] ${c.err}`}>
                    {(() => {
                      const m = problemMessage(nameProblem);
                      return t(m.key, m.params);
                    })()}
                  </div>
                )}
                <div className="mt-1 flex gap-1">
                  <button type="button" {...hook('name-ok')} className={btn} disabled={!!nameProblem} onClick={commitName}>
                    {t(naming.mode === 'add' ? 'files.create' : 'files.rename')}
                  </button>
                  <button type="button" className={btn} onClick={() => setNaming(null)}>
                    {t('files.cancel')}
                  </button>
                </div>
              </div>
            )}
            <div {...hook('files')} className="flex-1 min-h-0 overflow-y-auto pb-2">
              {program.files.length === 0 && <div className={`px-3 py-2 text-[11px] ${c.sub}`}>{t('files.none')}</div>}
              {program.files.map((f) => {
                const isActive = f.name === program.active;
                return (
                  <div
                    key={f.name}
                    data-file={f.name}
                    className={`group flex items-center gap-1 px-2 py-0.5 mx-1 rounded-md cursor-pointer font-mono text-xs ${isActive ? c.active : c.row}`}
                    onClick={() => act({ type: 'select', name: f.name })}
                    onDoubleClick={() => !busy && startNaming({ mode: 'rename', from: f.name })}
                    title={f.name}
                  >
                    <span className={`flex-1 truncate ${isHeaderName(f.name) ? c.sub : ''}`}>{f.name}</span>
                    <button
                      type="button"
                      {...hook('rename')}
                      className={`${iconBtn} opacity-0 group-hover:opacity-100`}
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        startNaming({ mode: 'rename', from: f.name });
                      }}
                      title={t('files.renameTitle')}
                      aria-label={t('files.renameTitle')}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      {...hook('save')}
                      className={`${iconBtn} opacity-0 group-hover:opacity-100`}
                      onClick={(e) => {
                        e.stopPropagation();
                        flush();
                        saveTextFile(f.name === draftRef.current?.name ? draftRef.current.text : f.text, baseName(f.name));
                      }}
                      title={t('files.saveTitle')}
                      aria-label={t('files.saveTitle')}
                    >
                      <Save size={11} />
                    </button>
                    <button
                      type="button"
                      {...hook('remove')}
                      className={`${iconBtn} ${armed === f.name ? `opacity-100 ${c.err}` : 'opacity-0 group-hover:opacity-100'}`}
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (armed !== f.name) return setArmed(f.name);
                        setArmed(null);
                        if (naming?.mode === 'rename' && naming.from === f.name) setNaming(null);
                        act({ type: 'remove', name: f.name });
                      }}
                      title={t(armed === f.name ? 'files.removeConfirm' : 'files.removeTitle')}
                      aria-label={t('files.removeTitle')}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className={`px-3 py-1.5 border-t text-[10px] ${c.sub} ${c.side}`}>{t('files.hint')}</div>
          </div>

          {/* The editor of the open file */}
          <div className="flex-1 min-w-0 flex flex-col">
            {linked && (
              <div {...hook('external-bar')} className={`px-3 py-1 border-b flex flex-wrap items-center gap-2 text-[11px] ${c.head}`}>
                <span className={`inline-flex items-center gap-1 font-semibold ${c.ok}`} title={t('external.linkedTitle', { dir: linked.dir })}>
                  <Link2 size={12} /> {linked.editor ? t('external.linkedEditor', { editor: linked.editor }) : t('external.linkedFolder')}
                </span>
                <label className="inline-flex items-center gap-1 cursor-pointer" title={t('external.compileOnSaveTitle')}>
                  <input type="checkbox" {...hook('compile-on-save')} checked={compileOnSave} onChange={(e) => toggleCompileOnSave(e.target.checked)} />
                  {t('external.compileOnSave')}
                </label>
                {extNote && (
                  <span {...hook('external-note')} className={extNote.tone === 'ok' ? c.sub : extNote.tone === 'warn' ? c.warn : c.err}>
                    {extNote.text}
                  </span>
                )}
                <span className="flex-1" />
                <button type="button" {...hook('external-reveal')} className={btn} onClick={() => void revealExternal()} title={t('external.revealTitle')}>
                  <FolderOpen size={12} /> {t('external.reveal')}
                </button>
                <button type="button" {...hook('external-stop')} className={btn} onClick={stopExternal} title={t('external.stopTitle')}>
                  <Unlink size={12} /> {t('external.stop')}
                </button>
              </div>
            )}
            {activeFile ? (
              <div className="flex-1 min-h-0 flex font-mono text-xs">
                <div ref={gutter} className={`overflow-hidden select-none text-right border-r py-2 ${c.gutter}`} style={{ lineHeight: `${LINE_HEIGHT}px`, minWidth: '3.5em' }}>
                  {Array.from({ length: lines }, (_, i) => {
                    const m = marks.get(i + 1);
                    if (!m) return <div key={i} className="px-2">{i + 1}</div>;
                    return (
                      <div key={i} data-mark={m.severity} data-line={i + 1} className={`px-2 font-semibold ${m.severity === 'error' ? c.markErr : c.markWarn}`} title={m.messages.join('\n')}>
                        {i + 1}
                      </div>
                    );
                  })}
                </div>
                <div key={activeFile.name} className={`relative flex-1 min-w-0 flex ${c.field}`}>
                <SourceHighlight text={text} language={sourceLanguage(activeFile.name)} dark={dark} area={area} lineHeight={LINE_HEIGHT} padding={EDITOR_PADDING} className={c.field} />
                <textarea
                  ref={area}
                  {...hook('source')}
                  autoFocus
                  className={`relative flex-1 resize-none outline-none whitespace-pre bg-transparent text-transparent ${c.caret}`}
                  style={{ lineHeight: `${LINE_HEIGHT}px`, padding: EDITOR_PADDING, tabSize: 8 }}
                  spellCheck={false}
                  value={text}
                  onChange={(e) => edit(e.target.value)}
                  onBlur={flush}
                  onScroll={(e) => {
                    if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
                      e.preventDefault();
                      const el = e.currentTarget;
                      const { selectionStart: a, selectionEnd: b } = el;
                      edit(text.slice(0, a) + '    ' + text.slice(b));
                      requestAnimationFrame(() => el.setSelectionRange(a + 4, a + 4));
                    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      void compile();
                    }
                  }}
                />
                </div>
              </div>
            ) : (
              <div className={`flex-1 p-4 text-xs ${c.sub}`}>{t('files.noneOpen')}</div>
            )}
            {problems.length > 0 && (
              <div {...hook('problems')} className={`max-h-32 overflow-y-auto border-t px-3 py-1.5 flex flex-col gap-0.5 text-[11px] ${c.head} ${c.err}`}>
                {problems.map((p, i) => {
                  const m = problemMessage(p);
                  return <div key={i}>{t(m.key, m.params)}</div>;
                })}
              </div>
            )}
            {result && (result.diagnostics.length > 0 || result.log.trim() !== '') && resultPanel(result)}
          </div>
        </div>

        {showFastOffer && (
          <div {...hook('fast-offer')} className={`px-4 py-1.5 border-t flex flex-wrap items-center gap-2 text-[11px] ${c.head}`}>
            <span className={`inline-flex items-center gap-1 ${c.warn}`}>
              <Gauge size={13} /> {t('fast.text', { timing: t(`fast.timing.${timing}`), clock: formatHz(clockHz) })}
            </span>
            <span className="flex-1" />
            <button type="button" {...hook('fast-switch')} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold cursor-pointer bg-blue-600 hover:bg-blue-500 text-white" onClick={switchToFast}>
              {t('fast.switch', { clock: formatHz(FAST_CLOCK_HZ) })}
            </button>
            <button type="button" {...hook('fast-keep')} className={btn} onClick={() => setFastOffer(false)}>
              {t('fast.keep')}
            </button>
            <button
              type="button"
              {...hook('fast-never')}
              className={`underline decoration-dotted cursor-pointer ${c.sub}`}
              onClick={() => {
                writeFlag(FAST_OFFER_KEY, false);
                setFastOffer(false);
              }}
              title={t('fast.neverTitle')}
            >
              {t('fast.never')}
            </button>
          </div>
        )}
        <div className={`px-4 py-2 border-t flex flex-wrap items-center gap-2 ${c.head}`}>{footer}</div>
      </div>
    </div>
    {/* Outside the window's element: its Escape would otherwise close the window too */}
    {downloadDialog}
    </>
  );
}

// The OS machine's attribute row: "Open window" (the part's own window, window.tsx) and the run controls.
import { useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AppWindow, Pause, Play, RotateCcw } from 'lucide-react';
import type { PartEditorProps } from '../registry';
import { machineRuntime, machinesVersion, subscribeMachines } from './runtime';
import { NS, t } from './text';

export function OsMachineEditorRow({ comp, dark, openDialog }: PartEditorProps): ReactNode {
  useTranslation(NS);
  useSyncExternalStore(subscribeMachines, machinesVersion, machinesVersion);
  const rt = machineRuntime(comp);
  const running = rt.runner.status === 'running' || rt.runner.status === 'waiting';
  const small = `inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default ${
    dark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
  }`;
  return (
    <div className="flex flex-wrap gap-1">
      {openDialog && (
        <button type="button" data-os-machine="open" className={small} onClick={openDialog} title={t('editor.openTitle')}>
          <AppWindow size={10} /> {t('editor.open')}
        </button>
      )}
      <button type="button" data-os-machine="row-toggle" className={small} disabled={!rt.image && !running} onClick={() => (running ? rt.runner.pause() : rt.runner.start())} title={t(running ? 'run.pauseTitle' : 'run.startTitle')}>
        {running ? <Pause size={10} /> : <Play size={10} />} {t(running ? 'run.pause' : 'run.start')}
      </button>
      <button type="button" data-os-machine="row-reset" className={small} onClick={() => rt.runner.reset()} title={t('run.resetTitle')}>
        <RotateCcw size={10} /> {t('run.reset')}
      </button>
    </div>
  );
}

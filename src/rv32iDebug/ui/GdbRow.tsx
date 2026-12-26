// The RV32I debugger window's "GDB server" row (v4 F1, desktop only; the web edition has no sockets and shows
// nothing): an on / off switch, the port and the server's state. The server itself is ../gdb.ts.
import { useEffect, useReducer, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Bug } from 'lucide-react';
import { GDB_DEFAULT_PORT, getLdsGdb } from '../../gdb/net';
import { RV32I_DEBUG_NAMESPACE } from '../index';
import { canvasGdbSession, startCanvasGdbServer, stopCanvasGdbServer, subscribeCanvasGdb, type CanvasGdbView } from '../gdb';

const validPort = (n: number) => Number.isInteger(n) && n >= 1 && n <= 65535;
const hook = (name: string) => ({ 'data-rv32i-debug': name });

export function CanvasGdbRow({ dark }: { dark: boolean }): ReactNode {
  const { t } = useTranslation(RV32I_DEBUG_NAMESPACE);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeCanvasGdb(bump), []);
  const session = canvasGdbSession();
  const [port, setPort] = useState(() => String(session?.port ?? GDB_DEFAULT_PORT));
  if (!getLdsGdb()) return null;
  const on = session !== undefined;
  const n = Number(port);
  const field = dark ? 'bg-slate-950 border-slate-600 text-slate-100' : 'bg-white border-slate-300 text-slate-900';
  const sub = dark ? 'text-slate-400' : 'text-slate-500';
  const err = dark ? 'text-red-400' : 'text-red-600';
  const status = session ? statusText(t, session) : null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]" title={t('gdb.title')}>
      <label className="inline-flex items-center gap-1 font-bold cursor-pointer">
        <input
          type="checkbox"
          {...hook('gdb-toggle')}
          checked={on}
          disabled={!on && !validPort(n)}
          onChange={(e) => (e.target.checked ? startCanvasGdbServer(n) : stopCanvasGdbServer())}
        />
        <Bug size={10} /> {t('gdb.label')}
      </label>
      <label className={`inline-flex items-center gap-1 ${sub}`} title={t('gdb.portTitle')}>
        {t('gdb.port')}
        <input
          {...hook('gdb-port')}
          className={`w-16 px-1 py-0 rounded border font-mono ${field}`}
          inputMode="numeric"
          value={port}
          disabled={on}
          onChange={(e) => setPort(e.target.value.replace(/[^0-9]/g, '').slice(0, 5))}
        />
      </label>
      {!on && !validPort(n) && <span className={err}>{t('gdb.badPort')}</span>}
      {status && (
        <span {...hook('gdb-status')} className={status.error ? err : sub}>
          {status.text}
        </span>
      )}
    </div>
  );
}

function statusText(t: TFunction, s: CanvasGdbView): { text: string; error: boolean } {
  const st = s.status;
  if (!st) return { text: t('gdb.starting', { port: s.port }), error: false };
  if (st.error) return { text: t('gdb.error', { port: st.port, error: st.error }), error: true };
  if (!st.listening) return { text: t('gdb.starting', { port: st.port }), error: false };
  if (st.client) {
    if (!s.debuggable) return { text: t('gdb.noTarget'), error: true };
    return { text: t(s.running ? 'gdb.running' : 'gdb.connected', { remote: st.remote ?? '' }), error: false };
  }
  return { text: t('gdb.listening', { host: st.host, port: st.port }), error: false };
}

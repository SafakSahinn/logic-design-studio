// The OS machine's "GDB server" control (desktop only; the web edition has no sockets and shows nothing): an on /
// off switch, the port and the server's state, as the RV32IM part's (src/parts/rv32im/gdbRow.tsx). The server itself
// is gdb.ts.
import { useEffect, useReducer, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bug } from 'lucide-react';
import { GDB_DEFAULT_PORT, getLdsGdb } from '../../gdb/net';
import type { CircuitComponentInstance } from '../../types/circuit';
import { gdbSession, startGdbServer, stopGdbServer, subscribeGdb, type GdbSessionView } from './gdb';
import { NS, t } from './text';

const validPort = (n: number) => Number.isInteger(n) && n >= 1 && n <= 65535;

function statusText(s: GdbSessionView): { text: string; error: boolean } {
  const st = s.status;
  if (!st) return { text: t('gdb.starting', { port: s.port }), error: false };
  if (st.error) return { text: t('gdb.error', { port: st.port, error: st.error }), error: true };
  if (!st.listening) return { text: t('gdb.starting', { port: st.port }), error: false };
  if (st.client) return { text: t(s.running ? 'gdb.running' : 'gdb.connected', { remote: st.remote ?? '' }), error: false };
  return { text: t('gdb.listening', { host: st.host, port: st.port }), error: false };
}

export function GdbServerRow({ comp, dark }: { comp: CircuitComponentInstance; dark: boolean }): ReactNode {
  useTranslation(NS);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeGdb(bump), []);
  const session = gdbSession(comp.id);
  const [port, setPort] = useState(() => String(session?.port ?? GDB_DEFAULT_PORT));
  if (!getLdsGdb()) return null;
  const on = session !== undefined;
  const n = Number(port);
  const field = dark ? 'bg-slate-950 border-slate-600 text-slate-100' : 'bg-white border-slate-300 text-slate-900';
  const sub = dark ? 'text-slate-400' : 'text-slate-500';
  const err = dark ? 'text-red-400' : 'text-red-600';
  const status = session ? statusText(session) : null;
  return (
    <div className="flex flex-col gap-0.5" title={t('gdb.title')}>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <label className="inline-flex items-center gap-1 font-bold cursor-pointer">
          <input
            type="checkbox"
            data-os-machine="gdb-toggle"
            checked={on}
            disabled={!on && !validPort(n)}
            onChange={(e) => (e.target.checked ? startGdbServer(comp.id, n) : stopGdbServer(comp.id))}
          />
          <Bug size={10} /> {t('gdb.label')}
        </label>
        <label className={`inline-flex items-center gap-1 ${sub}`} title={t('gdb.portTitle')}>
          {t('gdb.port')}
          <input
            data-os-machine="gdb-port"
            className={`w-16 px-1 py-0 rounded border font-mono ${field}`}
            inputMode="numeric"
            value={port}
            disabled={on}
            onChange={(e) => setPort(e.target.value.replace(/[^0-9]/g, '').slice(0, 5))}
          />
        </label>
      </div>
      {!on && !validPort(n) && <span className={`text-[11px] ${err}`}>{t('gdb.badPort')}</span>}
      {status && (
        <span data-os-machine="gdb-status" className={`text-[11px] ${status.error ? err : sub}`}>
          {status.text}
        </span>
      )}
    </div>
  );
}

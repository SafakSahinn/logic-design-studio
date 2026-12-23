// The canvas side of the RV32I debugger's bindings (v2.0 step C-5): the "Debugger" entries of a part's context menu
// (this is the PC / IMEM / DMEM / register x1..x31, clear the role) and the badge a bound part shows on the canvas.
// The roles are the ones the debugger window's Bindings section sets (state.debugRole, see target.ts).
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bug } from 'lucide-react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { RV32I_DEBUG_NAMESPACE } from '../index';
import { ABI_NAMES, registerOf, type DebugRole } from '../target';
import { roleOf, rolesFor, roleText } from '../roles';

type C = CircuitComponentInstance;

/** The "Debugger" entries of a part's context menu; `onDone` closes the menu after a choice */
export function DebugRoleItems(props: { comp: C; dark: boolean; onSetRole(id: string, role: DebugRole | null): void; onDone(): void }) {
  const { t } = useTranslation(RV32I_DEBUG_NAMESPACE);
  const [regsOpen, setRegsOpen] = useState(false);
  const { comp, dark } = props;
  const can = rolesFor(comp);
  const cur = roleOf(comp);
  const item = `w-full text-left px-3 py-1.5 text-xs cursor-pointer flex items-center gap-2 ${dark ? 'hover:bg-slate-700' : 'hover:bg-slate-100'}`;
  const mark = (on: boolean) => <span className="w-3.5 text-center">{on ? '●' : ''}</span>;
  const pick = (role: DebugRole | null) => {
    props.onDone();
    if ((cur ?? null) !== role) props.onSetRole(comp.id, role);
  };
  const entry = (key: string, role: DebugRole) => (
    <button key={role} className={item} data-rv32i-role={role} onClick={() => pick(role)}>
      {mark(cur === role)}
      {t(key)}
    </button>
  );
  return (
    <div data-rv32i-role-menu>
      <div className={`px-3 py-0.5 text-[10px] font-semibold flex items-center gap-1 ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
        <Bug className="w-3 h-3" />
        {t('roleMenu.title')}
      </div>
      {can.pc && entry('roleMenu.pc', 'pc')}
      {can.imem && entry('roleMenu.imem', 'imem')}
      {can.dmem && entry('roleMenu.dmem', 'dmem')}
      {can.reg && (
        <button className={item} data-rv32i-role="reg" onClick={() => setRegsOpen((o) => !o)}>
          {mark(cur !== undefined && registerOf(cur) > 0)}
          {t('roleMenu.reg')}
          <span className="ml-auto opacity-60">{regsOpen ? '▾' : '▸'}</span>
        </button>
      )}
      {can.reg && regsOpen && (
        <div className={`mx-2 mb-1 max-h-48 overflow-y-auto grid grid-cols-2 rounded-lg border ${dark ? 'border-slate-700' : 'border-slate-200'}`}>
          {Array.from({ length: 31 }, (_, i) => i + 1).map((r) => {
            const role = `x${r}` as DebugRole;
            return (
              <button key={r} className={`${item} font-mono`} data-rv32i-role={role} onClick={() => pick(role)}>
                {mark(cur === role)}
                {`x${r}`} <span className="opacity-60">{ABI_NAMES[r]}</span>
              </button>
            );
          })}
        </div>
      )}
      {cur !== undefined && (
        <button className={item} data-rv32i-role="clear" onClick={() => pick(null)}>
          <span className="w-3.5" />
          {t('roleMenu.clear')}
        </button>
      )}
    </div>
  );
}

/** A context menu of its own for a part that has no other one */
export function DebugRoleMenu(props: { x: number; y: number; comp: C; dark: boolean; onSetRole(id: string, role: DebugRole | null): void; onClose(): void }) {
  const { dark } = props;
  return (
    <div
      className="fixed inset-0 z-[70]"
      onMouseDown={props.onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onClose();
      }}
    >
      <div
        id="rv32i-role-context-menu"
        className={`absolute min-w-[15rem] py-1 rounded-xl border shadow-xl ${dark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'}`}
        style={{ left: Math.min(props.x, window.innerWidth - 250), top: Math.min(props.y, window.innerHeight - 340) }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {props.comp.label && <div className={`px-3 py-1 text-[10px] font-bold uppercase tracking-wide ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{props.comp.label}</div>}
        <DebugRoleItems comp={props.comp} dark={dark} onSetRole={props.onSetRole} onDone={props.onClose} />
      </div>
    </div>
  );
}

/**
 * The canvas badge of a part with a debugger role, above its top-right corner (nothing without a role). It is drawn
 * anew only when the role or the part's width changes: a running clock hands it a new part object every batch
 */
export const DebugRoleBadge = memo(
  RoleBadge,
  (a: { comp: C; width: number }, b: { comp: C; width: number }) => a.width === b.width && roleOf(a.comp) === roleOf(b.comp)
);

function RoleBadge(props: { comp: C; width: number }) {
  const { t } = useTranslation(RV32I_DEBUG_NAMESPACE);
  const role = roleOf(props.comp);
  if (!role) return null;
  const text = roleText(role);
  const w = 6 * text.length + 8;
  return (
    <g data-rv32i-role-badge={role}>
      <title>{t('roleMenu.badge', { role: text })}</title>
      <rect x={props.width - w} y={-17} width={w} height={12} rx={3} fill="#7c3aed" opacity={0.9} />
      <text x={props.width - w / 2} y={-8} textAnchor="middle" fill="#ffffff" className="text-[9px] font-mono font-bold select-none">
        {text}
      </text>
    </g>
  );
}

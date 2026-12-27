// Which debugger roles a part can take (v2.0 step C-5), for the role entries of a part's context menu
// (ui/RoleMenu.tsx), and how a role reads on the part's canvas badge.
import type { CircuitComponentInstance } from '../types/circuit';
import { ABI_NAMES, registerOf, type DebugRole } from './target';

type C = CircuitComponentInstance;

/** The role part `c` was given, if any */
export const roleOf = (c: C): DebugRole | undefined => c.state.debugRole as DebugRole | undefined;

/** The roles part `c` can take: the PC and registers need an output, IMEM a ROM or RAM (or the dual-port IMEM of the ROM data port), DMEM a RAM */
export function rolesFor(c: C): { pc: boolean; reg: boolean; imem: boolean; dmem: boolean } {
  const out = c.outputs.length > 0;
  return { pc: out, reg: out, imem: c.type === 'rom' || c.type === 'ram' || c.type === 'dualRam', dmem: c.type === 'ram' };
}

/** Part `c` has a debugger entry to show: a role it can take, or one to clear */
export const hasRoleEntries = (c: C): boolean => {
  const r = rolesFor(c);
  return r.pc || r.imem || r.dmem || roleOf(c) !== undefined;
};

/** A role as the badge shows it: PC, IMEM, DMEM, x5 t0 */
export function roleText(role: DebugRole): string {
  if (role === 'pc') return 'PC';
  if (role === 'imem') return 'IMEM';
  if (role === 'dmem') return 'DMEM';
  const r = registerOf(role);
  return r > 0 ? `x${r} ${ABI_NAMES[r]}` : role;
}

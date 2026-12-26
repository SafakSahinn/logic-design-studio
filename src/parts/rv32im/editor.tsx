// The RV32IM's attribute row: the shared processor row (run controls, Load ELF…, Assembler…, Program…) and, on the
// desktop, the GDB server control.
import type { ReactNode } from 'react';
import type { PartEditorProps } from '../registry';
import { CpuEditorRow } from '../shared/cpu/editor';
import { GdbServerRow } from './gdbRow';
import { RV32IM_UI } from './program';

export function Rv32imEditorRow(props: PartEditorProps): ReactNode {
  return (
    <div className="flex flex-col gap-1.5">
      <CpuEditorRow {...props} ui={RV32IM_UI} />
      <GdbServerRow comp={props.comp} dark={props.dark} />
    </div>
  );
}

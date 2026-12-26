// The target description the stub serves through qXfer:features:read: target.xml with the riscv features gdb knows,
// org.gnu.gdb.riscv.cpu (x0..x31 by ABI name, pc) and org.gnu.gdb.riscv.csr (the CSRs the target implements, at gdb's
// numbers 65 + csr). The `generic` attributes are for lldb, which reads them to find pc / sp / fp / ra; gdb ignores
// attributes it does not know.
import { ABI_NAMES, csrName } from '../soc/rv32im/isa';
import { GDB_FIRST_CSR, GDB_PC } from './target';

const GENERIC: Record<string, string> = { ra: 'ra', sp: 'sp', s0: 'fp' };
const TYPE: Record<string, string> = { ra: 'code_ptr', sp: 'data_ptr', gp: 'data_ptr', tp: 'data_ptr' };

/** gdb's name of a CSR: its spec name, else csr<number> */
export function gdbCsrName(csr: number): string {
  const n = csrName(csr);
  return n.startsWith('0x') ? `csr${csr}` : n;
}

export function targetXml(csrs: readonly number[]): string {
  const cpu = ABI_NAMES.map((name, i) => {
    const generic = GENERIC[name] ? ` generic="${GENERIC[name]}"` : '';
    return `    <reg name="${name}" bitsize="32" type="${TYPE[name] ?? 'int'}" regnum="${i}"${generic}/>`;
  });
  cpu.push(`    <reg name="pc" bitsize="32" type="code_ptr" regnum="${GDB_PC}" generic="pc"/>`);
  const csr = [...csrs]
    .sort((a, b) => a - b)
    .map((n) => `    <reg name="${gdbCsrName(n)}" bitsize="32" type="int" regnum="${GDB_FIRST_CSR + n}" group="csr"/>`);
  return [
    '<?xml version="1.0"?>',
    '<!DOCTYPE target SYSTEM "gdb-target.dtd">',
    '<target version="1.0">',
    '  <architecture>riscv:rv32</architecture>',
    '  <feature name="org.gnu.gdb.riscv.cpu">',
    ...cpu,
    '  </feature>',
    '  <feature name="org.gnu.gdb.riscv.csr">',
    ...csr,
    '  </feature>',
    '</target>',
    '',
  ].join('\n');
}

// Profile V of the OS machine (docs/design/lds-m-profile.md §7, docs/design/profile-v-devices.md; QEMU virt-like):
// no ROM, RAM at 0x8000_0000 (the machine's own flat RAM, so buildProfileV runs with `ram: false`), the test finisher
// at 0x0010_0000, the CLINT at 0x0200_0000, the PLIC at 0x0C00_0000 and the 16550A UART at 0x1000_0000 on PLIC
// source 10, all made by src/soc/profileV's buildProfileV. The UART is the machine's console: what the program
// transmits goes to the terminal, typed bytes move into its receiver while it has room (so typing ahead never
// overruns it), and its character timeout counts instructions. The finisher ends the program (pass: code 0, fail:
// its code) or reboots the machine.
import { buildProfileV, PROFILE_V_MAX_RAM, PROFILE_V_RAM_BASE } from '../profileV';
import type { Uart16550 } from '../uart16550/uart16550';
import type { OsMachineContext, OsProfile } from './device';

const MB = 1024 * 1024;

/** Moves typed bytes into the UART's receiver while it has room */
function feed(ctx: OsMachineContext, uart: Uart16550): void {
  while (uart.rxSpace > 0 && ctx.inputReady()) {
    const b = ctx.takeInput();
    if (b < 0 || !uart.receive(b)) break;
  }
}

export const PROFILE_V: OsProfile = {
  id: 'V',
  rom: null,
  ram: { base: PROFILE_V_RAM_BASE, defaultBytes: 16 * MB, maxBytes: PROFILE_V_MAX_RAM, writable: true },
  build(ctx, timebase) {
    // bootargs and the MMU type only matter to a device tree; the machine is M-mode only for now
    const v = buildProfileV('os', { ram: false, timebase, mmuType: '', isa: 'rv32im' });
    v.uart.host = { transmit: (byte) => ctx.output(byte) };
    v.finisher.onFinish = (e) => {
      if (e.kind === 'reset') ctx.reboot();
      else ctx.exit(e.code);
    };
    return {
      timer: v.clint,
      plic: v.plic,
      // the RAM is the machine's: its descriptor (no slave) stays out of the table
      devices: v.devices.flatMap((d) => (d.slave && d.kind !== 'ram' ? [d.slave] : [])),
      resetVector: PROFILE_V_RAM_BASE,
      poll(executed) {
        if (executed > 0) v.uart.advance(executed);
        feed(ctx, v.uart);
      },
    };
  },
};

// Profile V of the OS machine (docs/design/lds-m-profile.md §7, docs/design/profile-v-devices.md; QEMU virt-like):
// no ROM, RAM at 0x8000_0000 (the machine's own flat RAM, so buildProfileV runs with `ram: false`), the test finisher
// at 0x0010_0000, the goldfish RTC at 0x0010_1000 on PLIC source 11 (the host's clock), the CLINT at 0x0200_0000, the
// PLIC at 0x0C00_0000 and the 16550A UART at 0x1000_0000 on PLIC source 10, all made by src/soc/profileV's
// buildProfileV. The UART is the machine's console: what the program transmits goes to the terminal, typed bytes
// move into its receiver while it has room (so typing ahead never overruns it), and its character timeout counts
// instructions. The finisher ends the program (pass: code 0, fail: its code) or reboots the machine. The core is
// RV32IMA in both modes (bare: M-mode with the A extension; Linux: S and U modes too). On the instruction timebase a
// long WFI sleep follows the host's clock at the board's 10 MHz (idleHz). The GPIO port (0xF000_2000, PLIC sources
// 32..63) is the part's GPIO pins.
import { buildProfileV, PROFILE_V_MAX_RAM, PROFILE_V_RAM_BASE, PROFILE_V_TIMEBASE_HZ } from '../profileV';
import { UART_LCR_DLAB, UART_REG, type Uart16550 } from '../uart16550/uart16550';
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
  atomics: true,
  idleHz: PROFILE_V_TIMEBASE_HZ,
  build(ctx, timebase) {
    // bootargs, the ISA and the MMU type only matter to a device tree (the Linux mode makes its own: linuxBoot.ts)
    const v = buildProfileV('os', { ram: false, timebase, mmuType: '', isa: 'rv32ima' });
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
      gpio: v.gpio ?? undefined,
      poll(executed) {
        if (executed > 0) v.uart.advance(executed);
        // an armed RTC alarm whose time has come
        if (v.rtc.alarmPending) v.rtc.poll();
        feed(ctx, v.uart);
      },
      consoleIn() {
        // the receiver's buffer, as OpenSBI's 8250 getc reads it (LSR.DR, then RBR), while the divisor latch is off
        if (v.uart.rxCount === 0 || (v.uart.readRegister(UART_REG.LCR, true) & UART_LCR_DLAB) !== 0) return -1;
        const b = v.uart.readRegister(UART_REG.RBR);
        feed(ctx, v.uart);
        return b;
      },
    };
  },
};

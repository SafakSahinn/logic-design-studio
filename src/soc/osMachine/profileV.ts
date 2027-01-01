// Profile V of the OS machine (docs/design/lds-m-profile.md §7, docs/design/profile-v-devices.md; QEMU virt-like):
// no ROM, RAM at 0x8000_0000 (the machine's own flat RAM, so buildProfileV runs with `ram: false`), the test finisher
// at 0x0010_0000, the goldfish RTC at 0x0010_1000 on PLIC source 11 (the host's clock), the CLINT at 0x0200_0000, the
// PLIC at 0x0C00_0000 and the 16550A UART at 0x1000_0000 on PLIC source 10, all made by src/soc/profileV's
// buildProfileV. The UART is the machine's console, timed on the machine's clock (MTIME over its rate): what the
// program transmits reaches the terminal when the character is out on the line, and typed bytes travel the line one
// character time each, with no flow control (a program that does not read in time overruns the receiver). In the
// Linux mode the SBI sets the UART up at boot as OpenSBI does (115200 8N1, the device tree's current-speed, FIFOs on)
// and writes its console through it. The finisher ends the program (pass: code 0, fail: its code) or reboots the machine. The core is
// RV32IMA in both modes (bare: M-mode with the A extension; Linux: S and U modes too). On the instruction timebase a
// long WFI sleep follows the host's clock at the board's 10 MHz (idleHz). The GPIO port (0xF000_2000, PLIC sources
// 32..63) is the part's GPIO pins. The display (0x3000_0000, display.ts) and the keyboard (0x1000_2000 on PLIC source
// 12, keyboard.ts) are the OS machine's own (Doom step 1), as is the sound output (0x1000_3000 on PLIC source 13,
// audio.ts) and the save store (0x1000_4000, saveStore.ts): no device tree node, a bare program finds them by address.
import { buildProfileV, PROFILE_V_DEFAULT_CONFIG, PROFILE_V_MAX_RAM, PROFILE_V_RAM_BASE, PROFILE_V_TIMEBASE_HZ } from '../profileV';
import { divisorFor, UART_LCR_DLAB, UART_LSR, UART_REG, type Uart16550 } from '../uart16550/uart16550';
import type { OsProfile } from './device';
import { OsAudio } from './audio';
import { OsDisplay } from './display';
import { OsKeyboard } from './keyboard';
import { OsSaveStore } from './saveStore';

const MB = 1024 * 1024;

/** OpenSBI's uart8250_init: interrupts off, the divisor for `baud`, 8N1, FIFOs on, no modem control, LSR / RBR read */
function firmwareInit(uart: Uart16550, baud: number): void {
  const d = divisorFor(uart.clockHz, baud);
  uart.writeRegister(UART_REG.IER, 0);
  uart.writeRegister(UART_REG.LCR, UART_LCR_DLAB);
  uart.writeRegister(UART_REG.DLL, d & 0xff);
  uart.writeRegister(UART_REG.DLM, (d >>> 8) & 0xff);
  uart.writeRegister(UART_REG.LCR, 0x03);
  uart.writeRegister(UART_REG.FCR, 0x01);
  uart.writeRegister(UART_REG.MCR, 0);
  uart.readRegister(UART_REG.LSR);
  uart.readRegister(UART_REG.RBR);
  uart.writeRegister(UART_REG.SCR, 0);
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
    const uart = v.uart;
    // the terminal at the line's far end: it shows what arrives and sends what is typed
    uart.host = { transmit: (byte) => ctx.output(byte), rxReady: () => ctx.inputReady(), rxTake: () => ctx.takeInput() };
    uart.setClock(() => ctx.now());
    const display = new OsDisplay('os:display');
    const keyboard = new OsKeyboard('os:keyboard');
    const audio = new OsAudio('os:audio', (address, length) => ctx.memory(address, length));
    const saves = new OsSaveStore('os:saves', (address, length) => ctx.memory(address, length));
    v.finisher.onFinish = (e) => {
      if (e.kind === 'reset') ctx.reboot();
      else ctx.exit(e.code);
    };
    return {
      timer: v.clint,
      plic: v.plic,
      // the RAM is the machine's: its descriptor (no slave) stays out of the table
      devices: [...v.devices.flatMap((d) => (d.slave && d.kind !== 'ram' ? [d.slave] : [])), display, keyboard, audio, saves],
      resetVector: PROFILE_V_RAM_BASE,
      gpio: v.gpio ?? undefined,
      display,
      keyboard,
      audio,
      saves,
      poll() {
        uart.sync();
        // an armed RTC alarm whose time has come
        if (v.rtc.alarmPending) v.rtc.poll();
      },
      nextEvent: () => uart.nextEvent(),
      settleTime: () => uart.txDoneAt,
      consoleIn() {
        // as OpenSBI's uart8250_getc: LSR.DR, then RBR (while the divisor latch is off)
        if ((uart.readRegister(UART_REG.LCR, true) & UART_LCR_DLAB) !== 0 || !(uart.readRegister(UART_REG.LSR, true) & UART_LSR.DR)) return -1;
        return uart.readRegister(UART_REG.RBR);
      },
      consoleOut(byte) {
        // as OpenSBI's uart8250_putc: wait for LSR.THRE, then THR
        if ((uart.readRegister(UART_REG.LCR, true) & UART_LCR_DLAB) !== 0 || !(uart.readRegister(UART_REG.LSR, true) & UART_LSR.THRE)) return false;
        uart.writeRegister(UART_REG.THR, byte);
        return true;
      },
      consoleInit: () => firmwareInit(uart, PROFILE_V_DEFAULT_CONFIG.uartBaud),
    };
  },
};

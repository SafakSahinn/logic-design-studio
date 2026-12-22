// UART core: an 8N1 transmitter and receiver timed by a clock, with a FIFO on each side. Shared by the UART part
// and the serial terminal (src/parts/terminal), on the engine and the compiled kernel alike.
//
// Timing, in rising clock edges, with N clock cycles a bit (the divisor):
//   TX  a byte leaves the FIFO on the edge the shifter is free (the edge of the write when it was idle): the start
//       bit (0) is on the line from that edge for N cycles, then data bits 0..7 (LSB first) N cycles each, then the
//       stop bit (1) N cycles: a frame is 10 N cycles and the next byte starts on the edge the stop bit ends.
//   RX  the line is read on every edge. In idle a 0 is a start bit; floor(N / 2) edges later (the middle of the
//       bit) it is read again: still 0 starts the frame, 1 was a glitch. Then every N edges one bit is read in its
//       middle: the 8 data bits and the stop bit. A stop bit of 1 puts the byte into the RX FIFO (a full FIFO drops
//       it and sets OVR); a stop bit of 0 drops it and sets FERR (framing error: wrong baud rate or a break).
// Order within one edge: RD takes the byte at the head of the RX FIFO (the one DOUT showed) and clears OVR and
// FERR, WR puts DIN into the TX FIFO (a full FIFO drops it), then the transmitter and the receiver step.
//
// The run state is immutable and JSON-safe: an edge with nothing to do returns the same object.

export const UART_DIV_MAX = 65535;
export const UART_FIFO_DEPTHS = [1, 2, 4, 8, 16, 32, 64, 128, 256] as const;
/** Bytes the TX history keeps (the terminal window of a UART shows them) */
export const UART_HISTORY = 2048;

export interface UartRun {
  /** TX FIFO, head first */
  txq: readonly number[];
  /** Bit on the TX line: -1 idle, 0 start, 1-8 data bit 0-7, 9 stop */
  txBit: number;
  txByte: number;
  /** Edges left in the current TX bit */
  txCnt: number;
  /** RX: 0 idle, 1 start bit, 2 data bits, 3 stop bit */
  rxSt: number;
  /** Edges to the next RX sample */
  rxCnt: number;
  /** Data bits read so far and their value */
  rxBit: number;
  rxByte: number;
  /** RX FIFO, head first */
  rxq: readonly number[];
  /** A received byte was dropped: the RX FIFO was full (sticky until RD or RST) */
  ovr: boolean;
  /** A frame ended with a stop bit of 0 (sticky until RD or RST) */
  ferr: boolean;
  /** Bytes the transmitter started since power-on, and the last UART_HISTORY of them */
  txTotal: number;
  txHist: readonly number[];
  /** Bytes put into the RX FIFO since power-on */
  rxTotal: number;
  /** The receiver read the RX line on the last edge (the SMP pin: where in each bit it looks) */
  rxSmp: boolean;
}

export const UART_POWER_ON: UartRun = Object.freeze({
  txq: Object.freeze([]) as readonly number[],
  txBit: -1,
  txByte: 0,
  txCnt: 0,
  rxSt: 0,
  rxCnt: 0,
  rxBit: 0,
  rxByte: 0,
  rxq: Object.freeze([]) as readonly number[],
  ovr: false,
  ferr: false,
  txTotal: 0,
  txHist: Object.freeze([]) as readonly number[],
  rxTotal: 0,
  rxSmp: false,
});

export interface UartConfig {
  /** Clock cycles a bit (1..UART_DIV_MAX) */
  div: number;
  /** Places in each FIFO */
  depth: number;
}

/** What one rising edge reads: the RX line (undefined bits read as the idle 1), the strobes and the data in */
export interface UartEdgeInput {
  rx: 0 | 1;
  wr: boolean;
  /** The byte WR writes (0-255) */
  din: number;
  rd: boolean;
}

const KEYS = Object.keys(UART_POWER_ON) as (keyof UartRun)[];

/** run with the fields of `next` that differ, or run itself when none does */
function settle(run: UartRun, next: UartRun): UartRun {
  for (const k of KEYS) if (run[k] !== next[k]) return next;
  return run;
}

/** The run after one rising clock edge */
export function uartEdge(run: UartRun, cfg: UartConfig, inp: UartEdgeInput): UartRun {
  const n: UartRun = { ...run };
  const div = Math.max(1, cfg.div);
  // RD: the head of the RX FIFO is taken; the error flags are read with it
  if (inp.rd) {
    if (n.rxq.length > 0) n.rxq = n.rxq.slice(1);
    n.ovr = false;
    n.ferr = false;
  }
  if (inp.wr && n.txq.length < cfg.depth) n.txq = [...n.txq, inp.din & 255];
  // Transmitter
  if (n.txBit >= 0) {
    n.txCnt--;
    if (n.txCnt <= 0) {
      n.txBit++;
      if (n.txBit >= 10) n.txBit = -1;
      else n.txCnt = div;
    }
  }
  if (n.txBit < 0 && n.txq.length > 0) {
    n.txByte = n.txq[0];
    n.txq = n.txq.slice(1);
    n.txBit = 0;
    n.txCnt = div;
    n.txTotal++;
    const hist = n.txHist.length >= UART_HISTORY ? n.txHist.slice(n.txHist.length - UART_HISTORY + 1) : n.txHist;
    n.txHist = [...hist, n.txByte];
  }
  // Receiver
  const r = inp.rx;
  let sample = false;
  if (n.rxSt === 0) {
    if (r === 0) {
      n.rxSt = 1;
      n.rxCnt = Math.floor(div / 2);
      sample = n.rxCnt === 0;
    }
  } else {
    n.rxCnt--;
    sample = n.rxCnt <= 0;
  }
  n.rxSmp = sample;
  if (sample) {
    if (n.rxSt === 1) {
      if (r === 0) {
        n.rxSt = 2;
        n.rxBit = 0;
        n.rxByte = 0;
        n.rxCnt = div;
      } else n.rxSt = 0;
    } else if (n.rxSt === 2) {
      n.rxByte |= r << n.rxBit;
      n.rxBit++;
      n.rxCnt = div;
      if (n.rxBit >= 8) n.rxSt = 3;
    } else {
      n.rxSt = 0;
      if (r === 1) {
        if (n.rxq.length < cfg.depth) {
          n.rxq = [...n.rxq, n.rxByte];
          n.rxTotal++;
        } else n.ovr = true;
      } else n.ferr = true;
    }
  }
  return settle(run, n);
}

/** A byte put straight into the RX FIFO (a terminal window typing into the UART); null when the FIFO is full */
export function uartHostByte(run: UartRun, cfg: UartConfig, byte: number): UartRun | null {
  if (run.rxq.length >= cfg.depth) return null;
  return { ...run, rxq: [...run.rxq, byte & 255], rxTotal: run.rxTotal + 1 };
}

/** The level on the TX line */
export function uartTxLevel(run: UartRun): 0 | 1 {
  const b = run.txBit;
  if (b < 0 || b >= 9) return 1;
  if (b === 0) return 0;
  return ((run.txByte >> (b - 1)) & 1) as 0 | 1;
}

export interface UartOutputs {
  tx: 0 | 1;
  /** The receiver read RX on the last edge */
  smp: boolean;
  /** Head of the RX FIFO (0 when empty) */
  dout: number;
  /** The RX FIFO holds a byte */
  rxav: boolean;
  /** The TX FIFO has room for a byte */
  txrdy: boolean;
  /** A frame is on the TX line or bytes wait in the TX FIFO */
  txbusy: boolean;
  ovr: boolean;
  ferr: boolean;
}

export function uartOutputs(run: UartRun, cfg: UartConfig): UartOutputs {
  return {
    tx: uartTxLevel(run),
    smp: run.rxSmp,
    dout: run.rxq[0] ?? 0,
    rxav: run.rxq.length > 0,
    txrdy: run.txq.length < cfg.depth,
    txbusy: run.txBit >= 0 || run.txq.length > 0,
    ovr: run.ovr,
    ferr: run.ferr,
  };
}

/** The 10 bits of an 8N1 frame of `byte` on the line, in time order: start 0, data bits 0..7, stop 1 */
export const uartFrameBits = (byte: number): (0 | 1)[] => [0, ...Array.from({ length: 8 }, (_, i) => ((byte >> i) & 1) as 0 | 1), 1];

/** Bits a second at a clock rate and divisor */
export const uartBaud = (clockHz: number, div: number): number => clockHz / Math.max(1, div);

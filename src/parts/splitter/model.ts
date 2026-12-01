// Splitter settings and geometry (Logisim circuit/Splitter*): which end every bit of the combined end goes to, the
// width of every end and where the pins sit. Shared with the presets and the .circ importer / exporter.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { MAX_BIT_WIDTH } from '../../types/logic';

export type SplitterAppear = 'left' | 'right' | 'center';
export const SPLITTER_MAX_FANOUT = 32;

/**
 * Logisim SplitterAttributes.computeDistribution: end (1..fanout) of each bit, LSB first. Ascending
 * gives the low bits to end 1; with fewer ends than bits the first `bits % fanout` ends take one extra.
 */
export function splitterDistribution(fanout: number, bits: number, ascending = true): number[] {
  const ret = new Array<number>(bits).fill(0);
  if (fanout >= bits) {
    for (let i = 0; i < bits; i++) ret[i] = ascending ? i + 1 : fanout - i;
    return ret;
  }
  const perEnd = Math.floor(bits / fanout);
  let extra = bits % fanout;
  let curEnd = -1;
  let left = 0;
  for (let k = 0; k < bits; k++) {
    const i = ascending ? k : bits - 1 - k;
    if (left === 0) {
      curEnd++;
      left = perEnd;
      if (extra > 0) {
        left++;
        extra--;
      }
    }
    ret[i] = curEnd + 1;
    left--;
  }
  return ret;
}

export function getSplitterConfig(comp: CircuitComponentInstance): { fanout: number; bitEnd: number[]; appear: SplitterAppear } {
  const fanout = Math.max(1, comp.outputs.length);
  return {
    fanout,
    bitEnd: comp.state.splitBitEnd ?? splitterDistribution(fanout, 2),
    appear: comp.state.splitAppear ?? 'left',
  };
}

// Index of each bit inside its end (Logisim Splitter.bit_thread), and the width of every end
export function splitterThreads(bitEnd: number[], fanout: number): { thread: number[]; endWidth: number[] } {
  const endWidth = new Array<number>(fanout).fill(0);
  const thread = bitEnd.map((e) => (e > 0 && e <= fanout ? endWidth[e - 1]++ : -1));
  return { thread, endWidth };
}

// Logisim splitter end labels: runs of consecutive bits per end, e.g. "0-3", "0,2"
export function splitterEndLabels(bitEnd: number[], fanout: number): string[] {
  const labels: string[] = new Array<string>(fanout).fill('');
  let cur = -1;
  let start = 0;
  for (let i = 0; i <= bitEnd.length; i++) {
    const e = i === bitEnd.length ? -1 : bitEnd[i];
    if (e !== cur) {
      if (cur > 0 && cur <= fanout) {
        const run = start === i - 1 ? `${start}` : `${start}-${i - 1}`;
        labels[cur - 1] = labels[cur - 1] ? `${labels[cur - 1]},${run}` : run;
      }
      cur = e;
      start = i;
    }
  }
  return labels;
}

/**
 * New splitter settings. Like Logisim, changing the incoming width or the fan out resets the bit
 * distribution to the default spread; pins keep their ids so attached wires can follow them. The pins are not
 * placed here: the attribute panel, the presets and the importer place them afterwards.
 */
export function configureSplitter(
  comp: CircuitComponentInstance,
  patch: { incoming?: number; fanout?: number; appear?: SplitterAppear; bitEnd?: number[] }
): CircuitComponentInstance {
  const cur = getSplitterConfig(comp);
  const incoming = Math.max(1, Math.min(MAX_BIT_WIDTH, Math.round(patch.incoming ?? cur.bitEnd.length)));
  const fanout = Math.max(1, Math.min(SPLITTER_MAX_FANOUT, Math.round(patch.fanout ?? cur.fanout)));
  let bitEnd = cur.bitEnd;
  if (incoming !== cur.bitEnd.length || fanout !== cur.fanout) bitEnd = splitterDistribution(fanout, incoming);
  if (patch.bitEnd && patch.bitEnd.length === incoming) bitEnd = patch.bitEnd.map((e) => (e >= 0 && e <= fanout ? e : 0));
  const { endWidth } = splitterThreads(bitEnd, fanout);
  const strip = (p: CircuitPin): CircuitPin => {
    const { bits: _bits, width: _width, ...rest } = p;
    return rest;
  };
  const combined = strip(comp.inputs[0] ?? { id: `${comp.id}_in0`, name: 'Σ', type: 'input', value: 0, x: 0, y: 0 });
  const outputs: CircuitPin[] = [];
  for (let i = 0; i < fanout; i++) {
    const p = strip(comp.outputs[i] ?? { id: `${comp.id}_out${i}`, name: `${i + 1}`, type: 'output', value: 0, x: 0, y: 0 });
    outputs.push(endWidth[i] === 1 ? p : { ...p, width: endWidth[i] });
  }
  return {
    ...comp,
    inputs: [incoming > 1 ? { ...combined, width: incoming } : combined],
    outputs,
    state: { ...comp.state, splitBitEnd: bitEnd, splitAppear: patch.appear ?? cur.appear },
  };
}

/** Body size: 20 wide, 20 high per two ends (at least 20) */
export function splitterSize(comp: CircuitComponentInstance): { width: number; height: number } {
  return { width: 20, height: Math.max(20, Math.ceil(comp.outputs.length / 2) * 20) };
}

/** Where the combined end sits (facing east) and where the first end sits, for `fanout` ends */
export function splitterLayout(fanout: number, appear: SplitterAppear): { combinedY: number; endY0: number } {
  return {
    combinedY: appear === 'right' ? 0 : appear === 'center' ? 10 * Math.floor(fanout / 2) : 10 * fanout,
    endY0: appear === 'right' ? 10 : 0,
  };
}

/**
 * Pins (Logisim SplitterParameters, facing east): the combined end on the left, the ends 20px to the right and
 * 10px apart, above it (left-handed), below it (right-handed) or around it (centered)
 */
export function splitterPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const { combinedY, endY0 } = splitterLayout(comp.outputs.length, comp.state.splitAppear ?? 'left');
  return {
    inputs: comp.inputs.map(() => ({ x: 0, y: combinedY })),
    outputs: comp.outputs.map((_, i) => ({ x: 20, y: endY0 + 10 * i })),
  };
}

/**
 * The bit threads the splitter unites (Logisim splitters join the threads of their ends): bit i of the combined end
 * with bit thread[i] of its end, as [pinA, bitA, pinB, bitB], in bit order
 */
export function splitterBitLinks(comp: CircuitComponentInstance): [string, number, string, number][] {
  const combined = comp.inputs[0];
  if (!combined) return [];
  const { fanout, bitEnd } = getSplitterConfig(comp);
  const { thread } = splitterThreads(bitEnd, fanout);
  const links: [string, number, string, number][] = [];
  bitEnd.forEach((e, i) => {
    const end = e > 0 ? comp.outputs[e - 1] : undefined;
    if (end) links.push([combined.id, i, end.id, thread[i]]);
  });
  return links;
}

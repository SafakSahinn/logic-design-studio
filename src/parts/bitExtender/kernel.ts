// The bit extender on the compiled kernel: simulateBitExtender on planes (the low bits pass with their x / E, a
// floating bit reads x; the new high bits take the fill), without the bit arrays compileSimulate builds.
import type { CircuitComponentInstance } from '../../types/circuit';
import { readInput, widthMask, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';

export function compileBitExtender(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const widths = comp.inputs.map((p) => p.width ?? 1);
  const nets: number[] = [];
  for (let i = 0; i < widths.length; i++) {
    const ni = io.readAt(i, widths[i]);
    if (ni === undefined) return undefined;
    nets.push(ni);
  }
  const slot = io.outSlot[0];
  if (slot === undefined) return { eval: () => false };
  const inW = comp.inputs[0]?.width ?? 1;
  const outW = comp.outputs[0]?.width ?? 1;
  const t = comp.state.extendType ?? 'zero';
  // (no input pin: its bits read x)
  const src = nets.length > 0 ? nets[0] : -1;
  // The extension input as a 1-bit read (x when the part has none or its net is wider)
  const extNet = t !== 'input' || nets.length < 2 ? -1 : widths[1] === 1 ? nets[1] : (io.readAt(1, 1) ?? -1);
  const inMask = widthMask(inW);
  const fill = outW > inW ? widthMask(outW) & ~inMask : 0;
  const buf = new Int32Array(3);
  return {
    eval(): boolean {
      readInput(k, src, inMask, buf);
      let d = buf[0];
      let v = buf[1];
      let e = buf[2];
      if (fill) {
        // The fill bit: 1, 0, the top input bit or the extension input (d, v, e of bit 0)
        let fd = 1;
        let fv = 0;
        let fe = 0;
        if (t === 'one') fv = 1;
        else if (t === 'sign') {
          const b = inW - 1;
          fd = (d >>> b) & 1;
          fv = (v >>> b) & 1;
          fe = (e >>> b) & 1;
        } else if (t === 'input') {
          readInput(k, extNet, 1, buf);
          fd = buf[0];
          fv = buf[1];
          fe = buf[2];
        }
        if (fd) d |= fill;
        if (fv) v |= fill;
        if (fe) e |= fill;
      }
      k.out(slot, d, v, 0, e);
      return false;
    },
  };
}

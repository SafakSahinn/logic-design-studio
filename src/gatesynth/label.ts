// v6: labels of the generated parts, from the net names yosys keeps.

/** A short label for a net yosys kept a public name for ("cpu.alu.sum[3]" -> "sum[3]"); internal names give none */
export function netLabel(net: string): string {
  if (!net || net.startsWith('$')) return '';
  const dot = net.lastIndexOf('.');
  return dot >= 0 ? net.slice(dot + 1) : net;
}
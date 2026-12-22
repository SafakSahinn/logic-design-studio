// The LDS-16 preset (v2.0 step B, id own_isa_cpu): the sample circuit with the sample assembly program (texts.ts)
// assembled into IMEM and DMEM, so the preset runs at once; the "Own processor program…" window loads other ones.
import { buildOwnIsa } from '../build';
import { sampleOwnIsaProject } from '../model';
import { lds16Circuit, type Lds16Circuit } from './circuit';

/** Words of the sample assembly program: [IMEM, DMEM] from address 0 (empty when it does not build) */
export function lds16SampleWords(): [number[], number[]] {
  const r = buildOwnIsa({ ...sampleOwnIsaProject(), source: 'asm' });
  const text: number[] = [];
  const data: number[] = [];
  if (r.ok && r.asm) for (const c of r.asm.chunks) c.units.forEach((u, k) => ((c.section === 'text' ? text : data)[c.address + k] = u));
  return [Array.from(text, (v) => v ?? 0), Array.from(data, (v) => v ?? 0)];
}

export function lds16Preset(): Lds16Circuit {
  const [text, data] = lds16SampleWords();
  return lds16Circuit(text, data);
}

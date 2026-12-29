// "RV32I Game Console + 2D GPU at gate level" (v5 GPU stages 1, 2 and 3a): the gate-level game console (gateTemplate.ts) with the
// gate-level 2D GPU (gates/gpu2d.ts) on slot RV32I_GPU2D.slot of its expansion bus, attached the way a user attaches
// a chip: tunnels with the connector's names. The GPU draws on the console's own screen; the screen's inputs come
// from the CPU in a cycle the CPU writes it (a pixel store, CLEAR or RESET) and from the GPU in the others, and the
// GPU's STALL is that cycle (it waits, so no pixel of either is lost).
//   GPU2D: CLK = EXP_CLK, RST = EXP_RST, CS = EXP_CS1, WR = EXP_WR, WD = EXP_WD, STALL = the CPU's screen write;
//          Q -> EXP_Q1 (a load from the slot reads the status); PWE, PX, PY, PC -> the screen
// and the gate-level 3D vertex transform (gates/xform3d.ts, v5 GPU stage 3b) on slot RV32I_XFORM3D.slot, which only
// computes: the CPU reads its screen points and sends them on to the GPU.
//   XFORM3D: CLK = EXP_CLK, RST = EXP_RST, CS = EXP_CS2, WR = EXP_WR, A = EXP_A, WD = EXP_WD; Q -> EXP_Q2
import type { CustomSubcircuit } from '../../types/circuit';
import { EXP_TUNNEL, expDrive, expTap } from './expansion';
import { addGameIo, type GamePixelSource } from './game';
import { gateUnits } from './gateTemplate';
import { gateIcsUnder } from './gates';
import { gateGpu2d } from './gates/gpu2d';
import { gateXform3d } from './gates/xform3d';
import { RV32I_GPU2D, RV32I_XFORM3D } from './memoryMap';
import type { Pin, Sheet } from './sheet';
import { buildRv32iTemplate, type Rv32iTemplate } from './template';
import { RV32I_DEMO_WORDS } from './demo';
import { GPU2D_IMAGE } from './gpu2dImage';
import { withProgramImage } from './programImage';

export const RV32I_GATE_GPU2D_PRESET_ID = 'rv32i_gate_gpu2d';

/** The GPU and its connector tunnels from column `col`; STALL from `stall` */
export function addGpu2d(s: Sheet, col: number, stall: Pin, gpu: CustomSubcircuit = gateGpu2d()): GamePixelSource {
  const n = RV32I_GPU2D.slot;
  s.col(col);
  const ins: Record<string, Pin> = {
    CLK: expTap(s, EXP_TUNNEL.clk, 'gpu_clk'),
    RST: expTap(s, EXP_TUNNEL.rst, 'gpu_rst'),
    CS: expTap(s, EXP_TUNNEL.cs(n), `gpu_cs${n}`),
    WR: expTap(s, EXP_TUNNEL.wr, 'gpu_wr'),
    WD: expTap(s, EXP_TUNNEL.wd, 'gpu_wd'),
    STALL: stall,
  };
  s.col(col + 1);
  const ic = s.ic(gpu, RV32I_GPU2D.label, 'gpu2d');
  for (const [name, pin] of Object.entries(ins)) s.link(pin, ic.in(name));
  s.col(col + 2);
  expDrive(s, n, ic.out('Q'), `gpu_q${n}`);
  return { we: ic.out('PWE'), x: ic.out('PX'), y: ic.out('PY'), colour: ic.out('PC') };
}

/** The 3D vertex transform and its connector tunnels from column `col` */
export function addXform3d(s: Sheet, col: number, chip: CustomSubcircuit = gateXform3d()): void {
  const n = RV32I_XFORM3D.slot;
  s.col(col);
  const ins: Record<string, Pin> = {
    CLK: expTap(s, EXP_TUNNEL.clk, 'xf_clk'),
    RST: expTap(s, EXP_TUNNEL.rst, 'xf_rst'),
    CS: expTap(s, EXP_TUNNEL.cs(n), `xf_cs${n}`),
    WR: expTap(s, EXP_TUNNEL.wr, 'xf_wr'),
    A: expTap(s, EXP_TUNNEL.a, 'xf_a'),
    WD: expTap(s, EXP_TUNNEL.wd, 'xf_wd'),
  };
  s.col(col + 1);
  const ic = s.ic(chip, RV32I_XFORM3D.label, 'xform3d');
  for (const [name, pin] of Object.entries(ins)) s.link(pin, ic.in(name));
  s.col(col + 2);
  expDrive(s, n, ic.out('Q'), `xf_q${n}`);
}

/** The gate-level game console with the gate-level 2D GPU and the 3D vertex transform on its expansion bus */
export function rv32iGateGpu2dConsole(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  const gpu = gateGpu2d();
  const xform = gateXform3d();
  const t = buildRv32iTemplate(
    program,
    data,
    (s, io) =>
      addGameIo(s, io, (stall) => {
        const pixels = addGpu2d(s, 18, stall, gpu);
        addXform3d(s, 18, xform);
        return pixels;
      }),
    {
      ...gateUnits(),
      expansionDriven: [RV32I_GPU2D.slot, RV32I_XFORM3D.slot],
    },
  );
  const known = new Set(t.subcircuits.map((d) => d.id));
  return { ...t, subcircuits: [...t.subcircuits, ...gateIcsUnder([gpu, xform]).filter((d) => !known.has(d.id))] };
}

/** The preset: the console with the sample "2D GPU" in its ROM (gpu2dImage.ts) */
export const rv32iGateGpu2dPreset = (): Rv32iTemplate => withProgramImage(rv32iGateGpu2dConsole(), GPU2D_IMAGE);

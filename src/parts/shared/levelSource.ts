// A fixed logic level as a source part (VCC = 1, GND = 0, Aşama 7e-2): what the simulator, the HDL export, the
// circuit report and the Boolean expressions see of it. Each part keeps its own module (body, texts); this is the
// behaviour they share.
import type { PartDefinition } from '../registry';

type LevelSourceHooks = Pick<PartDefinition, 'drive' | 'kernel' | 'hdlIo' | 'analysis' | 'boolean'>;

export function levelSourceHooks(level: 0 | 1): LevelSourceHooks {
  return {
    // Driven in the source phase of every step, like a switch
    // The compiled kernel drives it with drive() once after each full start
    kernel: { source: true, steady: true },
    drive(_comp, ctx) {
      ctx.setOut(0, level);
    },
    // In the HDL the level itself, no port
    hdlIo: {
      role: 'input',
      ports(comp, ctx) {
        if (comp.outputs[0]) ctx.drive(comp.outputs[0].id, level ? ctx.one : ctx.zero);
      },
    },
    // Counted with the circuit's inputs, no logic level, no transistors
    analysis: { role: 'input', noDelay: true },
    boolean: { kind: 'source', source: () => String(level) },
  };
}

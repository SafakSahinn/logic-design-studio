// The project's simulation settings (Aşama 7g-3): how the canvas runs the engine. They travel with the project
// (project file and autosave), as Logisim-evolution keeps its simulation options in the project.
import type { SimulationOptions } from './circuitEngine';

export interface SimulationSettings {
  /**
   * 'unit': every part takes one step; 'timed': every part has its own delay; 'fast' (step 7g-5d): pure parts settle
   * at once, falling back to unit delay in a circuit with a loop of them (see SimulationOptions.timing)
   */
  timing: 'unit' | 'timed' | 'fast';
  /** Timed runs: add noise to the part delays (Logisim-evolution's checkbox, which sets its simrand option to 32) */
  noise: boolean;
}

// Part delays by default (step 7g-4e), as Logisim-evolution always runs; unit delay is one click away in the
// Simulation menu, and a project saved with it keeps it
export const DEFAULT_SIMULATION_SETTINGS: SimulationSettings = { timing: 'timed', noise: false };

/** The noise setting the checkbox stands for (Logisim-evolution's Options: simrand 32 when checked) */
export const NOISE_LEVEL = 32;

/**
 * Settings read from a project file or autosave; anything missing or unknown takes the default. Files from before
 * step 7g-3 have no settings and open with the default (part delays); every file since stores its own timing.
 */
export function readSimulationSettings(raw: unknown): SimulationSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_SIMULATION_SETTINGS;
  const r = raw as Record<string, unknown>;
  return {
    timing: r.timing === 'unit' || r.timing === 'timed' || r.timing === 'fast' ? r.timing : DEFAULT_SIMULATION_SETTINGS.timing,
    noise: r.noise === true,
  };
}

/**
 * The engine options for these settings; unit delay passes none, so the engine runs exactly as before. Noise is for
 * part delays only: fast mode keeps it stored but passes none.
 */
export function simulationOptionsOf(s: SimulationSettings): SimulationOptions | undefined {
  if (s.timing === 'fast') return { timing: 'fast' };
  if (s.timing !== 'timed') return undefined;
  return s.noise ? { timing: 'timed', noise: NOISE_LEVEL } : { timing: 'timed' };
}

import type { SimulationSettings } from '../utils/simulationSettings';

// Dictionary keys of the timing modes (Aşama 7g-3, fast mode 7g-5d): menu item, its tooltip, status bar word
export const TIMING_KEYS: Record<SimulationSettings['timing'], { menu: string; menuTip: string; status: string }> = {
  unit: { menu: 'menu.timingUnit', menuTip: 'menu.timingUnitTip', status: 'status.timingUnit' },
  timed: { menu: 'menu.timingTimed', menuTip: 'menu.timingTimedTip', status: 'status.timingTimed' },
  fast: { menu: 'menu.timingFast', menuTip: 'menu.timingFastTip', status: 'status.timingFast' },
};

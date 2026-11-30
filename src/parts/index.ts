// Entry point of the component registry: importing this module registers every part.
//
// Each part module registers itself (registerPart + registerNamespace) when it is imported, so a new part
// is added by one import line here. The old code imports the registry from this file, never from
// ./registry directly, so the parts are always registered before the catalog is built.

import './blifCircuit';
import './vhdlEntity';
import './verilogEntity';
import './tclGeneric';
import './socBus';
import './socMemory';
import './rv32im';
import './nios2';
import './socPio';
import './socJtagUart';
import './socVga';
import './socDma';
import './reptarLocalBus';
// Aşama 0-5 parts moved into the registry (7e)
import './vcc';
import './gnd';
import './constant';
import './doNotConnect';
import './pullResistor';
import './tunnel';
import './powerOnReset';

export {
  allParts,
  copyParts,
  createPart,
  getPart,
  mergePartCatalog,
  onSimulationRequest,
  partFixedLabel,
  partName,
  partNamespace,
  partSize,
  partText,
  partTextOptional,
  partToolboxName,
  partsInGroup,
  registerPart,
  requestSimulation,
  syncPartsForRun,
  toolboxGroupTitle,
  PART_TOOLBOX_GROUPS,
} from './registry';
export type {
  CanvasActions,
  DrawContext,
  HdlContext,
  HdlLang,
  AnalysisContext,
  DriveContext,
  PartBoolean,
  PartChrono,
  PartChronoRow,
  PartNet,
  HdlPortContext,
  HdlPortSource,
  PartHdl,
  PartHdlRole,
  PartAnalysis,
  PartAnalysisRole,
  PartAttrEdit,
  PartFpga,
  PartTest,
  PartTestBit,
  PartAttribute,
  PartAttrKind,
  PartAttrOption,
  PartAttrValue,
  PartDefinition,
  PartEditorProps,
  SimContext,
  ToolboxGroup,
} from './registry';
export { PART_IDS, type PartId } from './ids';
// Behaviour the old code shares with moved parts until its own parts move too
export { clampBitWidth, maskToWidth, widePinWidth, withWidePinWidth, type WidePinSide } from './shared/widePin';
export { getPorConfig, porSizeOf } from './powerOnReset/model';

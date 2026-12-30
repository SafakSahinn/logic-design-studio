// v6 M6: the app side of HDL -> gate circuits (docs/design/v6-hdl-to-gates.md section 9): the generation window, the
// gate builder worker, the origin of generated ICs and regeneration, and placing the top IC on a sheet.
export { GatesDialog, type GatesDialogProps, type GatesDialogRequest, type GatesPlaceRequest } from './GatesDialog';
export { besidePoint, placeGates, probeInstance, type GatesPlacement, type GatesPlacementInput, type GatesPlacementMode } from './placement';
export { contentHash, editedICs, generatedBase, generatedFrom, libraryUpdate, samePins, staleICs, stampOrigin, unedited, type EditedChoice } from './origin';
export { generateGates, type GatesJob, type GatesOutcome } from './run';
export { NS as HDL_GATES_NS, t as hdlGatesText } from './text';

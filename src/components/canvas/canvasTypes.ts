// The shapes of the canvas state the simulator keeps and its canvas layers (canvas/*.tsx) read
import type { ReactNode } from 'react';
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import type { WireDirection, WirePoint } from '../../utils/wiringEngine';

/** A point on the canvas */
export type CanvasPoint = { x: number; y: number };

/** The wire being drawn: the pin (or the wire) it starts from and the path so far */
export interface WiringFrom {
  compId: string;
  pinId: string;
  pinType: 'input' | 'output';
  x: number;
  y: number;
  direction?: WireDirection;
  hasDragged?: boolean;
  clickedWireId?: string;
  branchPoint?: CanvasPoint;
  sourceWireId?: string;
  extendingWireId?: string;
  waypoints?: CanvasPoint[];
}

/** A wire corner, segment or waypoint being dragged */
export interface WireJointDrag {
  wireId: string;
  type: 'corner1' | 'corner2' | 'segment' | 'waypoint';
  index?: number;
}

/** Wires and parts as they were when a segment drag started (segment moves are recomputed from it) */
export interface SegmentDragStart {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  didMove: boolean;
}

/** The inline editor of a note's or a frame's title, or of a note's body text */
export interface AnnotationEdit {
  id: string;
  field: 'title' | 'text';
  draft: string;
}

/** Each part's kept drawing, with the part it was drawn from and what else it shows */
export type PartDrawCache = Map<string, { comp: CircuitComponentInstance; key: string; el: ReactNode; hidden?: ReactNode }>;
/** Each pin's kept drawing */
export type PinDrawCache = Map<string, { key: string; el: ReactNode }>;
/** Each wire's kept SVG and what it was drawn from */
export type WireDrawCache = Map<string, {
  geo: object; fromCompId: string; fromPinId: string; widths: string; conflict: boolean; labelled: boolean;
  language: string; el: ReactNode;
}>;
/** Each wire's shape (end points and SVG path) and what it was made from */
export type WireGeoCache = Map<string, {
  startPoint: CircuitWire['startPoint']; branchPoint: CircuitWire['branchPoint']; endPoint: CircuitWire['endPoint'];
  waypoints: CircuitWire['waypoints']; elbowX: CircuitWire['elbowX'];
  fx?: number; fy?: number; tx?: number; ty?: number; startPt: WirePoint; endPt: WirePoint; pathD: string;
}>;

/** The handlers a kept wire drawing reads at event time, so the drawing need not change with them */
export interface WireLatest {
  getCanvasCoords: (e: React.MouseEvent) => CanvasPoint;
  finishWireAtPoint: (point: CanvasPoint) => void;
  wiringFrom: WiringFrom | null;
}

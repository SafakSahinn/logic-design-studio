import type { Dispatch, RefObject, SetStateAction } from 'react';
import i18n from '../../i18n';
import { tc } from '../canvasText';
import { WireCanvas, WireLookPaths, type WireToDraw } from '../wireCanvas';
import { junctionLook, wireLook } from '../wireLook';
import { bitsToNumber, bitsToString } from '../../types/logic';
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../../types/circuit';
import {
  DIR_NONE,
  computeWireDirection,
  getWireOrthogonalSegments,
  getWiringToolSegments,
  segmentsToSvgPath,
  snapPt10,
  snapTo10,
  type CircuitJunction,
  type WirePoint,
} from '../../utils/wiringEngine';
import type { CanvasPoint, SegmentDragStart, WireDrawCache, WireGeoCache, WireJointDrag, WireLatest, WiringFrom } from './canvasTypes';

// The wires: each wire's kept SVG (hit area, labels, drag handles), its strokes for the wire layer, and the solder dots
export function WireLayer({ cadTheme, components, wires, wiresAsSvg, wiringFrom, setWiringFrom, wiringStartTimeRef, wireLatest, draggingWireJoint, setDraggingWireJoint, draggingWireJointRef, segmentDragStartRef, wireDrawCacheRef, wireGeoCacheRef, hoveredWireId, setHoveredWireId, selectedWireIds, setSelectedWireIds, setSelectedCompIds, mousePos, panOffset, zoom, circuitJunctions, errorLabelWireIds, findPinById, getWireStartPt, getWireEndPt, getClosestPointOnOrthogonalWire, handleDeleteSelected }: {
  cadTheme: 'light' | 'dark';
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  wiresAsSvg: boolean;
  wiringFrom: WiringFrom | null;
  setWiringFrom: Dispatch<SetStateAction<WiringFrom | null>>;
  wiringStartTimeRef: RefObject<number>;
  wireLatest: RefObject<WireLatest>;
  draggingWireJoint: WireJointDrag | null;
  setDraggingWireJoint: Dispatch<SetStateAction<WireJointDrag | null>>;
  draggingWireJointRef: RefObject<WireJointDrag | null>;
  segmentDragStartRef: RefObject<SegmentDragStart | null>;
  wireDrawCacheRef: RefObject<WireDrawCache>;
  wireGeoCacheRef: RefObject<WireGeoCache>;
  hoveredWireId: string | null;
  setHoveredWireId: Dispatch<SetStateAction<string | null>>;
  selectedWireIds: string[];
  setSelectedWireIds: Dispatch<SetStateAction<string[]>>;
  setSelectedCompIds: Dispatch<SetStateAction<string[]>>;
  mousePos: CanvasPoint;
  panOffset: CanvasPoint;
  zoom: number;
  circuitJunctions: CircuitJunction[];
  errorLabelWireIds: Set<string>;
  findPinById: (pinId: string) => CircuitPin | null;
  getWireStartPt: (wire: CircuitWire) => WirePoint;
  getWireEndPt: (wire: CircuitWire, startPt: WirePoint) => WirePoint;
  getClosestPointOnOrthogonalWire: (p1: CanvasPoint, p2: CanvasPoint, click: CanvasPoint, elbowX?: number, waypoints?: CanvasPoint[]) => WirePoint;
  handleDeleteSelected: () => void;
}) {
  return (
    <>
      {(() => {
      const wireStrokes: WireToDraw[] = [];
      const dark = cadTheme === 'dark';
      const wireDrawCache = wireDrawCacheRef.current;
      const wireGeoCache = wireGeoCacheRef.current;
      if (wireDrawCache.size > wires.length || wireGeoCache.size > wires.length) {
        const ids = new Set(wires.map((w) => w.id));
        for (const id of wireDrawCache.keys()) if (!ids.has(id)) wireDrawCache.delete(id);
        for (const id of wireGeoCache.keys()) if (!ids.has(id)) wireGeoCache.delete(id);
      }
      const wireEls = wires.map((wire) => {
        const fromPin = findPinById(wire.fromPinId);
        const toPin = findPinById(wire.toPinId);
        if (!fromPin && !wire.branchPoint && !wire.startPoint) return null;
        if (!toPin && !wire.endPoint) return null;

        // Wire colours (wireLook): only 1-bit wires show 0/1/x levels; the tooltip below tells the value
        const wireWidth = wire.width ?? 1;
        const isMulti = wireWidth > 1;
        const isWidthErr = !!wire.widthError;
        const isHigh = !isMulti && !isWidthErr && wire.value === 1;
        const isError = !isWidthErr && (wire.hasConflict || wire.value === 'E');
        const isSelected = selectedWireIds.includes(wire.id);

        // The wire's shape, kept while what it is made of stays the same (a running clock changes values only)
        const fx = fromPin?.x, fy = fromPin?.y, tx = toPin?.x, ty = toPin?.y;
        let geo = wireGeoCache.get(wire.id);
        if (
          !geo ||
          geo.startPoint !== wire.startPoint || geo.branchPoint !== wire.branchPoint || geo.endPoint !== wire.endPoint ||
          geo.waypoints !== wire.waypoints || geo.elbowX !== wire.elbowX ||
          geo.fx !== fx || geo.fy !== fy || geo.tx !== tx || geo.ty !== ty
        ) {
          const startPt = getWireStartPt(wire);
          const endPt = getWireEndPt(wire, startPt);
          const segs = getWireOrthogonalSegments(wire, startPt, endPt);
          let pathD = segmentsToSvgPath(segs);
          if (
            fromPin &&
            snapTo10(fromPin.x) === startPt.x &&
            snapTo10(fromPin.y) === startPt.y &&
            (fromPin.x !== startPt.x || fromPin.y !== startPt.y)
          ) {
            pathD = `M ${fromPin.x},${fromPin.y} L ${startPt.x},${startPt.y} ${pathD}`;
          }
          if (
            toPin &&
            snapTo10(toPin.x) === endPt.x &&
            snapTo10(toPin.y) === endPt.y &&
            (toPin.x !== endPt.x || toPin.y !== endPt.y)
          ) {
            pathD = `${pathD} L ${toPin.x},${toPin.y}`;
          }
          geo = {
            startPoint: wire.startPoint, branchPoint: wire.branchPoint, endPoint: wire.endPoint,
            waypoints: wire.waypoints, elbowX: wire.elbowX, fx, fy, tx, ty, startPt, endPt, pathD,
          };
          wireGeoCache.set(wire.id, geo);
        }
        const { startPt, endPt, pathD } = geo;

        const defaultMidX = snapTo10((startPt.x + endPt.x) / 2);
        const effectiveMidX = wire.elbowX !== undefined ? snapTo10(wire.elbowX) : defaultMidX;
        const midX = effectiveMidX;
        const midY = snapTo10((startPt.y + endPt.y) / 2);
        const look = wireLook(wire, isSelected, dark);
        if (!wiresAsSvg) wireStrokes.push({ d: pathD, look });
        // The wire's SVG (hit path, error labels) is kept while what it shows stays the same: its look is on
        // the wire layer, so a running clock that only changes values leaves it alone. Selected, hovered, while
        // wiring or for the picture export it is drawn anew (handles, tooltip, values, look paths)
        // (its shape is the geo object; the rest is compared field by field, no key string is built a frame)
        const keepable = !(wiresAsSvg || isSelected || hoveredWireId === wire.id || wiringFrom);
        const widthsShown = isWidthErr ? (wire.widthList ?? []).join('/') : '';
        const conflict = !!wire.hasConflict;
        const labelled = errorLabelWireIds.has(wire.id);
        const keptWire = keepable ? wireDrawCache.get(wire.id) : undefined;
        if (
          keptWire &&
          keptWire.geo === geo &&
          keptWire.fromCompId === wire.fromCompId &&
          keptWire.fromPinId === wire.fromPinId &&
          keptWire.widths === widthsShown &&
          keptWire.conflict === conflict &&
          keptWire.labelled === labelled &&
          keptWire.language === i18n.language
        )
          return keptWire.el;
        const isStraightHoriz = startPt.y === endPt.y && (!wire.waypoints || wire.waypoints.length === 0);
        const isStraightVert = startPt.x === endPt.x && (!wire.waypoints || wire.waypoints.length === 0);

        const wireEl = (
          <g
            key={wire.id}
            onMouseEnter={() => setHoveredWireId(wire.id)}
            onMouseLeave={() => setHoveredWireId(null)}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();

              const latest = wireLatest.current;
              const clickCoords = latest.getCanvasCoords(e);
              const tap = getClosestPointOnOrthogonalWire(startPt, endPt, clickCoords, effectiveMidX, wire.waypoints);

              // If user is already drawing a wire and clicks on this wire, finish the wire here!
              if (latest.wiringFrom) {
                latest.finishWireAtPoint(tap);
                return;
              }

              // Wiring tool behaviour:
              // Pressing and dragging from ANY point on ANY wire (interior or endpoint, selected or unselected)
              // starts drawing a new wire (or shortening if dragged inward from an endpoint).
              // If the user releases without dragging, handleCanvasMouseUp selects this wire!
              wiringStartTimeRef.current = Date.now();
              setWiringFrom({
                compId: wire.fromCompId,
                pinId: wire.fromPinId,
                pinType: 'output',
                x: tap.x,
                y: tap.y,
                direction: DIR_NONE,
                hasDragged: false,
                clickedWireId: wire.id,
                branchPoint: tap,
                sourceWireId: wire.id,
              });
            }}
            onMouseUp={(e) => {
              const { wiringFrom, getCanvasCoords, finishWireAtPoint } = wireLatest.current;
              if (wiringFrom) {
                e.stopPropagation();
                const upCoords = getCanvasCoords(e);
                const tap = getClosestPointOnOrthogonalWire(startPt, endPt, upCoords, effectiveMidX, wire.waypoints);
                const wStart = snapPt10({ x: wiringFrom.x, y: wiringFrom.y });
                if (wStart.x !== tap.x || wStart.y !== tap.y || wiringFrom.hasDragged) {
                  finishWireAtPoint(tap);
                } else if (wiringFrom.clickedWireId) {
                  const wId = wiringFrom.clickedWireId;
                  if (e.shiftKey) {
                    setSelectedWireIds((prev) =>
                      prev.includes(wId) ? prev.filter((id) => id !== wId) : [...prev, wId]
                    );
                  } else {
                    setSelectedWireIds([wId]);
                    setSelectedCompIds([]);
                  }
                  setWiringFrom(null);
                }
              }
            }}
            className="cursor-crosshair group"
          >
            {/* Thick hover/click hitbox along the wire */}
            <path
              d={pathD}
              fill="none"
              stroke="rgba(0,0,0,0.001)"
              strokeWidth={18}
              strokeLinecap="round"
              pointerEvents="stroke"
            />
            {/* Halo, glow and visible stroke: on the wire layer, as SVG for the picture export */}
            {wiresAsSvg && <WireLookPaths d={pathD} look={look} />}

            {/* Width mismatch label ("Incompatible widths"), once per wire group */}
            {isWidthErr && errorLabelWireIds.has(wire.id) && (() => {
              const label = tc('overlay.widthMismatch', { widths: (wire.widthList ?? []).join(' / ') });
              const w = label.length * 5.6 + 16;
              return (
                <g transform={`translate(${midX}, ${midY})`} className="pointer-events-none select-none">
                  <rect
                    x={-w / 2}
                    y={-10}
                    width={w}
                    height={20}
                    rx={6}
                    fill="#ff7b00"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                    filter="drop-shadow(0 2px 4px rgba(0,0,0,0.35))"
                  />
                  <text x={0} y={3.5} textAnchor="middle" fill="#ffffff" fontSize={9.5} fontWeight="bold" fontFamily="monospace">
                    {label}
                  </text>
                </g>
              );
            })()}

            {/* Contention Warning Badge */}
            {wire.hasConflict && errorLabelWireIds.has(wire.id) && (
              <g transform={`translate(${midX}, ${midY})`} className="pointer-events-none">
                <rect
                  x={-46}
                  y={-12}
                  width={92}
                  height={24}
                  rx={6}
                  fill="#dc2626"
                  stroke="#ffffff"
                  strokeWidth={1.5}
                  filter="drop-shadow(0 2px 4px rgba(0,0,0,0.35))"
                />
                <text
                  x={0}
                  y={4}
                  fill="#ffffff"
                  fontSize={9.5}
                  fontWeight="bold"
                  textAnchor="middle"
                  className="select-none font-mono"
                >
                  {tc('overlay.conflict')}
                </text>
              </g>
            )}

            {/* Hover snap dot: subtle 4px preview showing the exact 10px grid point on the wire */}
            {hoveredWireId === wire.id && !draggingWireJoint && (() => {
              const tap = getClosestPointOnOrthogonalWire(startPt, endPt, mousePos, effectiveMidX, wire.waypoints);
              return (
                <circle
                  cx={tap.x}
                  cy={tap.y}
                  r={4}
                  fill="#3b82f6"
                  stroke="#ffffff"
                  strokeWidth={1.5}
                  className="pointer-events-none"
                />
              );
            })()}

            {/* Selected Wire Handles: Endpoint squares + Orthogonal segment drag handle */}
            {isSelected && !wiringFrom && (
              <g>
                <rect
                  x={startPt.x - 4}
                  y={startPt.y - 4}
                  width={8}
                  height={8}
                  fill="#ffffff"
                  stroke="#2563eb"
                  strokeWidth={2}
                  className="pointer-events-none"
                />
                <rect
                  x={endPt.x - 4}
                  y={endPt.y - 4}
                  width={8}
                  height={8}
                  fill="#ffffff"
                  stroke="#2563eb"
                  strokeWidth={2}
                  className="pointer-events-none"
                />
                {/* Midpoint handle to slide segment orthogonally */}
                <g
                  transform={`translate(${midX}, ${midY})`}
                  className={isStraightHoriz ? 'cursor-ns-resize' : isStraightVert ? 'cursor-ew-resize' : 'cursor-move'}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    segmentDragStartRef.current = { components, wires, didMove: false };
                    draggingWireJointRef.current = { wireId: wire.id, type: 'segment' };
                    setDraggingWireJoint({ wireId: wire.id, type: 'segment' });
                  }}
                >
                  <circle cx={0} cy={0} r={12} fill="transparent" />
                  <circle
                    cx={0}
                    cy={0}
                    r={5.5}
                    fill="#2563eb"
                    stroke="#ffffff"
                    strokeWidth={1.8}
                  />
                  <title>{tc('overlay.moveSegment')}</title>
                </g>
              </g>
            )}

            {/* Selected Wire: Compact Floating Action Pill (Delete) */}
            {isSelected && selectedWireIds.length === 1 && !wiringFrom && !draggingWireJoint && !draggingWireJointRef.current && (
              <g
                transform={`translate(${midX}, ${midY < 55 ? midY + 28 : midY - 28})`}
                className="select-none"
                onMouseDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                }}
                onMouseUp={(e) => {
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                }}
              >
                <rect
                  x={-15}
                  y={-13}
                  width={30}
                  height={26}
                  rx={13}
                  fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'}
                  stroke={cadTheme === 'dark' ? '#334155' : '#cbd5e1'}
                  strokeWidth={1.5}
                  filter="drop-shadow(0 4px 8px rgba(0,0,0,0.25))"
                />
                {/* Delete Wire Segment */}
                <g
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                  }}
                  onMouseUp={(e) => {
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteSelected();
                  }}
                  className="cursor-pointer group/del"
                >
                  <circle cx={0} cy={0} r={9} fill="#ef4444" className="group-hover/del:opacity-80 transition-opacity" />
                  <path d="M -3,-3 L 3,3 M 3,-3 L -3,3" stroke="#ffffff" strokeWidth={1.8} strokeLinecap="round" />
                  <title>{tc('overlay.deleteSegment')}</title>
                </g>
              </g>
            )}

            {/* Floating Live Signal Tooltip on Hover */}
            {hoveredWireId === wire.id && !isSelected && !wire.hasConflict && !isWidthErr && (() => {
              let tip: string;
              if (isMulti && wire.bits) {
                const n = bitsToNumber(wire.bits);
                tip = `${wireWidth} bit · ${bitsToString(wire.bits)}`;
                if (n !== undefined) tip += ` = 0x${n.toString(16).toUpperCase().padStart(Math.ceil(wireWidth / 4), '0')}`;
              } else {
                const v = wire.value;
                tip = `1 bit · ${v === 1 ? '1 (HIGH)' : v === 0 ? '0 (LOW)' : v === 'E' ? tc('overlay.bitError') : tc('overlay.bitUndefined')}`;
              }
              const w = tip.length * 4.9 + 30;
              return (
                <g transform={`translate(${midX}, ${midY - 16})`} className="pointer-events-none select-none">
                  <rect
                    x={-w / 2}
                    y={-10}
                    width={w}
                    height={20}
                    rx={5}
                    fill="#0f172a"
                    stroke="#334155"
                    strokeWidth={1}
                    filter="drop-shadow(0 2px 4px rgba(0,0,0,0.35))"
                  />
                  <circle cx={-w / 2 + 10} cy={0} r={3} fill={isError ? '#ef4444' : isHigh ? '#22c55e' : '#94a3b8'} />
                  <text x={6} y={3.5} textAnchor="middle" fill="#ffffff" fontSize={8} fontWeight="bold" fontFamily="monospace">
                    {tip}
                  </text>
                </g>
              );
            })()}
          </g>
        );
        if (keepable)
          wireDrawCache.set(wire.id, {
            geo, fromCompId: wire.fromCompId, fromPinId: wire.fromPinId, widths: widthsShown, conflict, labelled,
            language: i18n.language, el: wireEl,
          });
        return wireEl;
      });
      return (
        <>
          {!wiresAsSvg && <WireCanvas wires={wireStrokes} junctions={circuitJunctions} dark={dark} pan={panOffset} zoom={zoom} />}
          {wireEls}
          {/* Dynamic solder dots (strictly rendered at locations with >= 3 wire endpoints) */}
          {wiresAsSvg &&
            circuitJunctions.map((j, idx) => {
              const jl = junctionLook(j, dark);
              return (
                <g key={`dynamic_junc_${j.x}_${j.y}_${idx}`} className="pointer-events-none">
                  <circle cx={j.x} cy={j.y} r={jl.r} fill={jl.fill} stroke={jl.ring} strokeWidth={1.5} />
                </g>
              );
            })}
        </>
      );
      })()}
    </>
  );
}

// The wire being drawn, from its pin to the pointer: the direction-locked L-bend preview
export function WiringPreview({ cadTheme, components, wires, wiringFrom, mousePos }: {
  cadTheme: 'light' | 'dark';
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  wiringFrom: WiringFrom | null;
  mousePos: CanvasPoint;
}) {
  return (
    <>
      {wiringFrom && (() => {
        const p0 = snapPt10({ x: wiringFrom.x, y: wiringFrom.y });
        const p1 = snapPt10(mousePos);
        if (p0.x === p1.x && p0.y === p1.y) return null;

        const dir = computeWireDirection(p0, p1, wiringFrom.direction || DIR_NONE);
        const segs = getWiringToolSegments(p0, p1, dir, components, wires);
        if (segs.length === 0) return null;

        let previewPath = `M ${segs[0].e0.x},${segs[0].e0.y}`;
        for (const seg of segs) {
          previewPath += ` L ${seg.e1.x},${seg.e1.y}`;
        }

        return (
          <g className="pointer-events-none">
            {/* Glow Underlay */}
            <path
              d={previewPath}
              fill="none"
              stroke={cadTheme === 'dark' ? '#0284c7' : '#93c5fd'}
              strokeWidth={6}
              strokeOpacity={0.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Main Active Cable */}
            <path
              d={previewPath}
              fill="none"
              stroke={cadTheme === 'dark' ? '#38bdf8' : '#2563eb'}
              strokeWidth={3}
              strokeDasharray="6,4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Start & End Snap Dots */}
            <circle
              cx={p0.x}
              cy={p0.y}
              r={4}
              fill={cadTheme === 'dark' ? '#38bdf8' : '#2563eb'}
            />
            <circle
              cx={p1.x}
              cy={p1.y}
              r={5}
              fill="none"
              stroke={cadTheme === 'dark' ? '#38bdf8' : '#2563eb'}
              strokeWidth={2}
            />
          </g>
        );
      })()}
    </>
  );
}

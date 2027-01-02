import type { Dispatch, SetStateAction } from 'react';
import { tc } from '../canvasText';
import type { CircuitAnnotation } from '../../types/circuit';
import type { AnnotationEdit } from './canvasTypes';

/** Colours of a note or a frame: border, body, header and text */
const ANNOTATION_COLORS = {
  blue: { border: '#3b82f6', bg: '#eff6ff', header: '#2563eb', text: '#1e40af' },
  emerald: { border: '#10b981', bg: '#ecfdf5', header: '#059669', text: '#065f46' },
  amber: { border: '#f59e0b', bg: '#fffbeb', header: '#d97706', text: '#92400e' },
  purple: { border: '#a855f7', bg: '#faf5ff', header: '#7c3aed', text: '#5b21b6' },
  rose: { border: '#f43f5e', bg: '#fff1f2', header: '#e11d48', text: '#9f1239' },
  slate: { border: '#64748b', bg: '#f8fafc', header: '#475569', text: '#1e293b' },
};
const annotationColors = (color: CircuitAnnotation['color']) => ANNOTATION_COLORS[color || 'blue'];

// The notes and frames under the wires and the parts: their bodies, titles and texts, with the inline editor
export function AnnotationLayer({ annotations, selectedAnnotationId, setSelectedAnnotationId, setSelectedCompIds, setSelectedWireIds, editingAnnotation, setEditingAnnotation, startAnnotationEdit, commitAnnotationEdit, handleAnnotationEditKey, handleAnnotationMouseDown }: {
  annotations: CircuitAnnotation[];
  selectedAnnotationId: string | null;
  setSelectedAnnotationId: Dispatch<SetStateAction<string | null>>;
  setSelectedCompIds: Dispatch<SetStateAction<string[]>>;
  setSelectedWireIds: Dispatch<SetStateAction<string[]>>;
  editingAnnotation: AnnotationEdit | null;
  setEditingAnnotation: Dispatch<SetStateAction<AnnotationEdit | null>>;
  startAnnotationEdit: (e: React.MouseEvent, ann: CircuitAnnotation, field: 'title' | 'text') => void;
  commitAnnotationEdit: () => void;
  handleAnnotationEditKey: (e: React.KeyboardEvent) => void;
  handleAnnotationMouseDown: (e: React.MouseEvent, ann: CircuitAnnotation, mode: 'move' | 'resize') => void;
}) {
  return (
    <>
      {annotations.map((ann) => {
        const isSelected = selectedAnnotationId === ann.id;
        const isFrame = ann.type === 'frame';

        const colors = annotationColors(ann.color);

        return (
          <g
            key={ann.id}
            onMouseDown={(e) => handleAnnotationMouseDown(e, ann, 'move')}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedAnnotationId(ann.id);
              setSelectedCompIds([]);
              setSelectedWireIds([]);
            }}
            className="cursor-move group"
          >
            {isFrame ? (
              <>
                {/* Bounding Box Frame */}
                <rect
                  x={ann.x}
                  y={ann.y}
                  width={ann.width}
                  height={ann.height}
                  rx={14}
                  fill={colors.bg}
                  fillOpacity={0.4}
                  stroke={colors.border}
                  strokeWidth={isSelected ? 2.5 : 1.5}
                  strokeDasharray={isSelected ? undefined : '6,4'}
                />
                {/* Header Badge */}
                <rect
                  x={ann.x}
                  y={ann.y}
                  width={Math.max(120, ann.title.length * 8 + 36)}
                  height={26}
                  rx={8}
                  fill={colors.header}
                />
                <text
                  x={ann.x + 12}
                  y={ann.y + 17}
                  fill="#ffffff"
                  fontSize={11}
                  fontWeight="bold"
                  fontFamily="sans-serif"
                  className="select-none"
                  onDoubleClick={(e) => startAnnotationEdit(e, ann, 'title')}
                >
                  {ann.title}
                </text>
              </>
            ) : (
              <>
                {/* Sticky Note Card */}
                <rect
                  x={ann.x}
                  y={ann.y}
                  width={ann.width}
                  height={ann.height}
                  rx={10}
                  fill={colors.bg}
                  stroke={colors.border}
                  strokeWidth={isSelected ? 2 : 1}
                  filter="drop-shadow(0 4px 6px rgba(0,0,0,0.06))"
                />
                <rect
                  x={ann.x}
                  y={ann.y}
                  width={ann.width}
                  height={22}
                  rx={10}
                  fill={colors.header}
                />
                <text
                  x={ann.x + 10}
                  y={ann.y + 15}
                  fill="#ffffff"
                  fontSize={10.5}
                  fontWeight="bold"
                  fontFamily="sans-serif"
                  className="select-none"
                  onDoubleClick={(e) => startAnnotationEdit(e, ann, 'title')}
                >
                  📌 {ann.title}
                </text>
                {/* Body: wrapped multi-line text; double-click to edit */}
                <foreignObject x={ann.x + 8} y={ann.y + 28} width={Math.max(0, ann.width - 16)} height={Math.max(0, ann.height - 34)}>
                  {editingAnnotation?.id === ann.id && editingAnnotation.field === 'text' ? (
                    <textarea
                      autoFocus
                      value={editingAnnotation.draft}
                      onChange={(e) => setEditingAnnotation({ ...editingAnnotation, draft: e.target.value })}
                      onBlur={commitAnnotationEdit}
                      onKeyDown={handleAnnotationEditKey}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      placeholder={tc('overlay.notePlaceholder')}
                      style={{ width: '100%', height: '100%', resize: 'none', fontSize: 11, fontFamily: 'sans-serif', color: colors.text, background: '#ffffff', border: `1px solid ${colors.border}`, borderRadius: 6, padding: 4, outline: 'none', boxSizing: 'border-box' }}
                    />
                  ) : (
                    <div
                      onDoubleClick={(e) => startAnnotationEdit(e, ann, 'text')}
                      className="select-none"
                      style={{ width: '100%', height: '100%', overflow: 'hidden', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 11, lineHeight: 1.35, fontFamily: 'sans-serif', color: ann.text ? colors.text : '#94a3b8', fontStyle: ann.text ? 'normal' : 'italic' }}
                    >
                      {ann.text || tc('overlay.noteEmpty')}
                    </div>
                  )}
                </foreignObject>
              </>
            )}

            {editingAnnotation?.id === ann.id && editingAnnotation.field === 'title' && (
              <foreignObject x={ann.x + 4} y={ann.y + 2} width={Math.max(80, ann.width - 36)} height={22}>
                <input
                  autoFocus
                  value={editingAnnotation.draft}
                  onChange={(e) => setEditingAnnotation({ ...editingAnnotation, draft: e.target.value })}
                  onBlur={commitAnnotationEdit}
                  onKeyDown={handleAnnotationEditKey}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  style={{ width: '100%', height: '100%', fontSize: 11, fontWeight: 'bold', fontFamily: 'sans-serif', color: colors.text, background: '#ffffff', border: `1px solid ${colors.border}`, borderRadius: 6, padding: '0 6px', outline: 'none', boxSizing: 'border-box' }}
                />
              </foreignObject>
            )}
          </g>
        );
      })}
    </>
  );
}

// The selected note's or frame's controls (delete bubble, colour swatches, resize handle), drawn above the wires and the parts
export function AnnotationControls({ annotations, selectedAnnotationId, handleDeleteAnnotation, setAnnotationColor, handleAnnotationMouseDown }: {
  annotations: CircuitAnnotation[];
  selectedAnnotationId: string | null;
  handleDeleteAnnotation: (id: string) => void;
  setAnnotationColor: (id: string, color: CircuitAnnotation['color']) => void;
  handleAnnotationMouseDown: (e: React.MouseEvent, ann: CircuitAnnotation, mode: 'move' | 'resize') => void;
}) {
  return (
    <>
      {annotations.map((ann) => {
        const isSelected = selectedAnnotationId === ann.id;
        const colors = annotationColors(ann.color);
        return (
          <g key={ann.id} data-annotation-controls={ann.id}>
            {isSelected && (
              <g data-export-skip="">
                {/* Resize handle (bottom-right corner) */}
                <rect
                  x={ann.x + ann.width - 10}
                  y={ann.y + ann.height - 10}
                  width={12}
                  height={12}
                  rx={3}
                  fill="#ffffff"
                  stroke={colors.border}
                  strokeWidth={1.5}
                  style={{ cursor: 'nwse-resize' }}
                  onMouseDown={(e) => handleAnnotationMouseDown(e, ann, 'resize')}
                />
                {/* Colour swatches above the box */}
                {(['blue', 'emerald', 'amber', 'purple', 'rose', 'slate'] as const).map((c, i) => (
                  <circle
                    key={c}
                    cx={ann.x + 8 + i * 18}
                    cy={ann.y - 12}
                    r={6.5}
                    fill={{ blue: '#3b82f6', emerald: '#10b981', amber: '#f59e0b', purple: '#a855f7', rose: '#f43f5e', slate: '#64748b' }[c]}
                    stroke={ann.color === c ? '#0f172a' : '#ffffff'}
                    strokeWidth={ann.color === c ? 2 : 1.5}
                    style={{ cursor: 'pointer' }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setAnnotationColor(ann.id, c);
                    }}
                  >
                    <title>{tc('overlay.color')}</title>
                  </circle>
                ))}
              </g>
            )}

            {/* Delete Bubble: Always visible for easy one-click removal */}
            <g
              data-export-skip=""
              transform={`translate(${ann.x + ann.width - 14}, ${ann.y + 13})`}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handleDeleteAnnotation(ann.id);
              }}
              className="cursor-pointer hover:scale-110 transition-transform"
              data-annotation-delete={ann.id}
            >
              <circle cx={0} cy={0} r={11} fill="#ef4444" stroke="#ffffff" strokeWidth={1.5} />
              <path d="M -3.5,-3.5 L 3.5,3.5 M 3.5,-3.5 L -3.5,3.5" stroke="#ffffff" strokeWidth={1.8} strokeLinecap="round" />
            </g>
          </g>
        );
      })}
    </>
  );
}

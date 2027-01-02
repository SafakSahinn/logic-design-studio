import { useMemo } from 'react';
import { Workflow, X } from 'lucide-react';
import { tc } from '../canvasText';
import { FSM_PRESETS, synthesizeFSM, validateFSM, type FSMState, type FSMTransition } from '../../utils/fsmSynthesizer';

// The FSM synthesizer window: a Mealy machine of up to four states with one input X and one output Z, from a preset or edited in its state and transition tables, with its live D1 / D0 / Z equations. The machine stays in the simulator, which draws it on the canvas.
export function FsmDialog({ fsmStates, setFsmStates, fsmTransitions, setFsmTransitions, fsmSelectedPreset, setFsmSelectedPreset, handleSynthesizeFSM, showToast, onClose }: {
  fsmStates: FSMState[];
  setFsmStates: (states: FSMState[]) => void;
  fsmTransitions: FSMTransition[];
  setFsmTransitions: (transitions: FSMTransition[]) => void;
  fsmSelectedPreset: string;
  setFsmSelectedPreset: (presetId: string) => void;
  handleSynthesizeFSM: () => void;
  showToast: (msg: string) => void;
  onClose: () => void;
}) {
  // Live excitation / output equations for the FSM dialog (K-map variables A, B, C are Q1, Q0, X)
  // Not memoized: the message is read in the current UI language, and the check is tiny (at most 4 states)
  const fsmProblem = validateFSM(fsmStates, fsmTransitions);
  const fsmEquations = useMemo(() => {
    try {
      const res = synthesizeFSM(fsmStates, fsmTransitions);
      const named = (e: string) => e.replace(/A/g, 'Q1').replace(/B/g, 'Q0').replace(/C/g, 'X');
      return { d1: named(res.d1Expression), d0: named(res.d0Expression), z: named(res.zExpression) };
    } catch {
      return null;
    }
  }, [fsmStates, fsmTransitions]);

  // FSM table editing: any change turns the loaded preset into a custom machine
  const handleFsmAddState = () => {
    const code = ['00', '01', '10', '11'].find((c) => !fsmStates.some((s) => s.code === c));
    if (!code) return;
    let n = fsmStates.length;
    while (fsmStates.some((s) => s.id === `s${n}`)) n++;
    const id = `s${n}`;
    setFsmStates([...fsmStates, { id, name: `S${n}`, code }]);
    // A new state waits in place until told otherwise
    setFsmTransitions([
      ...fsmTransitions,
      { id: `${id}_x0`, fromStateId: id, toStateId: id, inputX: 0, outputZ: 0 },
      { id: `${id}_x1`, fromStateId: id, toStateId: id, inputX: 1, outputZ: 0 },
    ]);
    setFsmSelectedPreset('custom');
  };

  const handleFsmRemoveState = (stateId: string) => {
    if (fsmStates.length <= 1) return;
    const rest = fsmStates.filter((s) => s.id !== stateId);
    setFsmStates(rest);
    // Transitions into the removed state now go to the first remaining one
    setFsmTransitions(
      fsmTransitions
        .filter((t) => t.fromStateId !== stateId)
        .map((t) => (t.toStateId === stateId ? { ...t, toStateId: rest[0].id } : t))
    );
    setFsmSelectedPreset('custom');
  };

  const handleFsmEditState = (stateId: string, patch: Partial<Pick<FSMState, 'name' | 'code'>>) => {
    setFsmStates(fsmStates.map((s) => (s.id === stateId ? { ...s, ...patch } : s)));
    setFsmSelectedPreset('custom');
  };

  const handleFsmEditTransition = (
    fromStateId: string,
    inputX: 0 | 1,
    patch: Partial<Pick<FSMTransition, 'toStateId' | 'outputZ'>>
  ) => {
    const existing = fsmTransitions.find((t) => t.fromStateId === fromStateId && t.inputX === inputX);
    if (existing) {
      setFsmTransitions(fsmTransitions.map((t) => (t === existing ? { ...t, ...patch } : t)));
    } else {
      setFsmTransitions([
        ...fsmTransitions,
        { id: `${fromStateId}_x${inputX}`, fromStateId, toStateId: fsmStates[0].id, inputX, outputZ: 0, ...patch },
      ]);
    }
    setFsmSelectedPreset('custom');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-pink-50 to-rose-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-pink-600 text-white rounded-2xl shadow-xs">
              <Workflow className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-900 text-base">
                {tc('fsm.title')}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {tc('fsm.subtitle')}
              </p>
            </div>
          </div>
          <button
            onClick={() => onClose()}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          {/* Presets */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700">{tc('fsm.presets')}</label>
            <div className="flex gap-2 flex-wrap">
              {FSM_PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setFsmSelectedPreset(p.id);
                    setFsmStates(p.states.map((st) => ({ ...st })));
                    setFsmTransitions(p.transitions.map((t) => ({ ...t })));
                    showToast(tc('fsm.presetLoaded', { name: p.name }));
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                    fsmSelectedPreset === p.id
                      ? 'bg-pink-600 text-white border-pink-700 shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border-slate-300'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          {fsmSelectedPreset !== 'custom' && (
            <p className="text-[11px] text-slate-500 -mt-2">
              {FSM_PRESETS.find((p) => p.id === fsmSelectedPreset)?.description}
            </p>
          )}

          {/* States and Transitions Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* States Table */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">{tc('fsm.states')}</span>
                <button
                  onClick={handleFsmAddState}
                  disabled={fsmStates.length >= 4}
                  className="px-2 py-0.5 rounded-lg text-[11px] font-bold border border-pink-300 text-pink-700 bg-pink-50 hover:bg-pink-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  title={fsmStates.length >= 4 ? tc('fsm.maxStates') : tc('fsm.addStateTip')}
                >
                  {tc('fsm.addState')}
                </button>
              </div>
              <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-inner max-h-48 overflow-y-auto">
                <table className="w-full text-xs font-mono">
                  <thead className="bg-slate-100 text-slate-600 text-[10.5px]">
                    <tr>
                      <th className="p-2 text-left">{tc('fsm.colState')}</th>
                      <th className="p-2 text-center">{tc('fsm.colCode')}</th>
                      <th className="p-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fsmStates.map((s) => (
                      <tr key={s.id} className="hover:bg-pink-50/30">
                        <td className="p-1.5">
                          <input
                            value={s.name}
                            onChange={(e) => handleFsmEditState(s.id, { name: e.target.value })}
                            className="w-full px-1.5 py-0.5 rounded border border-slate-200 font-bold text-slate-800 bg-white focus:outline-none focus:border-pink-400"
                          />
                        </td>
                        <td className="p-1.5 text-center">
                          <select
                            value={s.code}
                            onChange={(e) => handleFsmEditState(s.id, { code: e.target.value })}
                            className="px-1 py-0.5 bg-pink-100 text-pink-800 rounded font-black border border-pink-200 cursor-pointer"
                          >
                            {['00', '01', '10', '11']
                              .filter((c) => c === s.code || !fsmStates.some((o) => o.code === c))
                              .map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                          </select>
                        </td>
                        <td className="p-1.5 text-center">
                          <button
                            onClick={() => handleFsmRemoveState(s.id)}
                            disabled={fsmStates.length <= 1}
                            className="p-0.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                            title={tc('fsm.removeState')}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[10.5px] text-slate-500 leading-snug">
                {tc('fsm.resetNote', { name: fsmStates[0]?.name ?? '' })}
              </p>
            </div>

            {/* Transitions Table: one row per state and input value */}
            <div className="space-y-1.5">
              <span className="text-xs font-bold text-slate-700 block">
                {tc('fsm.transitions')}
              </span>
              <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-inner max-h-48 overflow-y-auto">
                <table className="w-full text-xs font-mono">
                  <thead className="bg-slate-100 text-slate-600 text-[10.5px]">
                    <tr>
                      <th className="p-2 text-center">{tc('fsm.colCurrent')}</th>
                      <th className="p-2 text-center">X</th>
                      <th className="p-2 text-center">{tc('fsm.colNext')}</th>
                      <th className="p-2 text-center">Z</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fsmStates.flatMap((s) =>
                      ([0, 1] as const).map((x) => {
                        const t = fsmTransitions.find((tr) => tr.fromStateId === s.id && tr.inputX === x);
                        const toId = t && fsmStates.some((o) => o.id === t.toStateId) ? t.toStateId : fsmStates[0].id;
                        return (
                          <tr key={`${s.id}_${x}`} className="hover:bg-pink-50/30">
                            <td className="p-1.5 text-center font-bold text-slate-700">{s.code}</td>
                            <td className="p-1.5 text-center text-pink-700 font-bold">{x}</td>
                            <td className="p-1.5 text-center">
                              <select
                                value={toId}
                                onChange={(e) => handleFsmEditTransition(s.id, x, { toStateId: e.target.value })}
                                className="px-1 py-0.5 rounded border border-slate-200 font-bold text-slate-800 bg-white cursor-pointer max-w-[7.5rem]"
                              >
                                {fsmStates.map((o) => (
                                  <option key={o.id} value={o.id}>
                                    {o.code} {o.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-1.5 text-center">
                              <button
                                onClick={() => handleFsmEditTransition(s.id, x, { outputZ: t?.outputZ === 1 ? 0 : 1 })}
                                className={`w-7 py-0.5 rounded font-bold border cursor-pointer ${
                                  t?.outputZ === 1
                                    ? 'bg-emerald-100 text-emerald-700 border-emerald-300'
                                    : 'bg-white text-slate-400 border-slate-200'
                                }`}
                                title={tc('fsm.toggleZ')}
                              >
                                {t?.outputZ === 1 ? 1 : 0}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* FSM Synthesis Formula Preview Card */}
          <div className="p-4 bg-pink-50/70 border border-pink-200 rounded-2xl space-y-1.5">
            <span className="text-[10px] font-bold text-pink-800 uppercase tracking-wider block">
              {tc('fsm.equations')}
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-xs">
              <div className="p-2 bg-white rounded-xl border border-pink-200 text-slate-800">
                <strong className="text-pink-700">D1 =</strong> {fsmEquations ? fsmEquations.d1 : '—'}
              </div>
              <div className="p-2 bg-white rounded-xl border border-pink-200 text-slate-800">
                <strong className="text-pink-700">D0 =</strong> {fsmEquations ? fsmEquations.d0 : '—'}
              </div>
              <div className="p-2 bg-white rounded-xl border border-pink-200 text-slate-800">
                <strong className="text-emerald-700">Z =</strong> {fsmEquations ? fsmEquations.z : '—'}
              </div>
            </div>
            {fsmProblem && <p className="text-[11px] font-bold text-rose-600">⚠ {fsmProblem}</p>}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <span className="text-[11px] text-slate-500">
            {tc('fsm.footer')}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onClose()}
              className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs rounded-xl cursor-pointer transition-colors"
            >
              {tc('dialog.cancel')}
            </button>
            <button
              onClick={handleSynthesizeFSM}
              disabled={!!fsmProblem}
              className="px-5 py-2 disabled:opacity-50 disabled:cursor-not-allowed bg-pink-600 hover:bg-pink-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs flex items-center gap-1.5"
            >
              <Workflow className="w-3.5 h-3.5" />
              <span>{tc('fsm.draw')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Check } from 'lucide-react';
import { tp } from './panelText';

interface StandaloneNumberConverterProps {
  isDark?: boolean;
}

export const StandaloneNumberConverter: React.FC<StandaloneNumberConverterProps> = ({ isDark = false }) => {
  useTranslation(); // re-render on a language change
  const [copied, setCopied] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'baseConverter' | 'twosComplement' | 'ieee754' | 'grayCode'>('baseConverter');

  // Any-base converter state
  const [inputBase, setInputBase] = useState<'10' | '2' | '8' | '16'>('10');
  const [inputValue, setInputValue] = useState<string>('53');

  // Convert input value to an exact integer. Every character must be a digit of the chosen base
  // (parseInt stops at the first bad digit: "102" in base 2 would silently become 2), and BigInt keeps
  // large values exact (Number loses precision above 2^53, the bit operators above 2^31)
  const DIGITS: Record<string, RegExp> = { '2': /^[01]+$/, '8': /^[0-7]+$/, '10': /^[0-9]+$/, '16': /^[0-9a-f]+$/i };
  const parseToDecimal = (val: string, base: string): bigint | null => {
    const clean = val.trim().replace(/[\s_]/g, '');
    if (!clean || !DIGITS[base].test(clean)) return null;
    const prefix = base === '2' ? '0b' : base === '8' ? '0o' : base === '16' ? '0x' : '';
    return BigInt(prefix + clean);
  };

  const decNumber = parseToDecimal(inputValue, inputBase);
  const isValid = decNumber !== null;
  const invalidText = inputValue.trim() ? tp('tools.conv.invalid') : '-';

  const binStr = isValid ? decNumber.toString(2) : invalidText;
  const octStr = isValid ? decNumber.toString(8) : invalidText;
  const decStr = isValid ? decNumber.toString(10) : invalidText;
  const hexStr = isValid ? decNumber.toString(16).toUpperCase() : invalidText;
  const grayStr = isValid ? (decNumber ^ (decNumber >> 1n)).toString(2) : invalidText;

  // Division steps for decimal to binary
  const getDivisionSteps = (n: number) => {
    if (n === 0) return [{ dividend: 0, quotient: 0, remainder: 0 }];
    const steps = [];
    let current = n;
    while (current > 0) {
      const quotient = Math.floor(current / 2);
      const remainder = current % 2;
      steps.push({ dividend: current, quotient, remainder });
      current = quotient;
    }
    return steps;
  };

  const divisionSteps = isValid && decNumber <= 10000n ? getDivisionSteps(Number(decNumber)) : [];

  // 2's Complement State
  const [numA, setNumA] = useState<number>(45);
  const [numB, setNumB] = useState<number>(-19);
  const [bitWidth, setBitWidth] = useState<number>(8);
  const outOfRange = tp('tools.conv.outOfRange');

  const toTwosComplement = (val: number, bits: number): string => {
    const maxVal = Math.pow(2, bits - 1) - 1;
    const minVal = -Math.pow(2, bits - 1);
    if (val > maxVal || val < minVal) return outOfRange;
    let unsigned = val;
    if (val < 0) {
      unsigned = Math.pow(2, bits) + val;
    }
    return unsigned.toString(2).padStart(bits, '0');
  };

  const binA = toTwosComplement(numA, bitWidth);
  const binB = toTwosComplement(numB, bitWidth);
  const sumVal = numA + numB;
  const isOverflow =
    sumVal > Math.pow(2, bitWidth - 1) - 1 ||
    sumVal < -Math.pow(2, bitWidth - 1);
  // On overflow the adder still produces bitWidth bits (the true sum modulo 2^n), show those
  const binSum =
    isOverflow && binA !== outOfRange && binB !== outOfRange
      ? (((sumVal % 2 ** bitWidth) + 2 ** bitWidth) % 2 ** bitWidth).toString(2).padStart(bitWidth, '0')
      : toTwosComplement(sumVal, bitWidth);

  // IEEE 754 Float32 State
  const [floatInput, setFloatInput] = useState<string>('13.625');

  const getIEEE754 = (valStr: string) => {
    const f = parseFloat(valStr);
    if (isNaN(f)) return null;

    const buffer = new ArrayBuffer(4);
    const view = new DataView(buffer);
    view.setFloat32(0, f, false);
    const uint32 = view.getUint32(0, false);
    const bits = uint32.toString(2).padStart(32, '0');

    const sign = bits[0];
    const exponent = bits.slice(1, 9);
    const mantissa = bits.slice(9);
    const expVal = parseInt(exponent, 2);
    const unbiasedExp = expVal - 127;

    return { sign, exponent, mantissa, expVal, unbiasedExp, hex: uint32.toString(16).toUpperCase().padStart(8, '0'), floatVal: f };
  };

  const ieeeData = getIEEE754(floatInput);

  // Theme classes: the converter sits in the app's own tool dialog, in the light or the dark theme
  const th = isDark
    ? {
        muted: 'text-slate-400',
        strong: 'text-slate-100',
        panel: 'bg-slate-950/50 border-slate-800',
        line: 'border-slate-800',
        input: 'bg-slate-950 border-slate-700 text-slate-100 focus:border-blue-500',
        seg: 'bg-slate-950 border-slate-700',
        segOn: 'bg-slate-700 text-white',
        segOff: 'text-slate-400 hover:text-slate-100',
        tab: 'text-slate-400 hover:text-slate-100 border-transparent',
        tabOn: 'text-blue-300 border-blue-400',
        head: 'bg-slate-800/80 text-slate-300',
        row: 'hover:bg-slate-800/60',
        rowLine: 'divide-slate-800',
        accent: 'text-blue-300',
        accentBg: 'bg-blue-500/10',
        chip: 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200',
        copy: 'text-slate-500 hover:text-slate-100 hover:bg-slate-700',
        warn: 'bg-red-950/60 border-red-800 text-red-300',
        hex: 'text-emerald-400',
        gray: 'text-indigo-300',
        sBit: 'text-red-300',
        eBit: 'text-blue-300',
        mBit: 'text-emerald-300',
      }
    : {
        muted: 'text-slate-500',
        strong: 'text-slate-900',
        panel: 'bg-slate-50 border-slate-200',
        line: 'border-slate-200',
        input: 'bg-white border-slate-300 text-slate-900 focus:border-blue-500',
        seg: 'bg-slate-100 border-slate-200',
        segOn: 'bg-white text-blue-700 shadow-xs',
        segOff: 'text-slate-600 hover:text-slate-900',
        tab: 'text-slate-500 hover:text-slate-900 border-transparent',
        tabOn: 'text-blue-700 border-blue-600',
        head: 'bg-slate-100 text-slate-600',
        row: 'hover:bg-slate-50',
        rowLine: 'divide-slate-100',
        accent: 'text-blue-700',
        accentBg: 'bg-blue-50/60',
        chip: 'bg-white hover:bg-blue-50 border-slate-200 text-slate-700',
        copy: 'text-slate-400 hover:text-slate-900 hover:bg-slate-200',
        warn: 'bg-red-50 border-red-200 text-red-700',
        hex: 'text-emerald-700',
        gray: 'text-indigo-700',
        sBit: 'text-red-700',
        eBit: 'text-blue-700',
        mBit: 'text-emerald-800',
      };
  const inputCls = `w-full border rounded-md px-2.5 py-1.5 font-mono text-sm focus:outline-none transition-colors ${th.input}`;
  const labelCls = `text-xs font-medium ${th.muted}`;
  const segBtn = (on: boolean) =>
    `px-2.5 py-1 rounded text-xs font-semibold cursor-pointer transition-colors select-none ${on ? th.segOn : th.segOff}`;

  /** One result row: label, the value in monospace (selectable as a whole) and a copy button */
  const resultRow = (id: string, label: string, value: string, copyable = true, tone = '') => (
    <React.Fragment key={id}>
      <span className={`${labelCls} self-center`}>{label}</span>
      <span data-conv-value={id} className={`font-mono text-sm font-semibold break-all select-all self-center ${tone || th.strong}`}>
        {value}
      </span>
      {copyable ? (
        <button
          type="button"
          title={tp('tools.conv.copy')}
          onClick={() => {
            navigator.clipboard?.writeText(value).catch(() => {});
            setCopied(id);
            window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1200);
          }}
          className={`p-1 rounded cursor-pointer transition-colors self-center ${th.copy}`}
        >
          {copied === id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      ) : (
        <span />
      )}
    </React.Fragment>
  );

  const tableCls = `w-full text-center text-xs font-mono`;
  const thCls = `py-1.5 px-3 font-sans font-semibold`;
  const tdCls = `py-1 px-3`;

  return (
    <div className="space-y-3 text-sm min-h-[33rem]" data-number-converter>
      {/* Tabs */}
      <div className={`flex gap-1 border-b ${th.line}`}>
        {[
          { id: 'baseConverter', label: tp('tools.conv.tabBase') },
          { id: 'twosComplement', label: tp('tools.conv.tabTwos') },
          { id: 'ieee754', label: 'IEEE 754 (Float32)' },
          { id: 'grayCode', label: tp('tools.conv.grayCode') },
        ].map((t) => (
          <button
            key={t.id}
            data-conv-tab={t.id}
            onClick={() => setActiveTab(t.id as typeof activeTab)}
            className={`px-3 py-1.5 -mb-px border-b-2 text-xs font-semibold cursor-pointer transition-colors select-none ${
              activeTab === t.id ? th.tabOn : th.tab
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Any Base Converter */}
      {activeTab === 'baseConverter' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className={labelCls}>{tp('tools.conv.inputBase')}</span>
            <div className={`flex items-center gap-0.5 p-0.5 rounded-md border ${th.seg}`}>
              {[
                { id: '10' as const, label: tp('tools.conv.base10') },
                { id: '2' as const, label: tp('tools.conv.base2') },
                { id: '8' as const, label: tp('tools.conv.base8') },
                { id: '16' as const, label: tp('tools.conv.base16') },
              ].map((b) => (
                <button key={b.id} data-conv-base={b.id} onClick={() => setInputBase(b.id)} className={segBtn(inputBase === b.id)}>
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className={`${labelCls} block`}>{tp('tools.conv.valueLabel', { base: inputBase })}</label>
            <input
              type="text"
              data-conv-input="value"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              className={`${inputCls} text-base`}
              placeholder={tp('tools.conv.example', { sample: inputBase === '2' ? '110101' : inputBase === '16' ? '2AF' : '53' })}
            />
          </div>

          {/* Converted results */}
          <div className={`grid grid-cols-[minmax(9rem,max-content)_1fr_auto] gap-x-3 gap-y-1.5 px-3 py-2 rounded-md border ${th.panel}`}>
            {resultRow('bin', tp('tools.conv.binLabel'), binStr, isValid, isValid ? th.accent : '')}
            {resultRow('oct', tp('tools.conv.octLabel'), octStr, isValid)}
            {resultRow('dec', tp('tools.conv.decLabel'), decStr, isValid)}
            {resultRow('hex', tp('tools.conv.hexLabel'), hexStr, isValid, isValid ? th.hex : '')}
            {resultRow('gray', tp('tools.conv.grayCode'), grayStr, isValid, isValid ? th.gray : '')}
          </div>

          {/* Quick samples */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={labelCls}>{tp('tools.conv.samples')}</span>
            {['5', '25', '53', '167', '255', '687', '1024'].map((s) => (
              <button
                key={s}
                onClick={() => {
                  setInputBase('10');
                  setInputValue(s);
                }}
                className={`px-2 py-0.5 rounded border font-mono text-xs cursor-pointer transition-colors ${th.chip}`}
              >
                {s}₁₀
              </button>
            ))}
          </div>

          {/* Step-by-step division table */}
          {divisionSteps.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className={`text-xs font-bold ${th.strong}`}>{tp('tools.conv.divTitle')}</h4>
                <span className={`text-xs ${th.muted}`}>
                  {tp('tools.conv.divRead')} <strong className={`font-mono ${th.accent}`}>{binStr}₂</strong>
                </span>
              </div>
              <div className={`max-h-56 overflow-y-auto rounded-md border ${th.line}`}>
                <table className={tableCls}>
                  <thead className={`sticky top-0 ${th.head}`}>
                    <tr>
                      <th className={thCls}>{tp('tools.conv.colStep')}</th>
                      <th className={thCls}>{tp('tools.conv.colDividend')}</th>
                      <th className={thCls}>{tp('tools.conv.colOp')}</th>
                      <th className={thCls}>{tp('tools.conv.colQuotient')}</th>
                      <th className={`${thCls} ${th.accent}`}>{tp('tools.conv.colRemainder')}</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${th.rowLine}`}>
                    {divisionSteps.map((st, idx) => (
                      <tr key={idx} className={th.row}>
                        <td className={`${tdCls} font-sans ${th.muted}`}>{idx + 1}</td>
                        <td className={`${tdCls} font-semibold ${th.strong}`}>{st.dividend}</td>
                        <td className={`${tdCls} ${th.muted}`}>{st.dividend} ÷ 2</td>
                        <td className={`${tdCls} ${th.strong}`}>{st.quotient}</td>
                        <td className={`${tdCls} font-bold ${th.accent} ${th.accentBg}`}>{st.remainder}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: 2's Complement */}
      {activeTab === 'twosComplement' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={`text-xs ${th.muted}`}>
              <strong className={th.strong}>{tp('tools.conv.twosTitle')}</strong> · {tp('tools.conv.twosIntro')}
            </p>
            <div className={`flex items-center gap-0.5 p-0.5 rounded-md border ${th.seg}`}>
              {[4, 8, 16].map((b) => (
                <button key={b} data-conv-bits={b} onClick={() => setBitWidth(b)} className={`${segBtn(bitWidth === b)} font-mono`}>
                  {tp('tools.conv.bits', { bits: b })}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {[
              { name: 'A', value: numA, set: setNumA, bin: binA },
              { name: 'B', value: numB, set: setNumB, bin: binB },
            ].map((n) => (
              <div key={n.name} className="space-y-1">
                <label className={`${labelCls} block`}>{tp('tools.conv.numLabel', { name: n.name })}</label>
                <input
                  type="number"
                  data-conv-input={`num${n.name}`}
                  value={n.value}
                  onChange={(e) => n.set(parseInt(e.target.value, 10) || 0)}
                  className={inputCls}
                />
                <span className={`text-xs font-mono font-semibold block ${th.accent}`}>
                  {tp('tools.conv.twosOf', { name: n.name, bits: bitWidth, value: n.bin })}
                </span>
              </div>
            ))}
          </div>

          <div className={`grid grid-cols-[minmax(9rem,max-content)_1fr_auto] gap-x-3 gap-y-1.5 px-3 py-2 rounded-md border ${th.panel}`}>
            {resultRow('op', tp('tools.conv.opLabel'), `${numA} + (${numB}) = ${sumVal}`, false)}
            {resultRow('sum', tp('tools.conv.binSum', { bits: bitWidth }), binSum, true, th.accent)}
          </div>

          {isOverflow && (
            <div className={`px-3 py-2 border rounded-md text-xs font-semibold ${th.warn}`}>
              {tp('tools.conv.overflow', { bits: bitWidth, min: -Math.pow(2, bitWidth - 1), max: Math.pow(2, bitWidth - 1) - 1 })}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: IEEE 754 */}
      {activeTab === 'ieee754' && (
        <div className="space-y-3">
          <p className={`text-xs ${th.muted}`}>
            <strong className={th.strong}>{tp('tools.conv.ieeeTitle')}</strong> · {tp('tools.conv.ieeeIntro')}
          </p>

          <div className="space-y-1">
            <label className={`${labelCls} block`}>{tp('tools.conv.floatLabel')}</label>
            <input
              type="text"
              data-conv-input="float"
              value={floatInput}
              onChange={(e) => setFloatInput(e.target.value)}
              className={`${inputCls} text-base`}
              placeholder={tp('tools.conv.floatPlaceholder')}
            />
          </div>

          {ieeeData && (
            <>
              <div className="space-y-1">
                <span className={`${labelCls} block`}>{tp('tools.conv.layout')}</span>
                <div className="flex gap-1 font-mono text-center">
                  <div className={`w-12 shrink-0 rounded border px-1 py-1 bg-red-500/10 border-red-500/40 ${th.sBit}`}>
                    <div className="text-[10px] font-sans font-bold opacity-80">{tp('tools.conv.sign1')}</div>
                    <div className="font-bold text-sm">{ieeeData.sign}</div>
                  </div>
                  <div className={`w-28 shrink-0 rounded border px-1 py-1 bg-blue-500/10 border-blue-500/40 ${th.eBit}`}>
                    <div className="text-[10px] font-sans font-bold opacity-80">{tp('tools.conv.exp8')}</div>
                    <div className="font-bold text-sm tracking-wider">{ieeeData.exponent}</div>
                  </div>
                  <div className={`flex-1 min-w-0 rounded border px-1 py-1 bg-emerald-500/10 border-emerald-500/40 ${th.mBit}`}>
                    <div className="text-[10px] font-sans font-bold opacity-80">{tp('tools.conv.mant23')}</div>
                    <div className="font-bold text-sm tracking-wider break-all">{ieeeData.mantissa}</div>
                  </div>
                </div>
              </div>

              <div className={`grid grid-cols-[minmax(9rem,max-content)_1fr_auto] gap-x-3 gap-y-1.5 px-3 py-2 rounded-md border ${th.panel}`}>
                {resultRow('sign', tp('tools.conv.signLabel'), ieeeData.sign === '0' ? tp('tools.conv.positive') : tp('tools.conv.negative'), false)}
                {resultRow('exp', tp('tools.conv.expLabel'), `${ieeeData.expVal} - 127 = ${ieeeData.unbiasedExp}`, false)}
                {resultRow('ieeeBits', tp('tools.conv.binLabel'), `${ieeeData.sign} ${ieeeData.exponent} ${ieeeData.mantissa}`, true, th.accent)}
                {resultRow('ieeeHex', tp('tools.conv.hexLabel'), `0x${ieeeData.hex}`)}
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 4: Gray Code */}
      {activeTab === 'grayCode' && (
        <div className="space-y-2">
          <p className={`text-xs ${th.muted}`}>
            <strong className={th.strong}>{tp('tools.conv.grayTitle')}</strong> · {tp('tools.conv.grayIntro')}
          </p>
          <div className={`rounded-md border overflow-hidden ${th.line}`}>
            <table className={tableCls}>
              <thead className={th.head}>
                <tr>
                  <th className={thCls}>{tp('tools.conv.colDec')}</th>
                  <th className={thCls}>{tp('tools.conv.colBin')}</th>
                  <th className={`${thCls} ${th.accent}`}>{tp('tools.conv.grayCode')}</th>
                  <th className={`${thCls} ${th.hex}`}>BCD (8421)</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${th.rowLine}`}>
                {Array.from({ length: 16 }, (_, val) => (
                  <tr key={val} className={th.row}>
                    <td className={`${tdCls} font-sans ${th.muted}`}>{val}</td>
                    <td className={`${tdCls} ${th.strong}`}>{val.toString(2).padStart(4, '0')}</td>
                    <td className={`${tdCls} font-bold ${th.accent} ${th.accentBg}`}>{(val ^ (val >> 1)).toString(2).padStart(4, '0')}</td>
                    <td className={`${tdCls} ${val <= 9 ? th.hex : `font-sans ${th.muted}`}`}>
                      {val <= 9 ? val.toString(2).padStart(4, '0') : tp('tools.conv.bcdInvalid')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

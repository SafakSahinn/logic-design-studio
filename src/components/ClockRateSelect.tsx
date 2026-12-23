// The global clock rate list beside the toolbar's rate buttons (the canvas toolbar and the desktop ribbon): the
// higher list rates, a rate the list does not hold (a preset's own or a typed one) shown selected in its own entry,
// and "Custom…", which turns the list into a field for any rate in the custom range (Hz, kHz or MHz).
import { useEffect, useRef, useState } from 'react';
import { CLOCK_CUSTOM_MAX_HZ, CLOCK_CUSTOM_MIN_HZ, CLOCK_LIST_RATES, CLOCK_RATES, formatHz, parseHz } from '../parts/clock/model';
import { tc } from './canvasText';

const CUSTOM_VALUE = 'custom';
const CURRENT_VALUE = 'current';

interface ClockRateSelectProps {
  clockHz: number;
  setClockHz: (hz: number) => void;
  /** The data attribute the list carries (tests and the web build find it by it) */
  dataName: 'data-web-clock-more' | 'data-toolbar-clock-more';
  /** Classes of the list and the field: highlighted while the rate is one of theirs */
  classFor: (active: boolean) => string;
  /** Opens the field each time it changes (the Simulation menu's "Custom…"); 0 leaves it closed */
  editRequest?: number;
}

export function ClockRateSelect({ clockHz, setClockHz, dataName, classFor, editRequest = 0 }: ClockRateSelectProps) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const isCustom = !CLOCK_RATES.includes(clockHz);

  const open = () => {
    setText(isCustom ? formatHz(clockHz) : '');
    setInvalid(false);
    setEditing(true);
  };
  useEffect(() => {
    if (editRequest > 0) open();
    // Only a new request opens the field, not a rate change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest]);
  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const apply = () => {
    const hz = parseHz(text);
    if (hz === null) {
      setInvalid(true);
      inputRef.current?.focus();
      return;
    }
    setClockHz(hz);
    setEditing(false);
  };

  const range = { min: formatHz(CLOCK_CUSTOM_MIN_HZ), max: formatHz(CLOCK_CUSTOM_MAX_HZ) };
  if (editing) {
    return (
      <input
        ref={inputRef}
        data-clock-custom-input
        aria-invalid={invalid}
        value={text}
        placeholder={tc('toolbar.clockCustomPlaceholder')}
        title={invalid ? tc('toolbar.clockCustomInvalid', range) : tc('toolbar.clockCustomTip', range)}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') apply();
          else if (e.key === 'Escape') setEditing(false);
        }}
        onBlur={() => setEditing(false)}
        className={`${classFor(true)} w-20 ${invalid ? 'ring-1 ring-red-500' : ''}`}
      />
    );
  }

  const selectProps = { [dataName]: true };
  return (
    <select
      {...selectProps}
      data-clock-custom={isCustom ? clockHz : undefined}
      value={CLOCK_LIST_RATES.includes(clockHz) ? String(clockHz) : isCustom ? CURRENT_VALUE : ''}
      onChange={(e) => {
        const v = e.target.value;
        if (v === CUSTOM_VALUE) open();
        else if (v && v !== CURRENT_VALUE) setClockHz(Number(v));
      }}
      title={isCustom ? tc('toolbar.clockCustomCurrentTip', { hz: formatHz(clockHz) }) : tc('toolbar.clockMoreTip')}
      className={classFor(CLOCK_LIST_RATES.includes(clockHz) || isCustom)}
    >
      <option value="" disabled>{tc('toolbar.clockMore')}</option>
      {CLOCK_LIST_RATES.map((hz) => (
        <option key={hz} value={String(hz)}>{formatHz(hz)}</option>
      ))}
      {isCustom && <option value={CURRENT_VALUE}>{formatHz(clockHz)}</option>}
      <option value={CUSTOM_VALUE}>{tc('toolbar.clockCustom')}</option>
    </select>
  );
}

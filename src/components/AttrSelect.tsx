// A 'select' row of the attribute panel: the drop-down list of the row's options and, when the row has a "Custom…"
// entry (AttrDef.custom), that entry last; picking it turns the list into a text field for a value the list does not
// hold (Enter applies a text that reads, Esc or leaving the field cancels). The row lists the current value itself,
// so a typed value shows selected in the list afterwards.
import { useEffect, useRef, useState } from 'react';
import type { AttrDef, AttrOption, AttrValue } from '../utils/componentAttributes';

/** The custom entry's value in the list: no option value is ever this */
const CUSTOM_VALUE = '\u0000custom';

interface AttrSelectProps {
  def: AttrDef;
  options: AttrOption[];
  /** The value every selected part has, undefined when they differ */
  common: AttrValue | undefined;
  apply: (value: AttrValue) => void;
  className: string;
}

export function AttrSelect({ def, options, common, apply, className }: AttrSelectProps) {
  const custom = def.custom;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  if (custom && editing) {
    const commit = () => {
      const value = custom.parse(text);
      if (value === null) {
        setInvalid(true);
        inputRef.current?.focus();
        return;
      }
      setEditing(false);
      apply(value);
    };
    return (
      <input
        ref={inputRef}
        data-attr-custom-input={def.key}
        aria-invalid={invalid}
        value={text}
        placeholder={custom.placeholder}
        title={invalid ? (custom.invalid ?? custom.title) : custom.title}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') setEditing(false);
        }}
        onBlur={() => setEditing(false)}
        className={`${className} ${invalid ? 'ring-1 ring-red-500' : ''}`}
      />
    );
  }

  return (
    <select
      data-attr-select={def.key}
      value={common === undefined ? '' : String(common)}
      onChange={(e) => {
        if (custom && e.target.value === CUSTOM_VALUE) {
          setText(common === undefined ? '' : custom.format(common));
          setInvalid(false);
          setEditing(true);
          return;
        }
        const opt = options.find((o) => String(o.value) === e.target.value);
        if (opt) apply(opt.value);
      }}
      className={className}
      title={def.title}
    >
      {common === undefined && <option value="" disabled>—</option>}
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
      ))}
      {custom && <option value={CUSTOM_VALUE} title={custom.title}>{custom.label}</option>}
    </select>
  );
}

export function ReadingRange({
  label,
  value,
  output,
  valueText,
  min,
  max,
  step,
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  output: string;
  valueText?: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  onCommit?: () => void;
}): React.JSX.Element {
  return (
    <label className="world-reading-range">
      <span>{label}</span>
      <output>{output}</output>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={valueText}
        value={value}
        min={min}
        max={max}
        step={step}
        onPointerUp={onCommit}
        onPointerCancel={onCommit}
        onKeyUp={onCommit}
        onBlur={onCommit}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

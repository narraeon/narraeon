import { useRef } from "react";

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
  onChange: (value: number, duringGesture: boolean) => void;
  onCommit?: () => void;
}): React.JSX.Element {
  const gesture = useRef(false);
  function beginGesture() {
    gesture.current = true;
  }
  function endGesture() {
    gesture.current = false;
    onCommit?.();
  }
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
        onPointerDown={onCommit && beginGesture}
        onPointerUp={onCommit && endGesture}
        onPointerCancel={onCommit && endGesture}
        onKeyDown={onCommit && beginGesture}
        onKeyUp={onCommit && endGesture}
        onBlur={onCommit && endGesture}
        onChange={(event) =>
          onChange(Number(event.currentTarget.value), gesture.current)
        }
      />
    </label>
  );
}

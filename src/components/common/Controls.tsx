import { useRef } from 'react';
import type { ReactNode } from 'react';
import { Icon } from '../Icons';
import type { IconName } from '../Icons';

// ---------- bottom sheet ----------

export function Sheet({
  title,
  onClose,
  children,
  tall,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  tall?: boolean;
}) {
  return (
    <div
      className="sheet-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`sheet${tall ? ' sheet-tall' : ''}`}>
        <div className="sheet-grip" />
        <div className="sheet-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

// ---------- icon button ----------

export function IconBtn({
  icon,
  label,
  onClick,
  active,
  disabled,
  size = 20,
  className = '',
}: {
  icon: IconName;
  label?: string;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-btn${active ? ' active' : ''} ${className}`}
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
    >
      <Icon name={icon} size={size} />
      {label && <span className="icon-btn-label">{label}</span>}
    </button>
  );
}

// ---------- slider (with drag history hooks) ----------

export function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  onBegin,
  onEnd,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  onBegin?: () => void;
  onEnd?: () => void;
  format?: (v: number) => string;
}) {
  const dragging = useRef(false);
  return (
    <label className="slider">
      <span className="slider-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={() => {
          dragging.current = true;
          onBegin?.();
        }}
        onPointerUp={() => {
          if (dragging.current) {
            dragging.current = false;
            onEnd?.();
          }
        }}
        onPointerCancel={() => {
          dragging.current = false;
          onEnd?.();
        }}
        onKeyDown={() => onBegin?.()}
        onKeyUp={() => {
          onEnd?.();
        }}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
      <span className="slider-value">{format ? format(value) : value.toFixed(2)}</span>
    </label>
  );
}

// ---------- segmented control ----------

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          className={`seg-btn${value === o.key ? ' active' : ''}`}
          onClick={() => onChange(o.key)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- chip grid ----------

export function ChipGrid({
  options,
  value,
  onSelect,
}: {
  options: { key: string; label: string }[];
  value: string | null;
  onSelect: (key: string) => void;
}) {
  return (
    <div className="chip-grid">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          className={`chip${value === o.key ? ' active' : ''}`}
          onClick={() => onSelect(o.key)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- color swatches ----------

export function ColorRow({
  colors,
  value,
  onSelect,
  allowCustom,
}: {
  colors: string[];
  value: string;
  onSelect: (c: string) => void;
  allowCustom?: boolean;
}) {
  return (
    <div className="color-row">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          className={`color-dot${value.toLowerCase() === c.toLowerCase() ? ' active' : ''}`}
          style={{ background: c }}
          onClick={() => onSelect(c)}
          aria-label={c}
        />
      ))}
      {allowCustom && (
        <label className="color-dot custom" style={{ background: value }} aria-label="Custom color">
          <input
            type="color"
            value={value}
            onChange={(e) => onSelect(e.target.value)}
            style={{ opacity: 0, position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'pointer' }}
          />
        </label>
      )}
    </div>
  );
}

// ---------- toggle row ----------

export function ToggleRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button type="button" className="toggle-row" onClick={() => onChange(!value)}>
      <span>{label}</span>
      <span className={`toggle${value ? ' on' : ''}`} />
    </button>
  );
}

// ---------- big action button ----------

export function ActionBtn({
  icon,
  label,
  onClick,
  primary,
  danger,
  disabled,
}: {
  icon: IconName;
  label: string;
  onClick?: () => void;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`action-btn${primary ? ' primary' : ''}${danger ? ' danger' : ''}`}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon name={icon} size={18} />
      <span>{label}</span>
    </button>
  );
}

// ---------- hint ----------

export function Hint({ children }: { children: ReactNode }) {
  return <p className="hint">{children}</p>;
}
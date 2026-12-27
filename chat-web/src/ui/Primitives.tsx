import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { ChevronLeftIcon, ChevronRightIcon } from '../components/Icons'

/**
 * 诺文移动端统一设计体系原语（Single Design System Primitives）
 * 各业务视图按需调用本文件组件，禁止在页面内私自重复拼装分段器、子页顶栏、选项卡片或手写内联样式。
 */

export interface NvButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'icon' | 'row'
  wide?: boolean
  danger?: boolean
  active?: boolean
  armed?: boolean
}

export function NvButton({
  variant = 'secondary',
  wide,
  danger,
  active = false,
  armed = false,
  className = '',
  type = 'button',
  children,
  ...rest
}: NvButtonProps) {
  const base = {
    primary: 'nv-primary-action',
    secondary: active ? 'nv-chip-btn nv-chip-btn--active' : 'nv-chip-btn',
    icon: active ? 'nv-icon-btn nv-icon-btn--active' : 'nv-icon-btn',
    ghost: 'nv-btn-ghost-sm',
    row: 'nv-action-row',
  }[variant]
  const classes = [
    base, wide && 'nv-action-wide', danger && 'nv-action-danger',
    armed && 'nv-menu-item--armed', className,
  ]
  return (
    <button
      type={type}
      className={classes.filter(Boolean).join(' ')}
      {...rest}
    >
      {children}
    </button>
  )
}

export function NvSegmented<T extends string>({
  options,
  renderSample,
  label,
  value,
  onChange,
}: {
  options: { id: T; label: string }[]
  renderSample?: (option: { id: T; label: string }, selected: boolean) => ReactNode
  label?: string
  value: T
  onChange: (next: T) => void
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((opt) => opt.id === value),
  )
  return (
    <div
      className="nv-segmented"
      role="tablist"
      aria-label={label}
      data-samples={renderSample ? true : undefined}
      data-count={options.length}
      data-index={activeIdx}
    >
      <span className="nv-seg-thumb" aria-hidden="true" />
      {options.map((opt) => {
        const selected = opt.id === value
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={selected}
            className={`nv-seg-btn ${selected ? 'nv-seg-btn--active' : ''}`}
            onClick={() => onChange(opt.id)}
          >
            {renderSample ? renderSample(opt, selected) : opt.label}
          </button>
        )
      })}
    </div>
  )
}

export { NvPopover, type NvPopoverOrigin } from './Popover'

export function NvSubpageBar({
  backLabel,
  onBack,
  title,
  trailing,
}: {
  backLabel: string
  onBack: () => void
  title?: ReactNode
  trailing?: ReactNode
}) {
  return (
    <div className="nv-subpage-bar">
      <div className="nv-subpage-side">
        <button type="button" className="nv-back-stage-btn" onClick={onBack}>
          <ChevronLeftIcon size={14} />
          <span>{backLabel}</span>
        </button>
      </div>
      {title ? <div className="nv-subpage-title">{title}</div> : <span />}
      <div className="nv-subpage-side nv-subpage-side--end">{trailing}</div>
    </div>
  )
}

export function NvListGroup({ children }: { children: ReactNode }) {
  return <section className="nv-me-menu-group">{children}</section>
}

export function NvListRow({
  title,
  subtitle,
  icon,
  statusText,
  showStatusDot = false,
  onClick,
}: {
  title: string
  subtitle?: string
  icon?: ReactNode
  statusText?: string
  showStatusDot?: boolean
  onClick: () => void
}) {
  return (
    <button type="button" className="nv-me-menu-row" onClick={onClick}>
      {icon && <span className="nv-me-row-icon" aria-hidden="true">{icon}</span>}
      <span className="nv-me-row-main">
        <span className="nv-me-menu-title">{title}</span>
        {subtitle && <span className="nv-me-row-sub">{subtitle}</span>}
      </span>
      <span className="nv-me-menu-right">
        {showStatusDot && <span className="nv-status-dot" aria-hidden="true" />}
        {statusText && <span>{statusText}</span>}
        <ChevronRightIcon size={14} />
      </span>
    </button>
  )
}

export function NvSwitchRow({
  title, description, checked, onChange, disabled = false,
}: {
  title: string
  description?: string
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled}
      className={`nv-switch-row ${checked ? 'nv-switch-row--on' : ''}`}
      onClick={() => onChange(!checked)}>
      <span className="nv-switch-meta">
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </span>
      <span className="nv-switch-track" aria-hidden="true"><span className="nv-switch-thumb" /></span>
    </button>
  )
}

export function NvNotice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <div className="nv-notice" role={error ? 'alert' : 'status'}>{children}</div>
}

export function NvSection({ caption, trailing, hint, card = true, children }: {
  caption?: string
  trailing?: ReactNode
  hint?: string
  card?: boolean
  children: ReactNode
}) {
  return (
    <section className="nv-setting-section">
      {(caption || trailing) && <div className="nv-setting-section-head">
        {caption && <span className="nv-setting-section-caption">{caption}</span>}
        {trailing}
      </div>}
      {card ? <div className="nv-setting-group-card">{children}</div> : children}
      {hint && <p className="nv-setting-section-foot">{hint}</p>}
    </section>
  )
}

export function NvSettingField({ label, valueLabel, hint, children }: {
  label?: string
  valueLabel?: ReactNode
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="nv-setting-field">
      {(label || valueLabel) && (
        <div className="nv-setting-field-head">
          {label && <span className="nv-setting-field-label">{label}</span>}
          {valueLabel && <span className="nv-setting-field-val">{valueLabel}</span>}
        </div>
      )}
      {children}
      {hint && <span className="nv-setting-field-hint">{hint}</span>}
    </div>
  )
}

export function NvInputRow({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  trailing,
}: {
  label: string
  value: string
  onChange: (next: string) => void
  type?: 'text' | 'password'
  placeholder?: string
  trailing?: ReactNode
}) {
  return (
    <div className="nv-input-row">
      <span className="nv-input-row-label">{label}</span>
      <input
        className="nv-input-row-field"
        type={type}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
      />
      {trailing}
    </div>
  )
}

export function NvSliderRow({
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  disabled = false,
  onChange,
}: {
  label: string
  valueLabel: string
  min: number
  max: number
  step: number
  value: number
  disabled?: boolean
  onChange: (next: number) => void
}) {
  return (
    <div className={`nv-slider-row ${disabled ? 'nv-slider-row--disabled' : ''}`}>
      <div className="nv-slider-row-head">
        <span className="nv-slider-row-label">{label}</span>
        <span className="nv-slider-row-val">{valueLabel}</span>
      </div>
      <input
        type="range"
        className="nv-range-input"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  )
}

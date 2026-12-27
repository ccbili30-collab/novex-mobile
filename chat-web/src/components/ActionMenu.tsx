import { useEffect, useState, type ReactNode } from 'react'
import { NvPopover, type NvPopoverOrigin } from '../ui/Primitives'

export interface ActionMenuItem {
  id: string
  label: string
  armedLabel?: string
  icon?: ReactNode
  danger?: boolean
  requireArm?: boolean
  disabled?: boolean
  onSelect: () => void
}

export function ActionMenu({
  trigger,
  triggerLabel,
  triggerClassName,
  items,
  direction = 'up',
  align = 'right',
  active = false,
}: {
  trigger: ReactNode
  triggerLabel: string
  triggerClassName?: string
  items: ActionMenuItem[]
  direction?: 'up' | 'down'
  align?: 'left' | 'right'
  active?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [armedId, setArmedId] = useState<string | null>(null)

  useEffect(() => {
    if (!open) setArmedId(null)
  }, [open])

  const origin: NvPopoverOrigin =
    direction === 'down'
      ? align === 'left'
        ? 'top-left'
        : 'top-right'
      : align === 'left'
        ? 'bottom-left'
        : 'bottom-right'

  return (
    <NvPopover
      open={open}
      onOpenChange={setOpen}
      origin={origin}
      wrapperClassName="nv-popover-wrap"
      panelClassName="nv-popover-menu"
      panelRole="menu"
      panelLabel={triggerLabel}
      trigger={
        <button
          type="button"
          className={`${triggerClassName ?? 'nv-icon-btn'} ${active || open ? 'nv-icon-btn--active' : ''}`}
          title={triggerLabel}
          aria-label={triggerLabel}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation()
            setOpen((prev) => !prev)
          }}
        >
          {trigger}
        </button>
      }
    >
      {items.map((item) => {
        const isArmed = item.requireArm && armedId === item.id
        const className = [
          'nv-menu-item',
          item.danger ? 'nv-menu-item--danger' : '',
          isArmed ? 'nv-menu-item--armed' : '',
        ]
          .filter(Boolean)
          .join(' ')

        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            className={className}
            disabled={item.disabled}
            onClick={() => {
              if (item.requireArm && !isArmed) {
                setArmedId(item.id)
                return
              }
              setOpen(false)
              setArmedId(null)
              item.onSelect()
            }}
          >
            {item.icon}
            <span>{isArmed && item.armedLabel ? item.armedLabel : item.label}</span>
          </button>
        )
      })}
    </NvPopover>
  )
}

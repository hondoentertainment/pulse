import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react"

import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

interface SettingRowProps {
  icon?: ReactNode
  label: string
  description?: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  id?: string
  switchPrefix?: ReactNode
  switchSuffix?: ReactNode
  switchClassName?: string
  className?: string
}

function SettingRow({
  icon,
  label,
  description,
  checked,
  onCheckedChange,
  disabled,
  id,
  switchPrefix,
  switchSuffix,
  switchClassName,
  className,
}: SettingRowProps) {
  const generatedId = useId()
  const switchId = id ?? generatedId
  const descriptionId = description ? `${switchId}-description` : undefined

  const decorativeIcon = isValidElement(icon)
    ? cloneElement(icon as ReactElement<Record<string, unknown>>, {
        "aria-hidden": true,
      })
    : icon

  return (
    <div
      data-slot="setting-row"
      className={cn(
        "flex items-center justify-between gap-3 p-3 bg-secondary/50 rounded-lg",
        className
      )}
    >
      <div className="flex items-center gap-3 min-w-0">
        {decorativeIcon}
        <div className="min-w-0">
          <Label
            htmlFor={switchId}
            className="text-sm font-medium leading-snug cursor-pointer"
          >
            {label}
          </Label>
          {description && (
            <p id={descriptionId} className="text-xs text-muted-foreground">
              {description}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {switchPrefix}
        <Switch
          id={switchId}
          checked={checked}
          onCheckedChange={onCheckedChange}
          disabled={disabled}
          aria-describedby={descriptionId}
          className={cn("data-[state=checked]:bg-primary", switchClassName)}
        />
        {switchSuffix}
      </div>
    </div>
  )
}

export { SettingRow }
export type { SettingRowProps }

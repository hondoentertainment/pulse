import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react"
import { ArrowLeft } from "@phosphor-icons/react"

import { IconButton } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface SubPageHeaderProps {
  title: string
  subtitle?: string
  icon?: ReactNode
  onBack: () => void
  backLabel?: string
  backIcon?: ReactNode
  backButtonClassName?: string
  titleClassName?: string
  rightSlot?: ReactNode
  children?: ReactNode
  className?: string
}

function SubPageHeader({
  title,
  subtitle,
  icon,
  onBack,
  backLabel = "Back",
  backIcon,
  backButtonClassName,
  titleClassName,
  rightSlot,
  children,
  className,
}: SubPageHeaderProps) {
  const decorativeIcon = isValidElement(icon)
    ? cloneElement(icon as ReactElement<Record<string, unknown>>, {
        "aria-hidden": true,
      })
    : icon

  return (
    <header
      data-slot="sub-page-header"
      className={cn(
        "sticky top-0 z-30 bg-background/90 backdrop-blur-lg border-b border-border",
        className
      )}
    >
      <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
        <IconButton
          aria-label={backLabel}
          onClick={onBack}
          variant="ghost"
          size="icon"
          className={cn("-ml-2 rounded-lg hover:bg-muted", backButtonClassName)}
        >
          {backIcon ?? <ArrowLeft size={20} />}
        </IconButton>

        {decorativeIcon}

        <div className="flex-1 min-w-0">
          <h1 className={cn("text-xl font-bold truncate", titleClassName)}>
            {title}
          </h1>
          {subtitle && (
            <p className="text-xs text-muted-foreground">{subtitle}</p>
          )}
        </div>

        {rightSlot}
      </div>
      {children}
    </header>
  )
}

export { SubPageHeader }
export type { SubPageHeaderProps }

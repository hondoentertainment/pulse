import { cloneElement, isValidElement, useId, type ComponentProps, type ReactElement, type ReactNode } from "react"

import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

interface FormFieldControlProps {
  id: string
  "aria-describedby"?: string
}

interface FormFieldRowProps {
  label: string
  id?: string
  description?: string
  srOnlyLabel?: boolean
  className?: string
  labelClassName?: string
  descriptionClassName?: string
  children:
    | ReactElement<Partial<FormFieldControlProps>>
    | ((props: FormFieldControlProps) => ReactNode)
}

function FormFieldRow({
  label,
  id,
  description,
  srOnlyLabel = false,
  className,
  labelClassName,
  descriptionClassName,
  children,
}: FormFieldRowProps) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const descriptionId = description ? `${fieldId}-description` : undefined

  const controlProps: FormFieldControlProps = {
    id: fieldId,
    ...(descriptionId ? { "aria-describedby": descriptionId } : {}),
  }

  const control =
    typeof children === "function"
      ? children(controlProps)
      : isValidElement(children)
        ? cloneElement(children, controlProps)
        : children

  return (
    <div
      data-slot="form-field-row"
      className={cn(srOnlyLabel ? "space-y-0" : "space-y-1.5", className)}
    >
      <Label
        htmlFor={fieldId}
        className={cn(
          srOnlyLabel ? "sr-only" : "text-xs font-medium text-muted-foreground",
          labelClassName
        )}
      >
        {label}
      </Label>
      {control}
      {description && (
        <p
          id={descriptionId}
          className={cn("text-xs text-muted-foreground", descriptionClassName)}
        >
          {description}
        </p>
      )}
    </div>
  )
}

function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        "border-input dark:bg-input/30 flex h-9 w-full min-w-0 rounded-md border bg-background px-3 py-1 text-sm shadow-xs transition-[color,box-shadow] outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { FormFieldRow, NativeSelect }
export type { FormFieldControlProps, FormFieldRowProps }

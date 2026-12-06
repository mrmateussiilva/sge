import * as React from 'react'
import { cn } from '@/lib/utils'

interface FormFieldProps {
  label: React.ReactNode
  required?: boolean
  hint?: React.ReactNode
  error?: React.ReactNode
  className?: string
  /** Classes extras do rótulo (ex.: tamanho/caixa-alta em grades compactas). */
  labelClassName?: string
  /** Recebe o id e os aria-* a espalhar no controle (Input, Select, Textarea). */
  children: (control: {
    id: string
    'aria-describedby'?: string
    invalid: boolean
  }) => React.ReactNode
}

/**
 * Rótulo + controle + dica/erro, com `htmlFor`/`aria-describedby` ligados via useId.
 * Uso: <FormField label="Nome" required error={erro}>{(p) => <Input {...p} />}</FormField>
 */
export function FormField({ label, required, hint, error, className, labelClassName, children }: FormFieldProps) {
  const id = React.useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [error ? errorId : null, hint && !error ? hintId : null].filter(Boolean).join(' ') || undefined

  return (
    <div className={cn('space-y-1', className)}>
      <label htmlFor={id} className={cn('block text-xs font-semibold text-muted-foreground', labelClassName)}>
        {label}
        {required && (
          <span className="ml-0.5 text-destructive" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children({ id, 'aria-describedby': describedBy, invalid: Boolean(error) })}
      {hint && !error && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

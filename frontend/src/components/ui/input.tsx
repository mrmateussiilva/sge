import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

/** Classes compartilhadas por Input, Select e Textarea (borda, fundo, foco, estado inválido). */
export const controleBase =
  'flex w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive'

export const controleSize = cva('', {
  variants: {
    size: { sm: 'h-8 py-1 text-xs max-md:h-11 max-md:text-base', default: 'h-9 py-1 max-md:h-11 max-md:text-base', lg: 'h-10 py-2 max-md:h-11 max-md:text-base' },
  },
  defaultVariants: { size: 'default' },
})

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'>,
    VariantProps<typeof controleSize> {
  /** Marca o campo como inválido (borda destructive + aria-invalid). */
  invalid?: boolean
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, size, invalid, ...props }, ref) => {
    return (
      <input
        type={type}
        aria-invalid={invalid || props['aria-invalid'] ? true : undefined}
        className={cn(
          controleBase,
          controleSize({ size }),
          'file:border-0 file:bg-transparent file:text-sm file:font-medium',
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = 'Input'

export { Input }

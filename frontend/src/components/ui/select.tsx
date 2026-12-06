import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import type { VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'
import { controleBase, controleSize } from './input'

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'>,
    VariantProps<typeof controleSize> {
  invalid?: boolean
  /** Classe do wrapper (largura, margem). `className` vai para o <select>. */
  wrapperClassName?: string
}

/** Select nativo estilizado, com o mesmo visual do Input e chevron próprio. */
const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, wrapperClassName, size, invalid, children, ...props }, ref) => (
    <div className={cn('relative w-full', wrapperClassName)}>
      <select
        ref={ref}
        aria-invalid={invalid || props['aria-invalid'] ? true : undefined}
        className={cn(controleBase, controleSize({ size }), 'appearance-none pr-8 cursor-pointer', className)}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  )
)
Select.displayName = 'Select'

export { Select }

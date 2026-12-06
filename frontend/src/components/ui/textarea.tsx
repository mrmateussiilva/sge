import * as React from 'react'
import { cn } from '@/lib/utils'
import { controleBase } from './input'

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, invalid, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(controleBase, 'min-h-20 py-2 max-md:text-base', className)}
      {...props}
      aria-invalid={invalid ? true : props['aria-invalid']}
    />
  )
)
Textarea.displayName = 'Textarea'

export { Textarea }

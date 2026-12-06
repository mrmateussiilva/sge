import * as React from 'react'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input, type InputProps } from './input'

export interface SearchInputProps extends Omit<InputProps, 'type'> {
  /** Classe do wrapper (largura, margem). `className` vai para o <input>. */
  wrapperClassName?: string
}

/** Campo de busca: Input + ícone de lupa. Sempre informe `aria-label` ou placeholder descritivo. */
const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  ({ className, wrapperClassName, ...props }, ref) => (
    <div className={cn('relative w-full', wrapperClassName)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input ref={ref} type="search" className={cn('pl-9', className)} {...props} />
    </div>
  )
)
SearchInput.displayName = 'SearchInput'

export { SearchInput }

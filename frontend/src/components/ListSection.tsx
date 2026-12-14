import type { JSX, ReactNode } from 'react'

type ListSectionProps = {
  title: string
  headingId: string
  headingLevel: 'h1' | 'h2' | 'h3'
  icon?: string
  sortControl?: ReactNode
  bordered?: boolean
  children: ReactNode
}

export function ListSection({ title, headingId, headingLevel, icon, sortControl, bordered = false, children }: ListSectionProps): JSX.Element {
  let heading: JSX.Element
  if (headingLevel === 'h1') heading = <h1 id={headingId} className="text-sm font-semibold">{title}</h1>
  else if (headingLevel === 'h2') heading = <h2 id={headingId} className="text-sm font-semibold">{title}</h2>
  else heading = <h3 id={headingId} className="text-lg font-bold">{title}</h3>

  return (
    <section aria-labelledby={headingId} className={bordered ? 'space-y-3 rounded-xl border border-purple-400/30 bg-[#171925] p-3' : 'flex min-h-0 min-w-0 flex-1 flex-col gap-3'}>
      <div className={bordered ? 'flex items-center justify-between gap-3' : 'flex flex-wrap items-center justify-between gap-3 border-t-2 border-x border-[#38344B] bg-[#171925] py-2 px-2 rounded-t-xl'}>
        <div className="flex items-center gap-1">
          {icon && <img src={icon} alt="" className="h-8 w-8" />}
          {heading}
        </div>
        {sortControl}
      </div>
      {children}
    </section>
  )
}

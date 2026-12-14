import type { JSX } from 'react'

export function TierTag({ tier }: { tier: string }): JSX.Element {
  return (
    <span className={`tier-${tier} rounded bg-[var(--tier-color,#94a3b8)] px-2 py-1 text-xs font-bold text-slate-950`}>{tier}</span>
  )
}

import type { JSX } from 'react'

type MonsterImageProps = { src: string; alt: string; className?: string }

export function MonsterImage({ src, alt, className = '' }: MonsterImageProps): JSX.Element {
  return <img src={src} alt={alt} className={`monster-image ${className}`} />
}

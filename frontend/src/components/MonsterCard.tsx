import type { JSX } from 'react'
import type { MonsterSpecies } from '../api.ts'
import { translations } from '../i18n.ts'
import type { Language } from '../i18n.ts'
import { TierTag } from './TierTag.tsx'
import { TypeTag } from './TypeTag.tsx'
import { MonsterImage } from './MonsterImage.tsx'

type MonsterCardProps = { monster: MonsterSpecies | null; language: Language }

export function MonsterCard({ monster, language }: MonsterCardProps): JSX.Element {
  const text = translations[language]
  const types: Record<string, string> = {
    normal: text.typeNormal, slime: text.typeSlime, fur: text.typeFur,
    feather: text.typeFeather, feathers: text.typeFeather, scales: text.typeScales,
    quills: text.typeQuills, synthetic: text.typeSynthetic,
  }
  const tiers = ['', 'E', 'D', 'C', 'B', 'A', 'S']

  if (!monster) {
    return (
      <div className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-purple-400/40 bg-[#1b1d2b]">
        <MonsterImage src="/monsters/default.png" alt="" className="h-14 w-full object-contain" />
        <div className="min-w-0 p-1 text-xs [overflow-wrap:anywhere]">
          <p className="break-words font-semibold">{text.unknownMonster}</p>
          <p className="text-slate-400">{text.unknownTier} · {text.unknownType}</p>
        </div>
      </div>
    )
  }

  const name = language === 'es' ? monster.nameEs : monster.nameEn
  const typeLabel = Object.hasOwn(types, monster.type) ? types[monster.type] : monster.type
  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-purple-400/40 bg-[#1b1d2b]">
      <MonsterImage src={monster.imagePath} alt="" className="h-14 w-full object-contain" />
      <div className="min-w-0 space-y-1 p-1 [overflow-wrap:anywhere]">
        <p className="break-words text-xs font-semibold">{name}</p>
        <div className="flex flex-wrap items-center gap-1">
          <span aria-label={`${text.tierLabel}: ${tiers[monster.tier]}`}><TierTag tier={tiers[monster.tier]} /></span>
          <TypeTag type={monster.type} label={typeLabel} />
        </div>
      </div>
    </div>
  )
}

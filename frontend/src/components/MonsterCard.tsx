import type { JSX } from 'react'
import type { MonsterSpecies } from '../api.ts'
import { translations } from '../i18n.ts'
import type { Language } from '../i18n.ts'
import { TierTag } from './TierTag.tsx'
import { TypeTag } from './TypeTag.tsx'
import { MonsterImage } from './MonsterImage.tsx'

type MonsterCardProps = { monster: MonsterSpecies | null; language: Language; hideUnknownType?: boolean }

export function MonsterCard({ monster, language, hideUnknownType = false }: MonsterCardProps): JSX.Element {
  const text = translations[language]
  const types: Record<string, string> = {
    normal: text.typeNormal, slime: text.typeSlime, fur: text.typeFur,
    wings: text.typeWings, scales: text.typeScales,
    quills: text.typeQuills, synthetic: text.typeSynthetic,
  }
  const tiers = ['', 'D', 'C', 'B', 'A', 'S', 'S+']

  if (!monster) {
    return (
      <div className="flex w-full flex-col items-center overflow-hidden rounded-lg border-2 border-purple-400/30 border-b-3 border-b-[var(--tier-color,#94a3b8)] bg-[#171925]">
        <div className='bg-[#0f0c16] w-full flex items-center justify-center'>
          <MonsterImage src="/monsters/default.png" alt="" className="h-17 w-17 shrink-0 object-cover" />
        </div>
        
        <div className="w-full h-full gap-1 flex flex-col items-center text-center justify-around p-1 [overflow-wrap:anywhere]">
          <p className="text-center break-words text-xs font-semibold">{text.unknownMonster}</p>
          <div className="flex w-full items-center justify-around gap-1">
            <TierTag tier={'??'} />
            {!hideUnknownType && <TypeTag type={'unknown'} label={'? ? ?'} textVisible={false}/>}
          </div>
        </div>
      </div>
    )
  }

  const name = language === 'es' ? monster.nameEs : monster.nameEn
  const typeLabel = Object.hasOwn(types, monster.type) ? types[monster.type] : monster.type
  return (
    <div className={`tier-${tiers[monster.tier]} flex  w-full flex-col items-center overflow-hidden rounded-lg border-2 border-purple-400/30 border-b-3 border-b-[var(--tier-color,#94a3b8)] bg-[#171925]`}>
      <div className='bg-[#0f0c16] w-full flex items-center justify-center'>
        <MonsterImage src={monster.imagePath} alt="" className="h-17 w-17 shrink-0 object-cover" />
      </div>

      <div className="w-full h-full gap-1 flex flex-col items-center text-center justify-around p-1 [overflow-wrap:anywhere]">
        <p className="break-words text-xs font-semibold">{name}</p>
        <div className="flex w-full items-center justify-around gap-1">
          <TierTag tier={tiers[monster.tier]} />
          <TypeTag type={monster.type} label={typeLabel} textVisible={false} />
        </div>
      </div>
    </div>
  )
}

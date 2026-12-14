import type { JSX } from 'react'
import type { PlayerMonster } from '../api.ts'
import { translations } from '../i18n.ts'
import type { Language } from '../i18n.ts'
import { MonsterImage } from './MonsterImage.tsx'
import { TierTag } from './TierTag.tsx'
import { TypeTag } from './TypeTag.tsx'

type MonsterInfoProps = { monster: PlayerMonster; language: Language; onRelease?: () => void; releaseDisabled?: boolean }

export function MonsterInfo({ monster, language, onRelease, releaseDisabled = false }: MonsterInfoProps): JSX.Element {
  const text = translations[language]
  const name = language === 'es' ? monster.nameEs : monster.nameEn
  const types: Record<string, string> = {
    normal: text.typeNormal, slime: text.typeSlime, fur: text.typeFur,
    wings: text.typeWings, scales: text.typeScales,
    quills: text.typeQuills, synthetic: text.typeSynthetic,
  }
  const typeLabel = Object.hasOwn(types, monster.type) ? types[monster.type] : monster.type
  const tiers = ['', 'D', 'C', 'B', 'A', 'S', 'S+']
  const aimPercent = Math.round(70 + Math.min(monster.aim, 13) * 25 / 13)
  const stats = [
    { label: text.monsterHp, icon: '/icons/icon_hp.png', value: monster.maxHp, maximum: 400, display: `${monster.maxHp}/400` },
    { label: text.monsterAttack, icon: '/icons/icon_atk.png', value: monster.atk, maximum: 64, display: `${monster.atk}/64` },
    { label: text.monsterSpeed, icon: '/icons/icon_spd.png', value: monster.spd, maximum: 38, display: `${monster.spd}/38` },
    { label: text.monsterAim, icon: '/icons/icon_aim.png', value: monster.aim, maximum: 13, display: `${aimPercent}%/95%` },
  ]

  return (
    <div className="relative grid grid-cols-[minmax(0,35%)_minmax(0,1fr)] overflow-hidden rounded-xl border border-purple-400/40 bg-[#171925]">
      {onRelease && <button type="button" onClick={onRelease} disabled={releaseDisabled} aria-label={text.release} className="absolute right-1 top-1 flex min-h-7 min-w-7 items-center justify-center rounded border border-purple-300/50 disabled:opacity-40 hover:cursor-pointer hover:scale-105"><img src="/icons/release_icon.png" alt="" className="h-4 object-contain" /></button>}
      <div className='bg-[#0f0c16]'>
        <MonsterImage src={monster.imagePath} alt="" className="h-40 w-full self-center -scale-x-100 object-contain sm:h-56" />
      </div>
      <div className="min-w-0 space-y-3 p-2 sm:p-4">
        <h3 className={`break-words text-xl ${onRelease ? 'pr-11' : ''}`}>{name}</h3>
        <div className="flex flex-wrap items-center gap-2">
          <span aria-label={`${text.tierLabel}: ${tiers[monster.tier]}`}><TierTag tier={tiers[monster.tier]} /></span>
          <TypeTag type={monster.type} label={typeLabel} textVisible={true}/>
        </div>
        <table className="w-full table-fixed text-xs">
          <colgroup><col className="w-12" /><col /><col className="w-14" /></colgroup>
          <tbody>
          {stats.map((stat: { label: string; icon: string; value: number; maximum: number; display: string }): JSX.Element => (
            <tr key={stat.label}>
              <th scope="row" className="py-1 text-left font-medium"><span className="flex items-center gap-1"><img src={stat.icon} alt="" className="h-4 w-4 object-contain" />{stat.label}</span></th>
              <td className="px-1"><progress aria-label={stat.label} aria-valuetext={stat.display} value={Math.min(stat.value, stat.maximum)} max={stat.maximum} className="h-1 w-full overflow-hidden rounded bg-slate-700 [&::-webkit-progress-bar]:bg-slate-700 [&::-webkit-progress-value]:bg-purple-400 [&::-moz-progress-bar]:bg-purple-400" /></td>
              <td className="py-1 text-right text-[0.65rem] tabular-nums [overflow-wrap:anywhere]">{stat.display}</td>
            </tr>
          ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

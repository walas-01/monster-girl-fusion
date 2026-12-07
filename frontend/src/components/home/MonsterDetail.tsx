import type { JSX } from 'react'
import type { MonsterDetailData, MonsterSpecies } from '../../api.ts'
import { translations } from '../../i18n.ts'
import type { Language } from '../../i18n.ts'
import { MonsterCard } from '../MonsterCard.tsx'
import { TierTag } from '../TierTag.tsx'
import { TypeTag } from '../TypeTag.tsx'
import { MonsterImage } from '../MonsterImage.tsx'

type DetailState =
  | { status: 'empty' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'notFound' }
  | { status: 'ready'; detail: MonsterDetailData }

type MonsterDetailProps = { state: DetailState; language: Language; onRetry: () => void; onBack: () => void }

export function MonsterDetail({ state, language, onRetry, onBack }: MonsterDetailProps): JSX.Element {
  const text = translations[language]

  return (
    <section aria-labelledby="monster-details-heading" className="space-y-4 text-slate-100">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onBack} aria-label={text.backToHome} className="min-h-11 min-w-11 rounded-lg border border-purple-400/40 text-xl md:hidden">←</button>
        <h2 id="monster-details-heading" className="text-xl font-bold">{text.monsterDetails}</h2>
      </div>
      {state.status === 'empty' && <EmptyMonsterDetail language={language} />}
      {state.status === 'loading' && <p role="status">{text.loadingMonsterDetails}</p>}
      {state.status === 'error' && <div className="space-y-2"><p role="alert">{text.monsterDetailsError}</p><button type="button" onClick={onRetry} className="min-h-11 rounded border border-purple-400 px-3">{text.retry}</button></div>}
      {state.status === 'notFound' && <p role="alert">{text.monsterNotFound}</p>}
      {state.status === 'ready' && <MonsterDetailContent detail={state.detail} language={language} />}
    </section>
  )
}

function EmptyMonsterDetail({ language }: { language: Language }): JSX.Element {
  const text = translations[language]
  return (
    <>
      <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-purple-400/40 bg-[#171925] sm:grid-cols-2">
        <MonsterImage src="/monsters/default.png" alt="" className="h-56 w-full -scale-x-100 object-contain" />
        <p className="self-center p-4 text-slate-300">{text.selectMonsterDetails}</p>
      </div>
      <section aria-labelledby="fusion-recipe-heading" className="space-y-3 rounded-xl border border-purple-400/30 bg-[#171925] p-3">
        <h3 id="fusion-recipe-heading" className="text-lg font-bold">{text.fusionRecipe}</h3>
        <p className="text-slate-300">{text.selectMonsterRecipes}</p>
      </section>
      <section aria-labelledby="fusion-results-heading" className="space-y-3 rounded-xl border border-purple-400/30 bg-[#171925] p-3">
        <h3 id="fusion-results-heading" className="text-lg font-bold">{text.canFuseInto}</h3>
        <p className="text-slate-300">{text.selectMonsterFusions}</p>
      </section>
    </>
  )
}

function MonsterDetailContent({ detail, language }: { detail: MonsterDetailData; language: Language }): JSX.Element {
  const text = translations[language]
  const { monster, obtainedFrom, canFuseInto } = detail
  const name = language === 'es' ? monster.nameEs : monster.nameEn
  const types: Record<string, string> = {
    normal: text.typeNormal, slime: text.typeSlime, fur: text.typeFur,
    feather: text.typeFeather, feathers: text.typeFeather, scales: text.typeScales,
    quills: text.typeQuills, synthetic: text.typeSynthetic,
  }
  const typeLabel = Object.hasOwn(types, monster.type) ? types[monster.type] : monster.type
  const tiers = ['', 'E', 'D', 'C', 'B', 'A', 'S']
  const aimPercent = Math.round(66 + Math.min(monster.aim, 10) * 2.9)
  const stats = [
    { label: text.monsterHp, icon: '/icons/icon_hp.png', value: monster.maxHp, maximum: 175, display: `${monster.maxHp}/175` },
    { label: text.monsterAttack, icon: '/icons/icon_atk.png', value: monster.atk, maximum: 40, display: `${monster.atk}/40` },
    { label: text.monsterSpeed, icon: '/icons/icon_spd.png', value: monster.spd, maximum: 18, display: `${monster.spd}/18` },
    { label: text.monsterAim, icon: '/icons/icon_aim.png', value: monster.aim, maximum: 10, display: `${aimPercent}%/95%` },
  ]

  return (
    <>
      <div className="grid grid-cols-[minmax(0,35%)_minmax(0,1fr)] overflow-hidden rounded-xl border border-purple-400/40 bg-[#171925]">
        <MonsterImage src={monster.imagePath} alt="" className="h-40 w-full self-center -scale-x-100 object-contain sm:h-56" />
        <div className="min-w-0 space-y-3 p-2 sm:p-4">
          <h3 className="break-words text-2xl font-bold">{name}</h3>
          <div className="flex flex-wrap items-center gap-2">
            <span aria-label={`${text.tierLabel}: ${tiers[monster.tier]}`}><TierTag tier={tiers[monster.tier]} /></span>
            <TypeTag type={monster.type} label={typeLabel} />
          </div>
          <table className="w-full table-fixed text-xs">
            <colgroup><col className="w-12" /><col /><col className="w-14" /></colgroup>
            <tbody>
            {stats.map((stat: { label: string; icon: string; value: number; maximum: number; display: string }): JSX.Element => (
              <tr key={stat.label}>
                <th scope="row" className="py-1 text-left font-medium"><span className="flex items-center gap-1"><img src={stat.icon} alt="" className="h-4 w-4 object-contain" />{stat.label}</span></th>
                <td className="px-1"><progress aria-label={stat.label} aria-valuetext={stat.display} value={Math.min(stat.value, stat.maximum)} max={stat.maximum} className="h-3 w-full overflow-hidden rounded bg-slate-700 [&::-webkit-progress-bar]:bg-slate-700 [&::-webkit-progress-value]:bg-purple-400 [&::-moz-progress-bar]:bg-purple-400" /></td>
                <td className="py-1 text-right text-[0.65rem] tabular-nums [overflow-wrap:anywhere]">{stat.display}</td>
              </tr>
            ))}
            </tbody>
          </table>
        </div>
      </div>
      <section aria-labelledby="fusion-recipe-heading" className="space-y-3 rounded-xl border border-purple-400/30 bg-[#171925] p-3">
        <h3 id="fusion-recipe-heading" className="text-lg font-bold">{text.fusionRecipe}</h3>
        {obtainedFrom.length === 0 && <p>{text.noFusionRecipes}</p>}
        <ul className="space-y-2">
          {obtainedFrom.map((recipe: { parent1: MonsterSpecies; parent2: MonsterSpecies }, index: number): JSX.Element => (
            <RecipeRow key={index} first={recipe.parent1} second={recipe.parent2} result={monster} language={language} />
          ))}
        </ul>
      </section>
      <section aria-labelledby="fusion-results-heading" className="space-y-3 rounded-xl border border-purple-400/30 bg-[#171925] p-3">
        <h3 id="fusion-results-heading" className="text-lg font-bold">{text.canFuseInto}</h3>
        {canFuseInto.length === 0 && <p>{text.noFusionResults}</p>}
        <ul className="space-y-2">
          {canFuseInto.map((recipe: { result: MonsterSpecies }, index: number): JSX.Element => (
            <RecipeRow key={index} first={monster} second={null} result={recipe.result} language={language} />
          ))}
        </ul>
      </section>
    </>
  )
}

function RecipeRow({ first, second, result, language }: { first: MonsterSpecies; second: MonsterSpecies | null; result: MonsterSpecies; language: Language }): JSX.Element {
  const text = translations[language]
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1">
      <MonsterCard monster={first} language={language} />
      <span aria-label={text.plus} className="text-lg text-purple-300">+</span>
      <MonsterCard monster={second} language={language} />
      <span aria-label={text.produces} className="text-lg text-purple-300">→</span>
      <MonsterCard monster={result} language={language} />
    </li>
  )
}

import type { JSX } from 'react'
import type { MonsterDetailData, MonsterSpecies } from '../../api.ts'
import { translations } from '../../i18n.ts'
import type { Language } from '../../i18n.ts'
import { MonsterCard } from '../MonsterCard.tsx'
import { MonsterImage } from '../MonsterImage.tsx'
import { MonsterInfo } from '../MonsterInfo.tsx'
import { ListSection } from '../ListSection.tsx'

type DetailState =
  | { status: 'empty' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'notFound' }
  | { status: 'ready'; detail: MonsterDetailData }

type MonsterDetailProps = { state: DetailState; language: Language; onRetry: () => void; onBack: () => void; onRelease: (monster: MonsterDetailData['monster']) => void; releaseDisabled: boolean }

export function MonsterDetail({ state, language, onRetry, onBack, onRelease, releaseDisabled }: MonsterDetailProps): JSX.Element {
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
      {state.status === 'ready' && <MonsterDetailContent detail={state.detail} language={language} onRelease={onRelease} releaseDisabled={releaseDisabled} />}
    </section>
  )
}

function EmptyMonsterDetail({ language }: { language: Language }): JSX.Element {
  const text = translations[language]
  return (
    <>
      <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-purple-400/40 bg-[#171925] sm:grid-cols-2">
        <div className=''>
          <MonsterImage src="/monsters/default.png" alt="" className="h-56 w-full -scale-x-100 object-contain" />
        </div>
        <p className="self-center text-sm p-4 text-slate-300">{text.selectMonsterDetails}</p>
      </div>
      
    </>
  )
}

function MonsterDetailContent({ detail, language, onRelease, releaseDisabled }: { detail: MonsterDetailData; language: Language; onRelease: (monster: MonsterDetailData['monster']) => void; releaseDisabled: boolean }): JSX.Element {
  const text = translations[language]
  const { monster, obtainedFrom, canFuseInto } = detail
  return (
    <>
      <MonsterInfo monster={monster} language={language} onRelease={(): void => onRelease(monster)} releaseDisabled={releaseDisabled} />

      <ListSection title={text.fusionRecipe} headingId="fusion-recipe-heading" headingLevel="h1" icon="/icons/fusion_icon2.png">
        {obtainedFrom.length === 0 && <p className='m-auto text-sm text-slate-300'>{text.noFusionRecipes}</p>}
        <ul className="space-y-5">
          {obtainedFrom.map((recipe: { parent1: MonsterSpecies; parent2: MonsterSpecies }, index: number): JSX.Element => (
            <RecipeRow key={index} first={recipe.parent1} second={recipe.parent2} result={monster} language={language} />
          ))}
        </ul>
      </ListSection>

      <ListSection title={text.canFuseInto} headingId="fusion-results-heading" headingLevel="h1" icon="/icons/fusion_icon.png">
        {canFuseInto.length === 0 && <p className='m-auto text-sm text-slate-300'>{text.noFusionResults}</p>}
        <ul className="space-y-4">
          {canFuseInto.map((recipe: { result: MonsterSpecies }, index: number): JSX.Element => (
            <RecipeRow key={index} first={monster} second={null} result={recipe.result} language={language} />
          ))}
        </ul>
      </ListSection>
    </>
  )
}

function RecipeRow({ first, second, result, language }: { first: MonsterSpecies; second: MonsterSpecies | null; result: MonsterSpecies; language: Language }): JSX.Element {
  const text = translations[language]
  return (
    <li className="flex items-center justify-around">
      <MonsterCard monster={first} language={language} />
      <span aria-label={text.plus} className="text-lg font-bold text-purple-300">+</span>
      <MonsterCard monster={second} language={language} />
      <span aria-label={text.produces} className="text-lg font-bold text-purple-300">=</span>
      <MonsterCard monster={result} language={language} />
    </li>
  )
}

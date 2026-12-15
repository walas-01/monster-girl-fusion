import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, JSX, SyntheticEvent } from 'react'
import { useOutletContext } from 'react-router'
import { ApiError, getPlayerMonsters, getSession } from '../api.ts'
import type { PlayerMonster } from '../api.ts'
import { ListSection } from '../components/ListSection.tsx'
import { MonsterCard } from '../components/MonsterCard.tsx'
import { MonsterInfo } from '../components/MonsterInfo.tsx'
import type { FusionContext } from '../GameLayout.tsx'
import { translations } from '../i18n.ts'
import type { Language } from '../i18n.ts'

type FusionProps = { userId: string; language: Language; onSessionChanged: () => void }
type MonsterCheck = { attempt: number; status: 'error' } | { attempt: number; status: 'ready'; monsters: PlayerMonster[] }
type SortOrder = 'tierAscending' | 'tierDescending' | 'type'
type Selection = { slots: [PlayerMonster | null, PlayerMonster | null]; next: 0 | 1 }

export function Fusion({ userId, language, onSessionChanged }: FusionProps): JSX.Element {
  const text = translations[language]
  const fusion = useOutletContext<FusionContext>()
  const [attempt, setAttempt] = useState(0)
  const [check, setCheck] = useState<MonsterCheck | null>(null)
  const [sort, setSort] = useState<SortOrder>('tierDescending')
  const [selection, setSelection] = useState<Selection>({ slots: [null, null], next: 0 })
  const [duplicateId, setDuplicateId] = useState<string | null>(null)
  const [lastMessage, setLastMessage] = useState(fusion.message)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const fuseButtonRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const headingRef = useRef<HTMLDivElement>(null)

  if (lastMessage !== fusion.message) {
    setLastMessage(fusion.message)
    if (fusion.message?.kind === 'success' || fusion.message?.kind === 'uncertain' || fusion.message?.kind === 'stale') {
      setSelection({ slots: [null, null], next: 0 })
      setDuplicateId(null)
    }
  }

  useEffect((): (() => void) | undefined => {
    if (!fusion.message) return
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    return (): void => { dialog.close() }
  }, [fusion.message])

  useEffect((): (() => void) => {
    let active = true
    const controller = new AbortController()
    async function loadMonsters(): Promise<void> {
      try {
        const monsters = await getPlayerMonsters(controller.signal)
        if (active) setCheck({ attempt, status: 'ready', monsters })
      } catch (error) {
        if (!active) return
        if (error instanceof ApiError && error.status === 401) {
          try {
            const session = await getSession()
            if (!active) return
            if (session.status !== 'authenticated' || session.user.id !== userId) {
              onSessionChanged()
              return
            }
          } catch {
            // A network error does not confirm logout.
          }
        }
        if (active) setCheck({ attempt, status: 'error' })
      }
    }
    void loadMonsters()
    return (): void => { active = false; controller.abort() }
  }, [userId, attempt, onSessionChanged])

  function changeSort(event: ChangeEvent<HTMLSelectElement>): void {
    const value = event.currentTarget.value
    if (value === 'tierAscending' || value === 'tierDescending' || value === 'type') setSort(value)
  }

  function selectMonster(monster: PlayerMonster): void {
    if (fusion.busy || fusion.recovery.status === 'loading' || fusion.recovery.status === 'error') return
    const slots: [PlayerMonster | null, PlayerMonster | null] = [...selection.slots]
    const selectedIndex = slots.findIndex((item: PlayerMonster | null): boolean => item?.id === monster.id)
    if (selectedIndex !== -1) {
      slots[selectedIndex] = null
      setSelection({ slots, next: selection.next })
      setDuplicateId(null)
      return
    }
    if (slots.some((item: PlayerMonster | null): boolean => item?.speciesId === monster.speciesId)) {
      setDuplicateId(monster.id)
      return
    }
    setDuplicateId(null)
    if (slots[0] === null) slots[0] = monster
    else if (slots[1] === null) slots[1] = monster
    else {
      slots[selection.next] = monster
      setSelection({ slots, next: selection.next === 0 ? 1 : 0 })
      return
    }
    setSelection({ slots, next: selection.next })
  }

  const checking = check === null || check.attempt !== attempt
  let monsters = !checking && check.status === 'ready' ? [...check.monsters] : []
  if (fusion.recovery.status === 'loading' || fusion.recovery.status === 'error') monsters = []
  if (fusion.recovery.status === 'ready') monsters = [...fusion.recovery.monsters]
  monsters.sort((a: PlayerMonster, b: PlayerMonster): number => {
    let order = 0
    if (sort === 'tierAscending') order = a.tier - b.tier
    if (sort === 'tierDescending') order = b.tier - a.tier
    if (sort === 'type') order = a.type.localeCompare(b.type, 'en')
    const firstName = language === 'es' ? a.nameEs : a.nameEn
    const secondName = language === 'es' ? b.nameEs : b.nameEn
    return order || firstName.localeCompare(secondName, language) || a.id.localeCompare(b.id, 'en')
  })
  const bothSelected = selection.slots[0] !== null && selection.slots[1] !== null
  const blocked = fusion.busy || fusion.recovery.status === 'loading' || fusion.recovery.status === 'error'
  let resultTitle = text.fusionError
  if (fusion.message?.kind === 'success') resultTitle = text.fusionSuccess
  if (fusion.message?.kind === 'no_recipe') resultTitle = text.fusionNoRecipe
  if (fusion.message?.kind === 'uncertain') resultTitle = text.fusionUncertain

  function closeResult(): void {
    fusion.dismissMessage()
    requestAnimationFrame((): void => {
      if (fuseButtonRef.current && !fuseButtonRef.current.disabled) fuseButtonRef.current.focus()
      else headingRef.current?.focus()
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <section aria-label={text.fusion} className={`flex shrink-0 flex-col items-center justify-center gap-2 rounded-xl border py-3 ${bothSelected ? 'border-purple-400 bg-[#211631] shadow-[0_0_14px_#a855f755]' : 'border-[#39374f] bg-[#171925]'}`}>
        
        <div className="flex w-full items-center justify-center gap-2">
          <div aria-label={selection.slots[0] ? undefined : text.emptyFusionSlot} className="min-w-0 flex-1 max-w-32"><MonsterCard monster={selection.slots[0]} language={language} /></div>
          <span aria-label={text.plus} className="text-xl font-bold text-purple-300">+</span>
          <div aria-label={selection.slots[1] ? undefined : text.emptyFusionSlot} className="min-w-0 flex-1 max-w-32"><MonsterCard monster={selection.slots[1]} language={language} /></div>
        </div>

        <div className="min-w-0 text-center">
          <button ref={fuseButtonRef} type="button" disabled={!bothSelected || blocked} onClick={(): void => { if (selection.slots[0] && selection.slots[1]) fusion.fuse(selection.slots[0], selection.slots[1]) }} className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 font-semibold ${bothSelected ? 'bg-purple-400 text-slate-950 shadow-[0_0_14px_#c084fc88] hover:scale-105' : 'bg-slate-700 text-slate-300'}`}><img src="/icons/fusion_icon.png" alt="" className="h-6 w-6 object-contain" />{fusion.busy ? text.fusionWorking : text.fuse}</button>
        </div>

      </section>

      <div ref={headingRef} tabIndex={-1} className="flex min-h-0 flex-1 flex-col"><ListSection title={text.selectMonsters} headingId="fusion-monsters-heading" headingLevel="h1" icon="/icons/mon_icon1.png" sortControl={
        <label className="flex items-center gap-2 text-sm">
          <span className="sr-only">{text.sortMonsters}</span>
          <select value={sort} onChange={changeSort} className="rounded-sm border border-purple-400/40 bg-[#1b1d2b] px-3 py-2 text-center text-xs text-slate-300">
            <option value="tierAscending">{text.tierAscending}</option>
            <option value="tierDescending">{text.tierDescending}</option>
            <option value="type">{text.sortByType}</option>
          </select>
        </label>
      }>
        {fusion.recovery.status === 'loading' && <p role="status">{text.fusionRecovering}</p>}
        {fusion.recovery.status === 'error' && <div><p role="alert">{text.fusionRecoveryError}</p><button type="button" onClick={fusion.retryRecovery} className="min-h-11 rounded border border-purple-400 px-3">{text.retry}</button></div>}
        {fusion.recovery.status === 'idle' && checking && <p role="status">{text.loadingMonsters}</p>}
        {fusion.recovery.status === 'idle' && !checking && check.status === 'error' && <div className="space-y-2"><p role="alert">{text.monstersError}</p><button type="button" onClick={(): void => setAttempt((previous: number): number => previous + 1)} className="min-h-11 rounded border border-purple-400 px-3">{text.retry}</button></div>}
        {((fusion.recovery.status === 'idle' && !checking && check.status === 'ready') || fusion.recovery.status === 'ready') && monsters.length === 0 && <p className='m-auto text-sm text-slate-300'>{text.noMonsters}</p>}
        {monsters.length > 0 && (
          <div tabIndex={0} aria-label={text.selectMonsters} dir="rtl" className="min-h-0 flex-1 overflow-y-auto">
            <ul dir="ltr" className="grid grid-cols-3 gap-2 px-2 sm:grid-cols-4 lg:grid-cols-6">
              {monsters.map((monster: PlayerMonster): JSX.Element => {
                const selected = selection.slots.some((item: PlayerMonster | null): boolean => item?.id === monster.id)
                return (
                  <li key={monster.id} className="min-w-0">
                    <button type="button" disabled={blocked} onClick={(): void => selectMonster(monster)} onAnimationEnd={(): void => setDuplicateId((current: string | null): string | null => current === monster.id ? null : current)} aria-pressed={selected} className={`hover:cursor-pointer hover:scale-102 relative h-full w-full rounded-lg text-left [&>div]:h-full ${duplicateId === monster.id ? 'fusion-duplicate-shake' : ''} ${selected ? 'ring-2 ring-purple-400 shadow-[0_0_12px_#c084fc99]' : ''}`}>
                      <MonsterCard monster={monster} language={language} />
                      {selected && <span aria-label={text.selectedMonster} className="absolute right-1 top-1 rounded-full bg-purple-300 px-1 text-xs font-bold text-slate-950">✓</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </ListSection></div>
      {fusion.message && <dialog ref={dialogRef} onCancel={(event: SyntheticEvent<HTMLDialogElement>): void => {
        event.preventDefault()
        if (fusion.message?.kind === 'success' && closeButtonRef.current && getComputedStyle(closeButtonRef.current).visibility === 'hidden') return
        closeResult()
      }} aria-labelledby="fusion-result-title" className="fusion-dialog m-auto max-h-[90svh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-purple-400 bg-[#180d20] p-4 text-slate-100 backdrop:bg-black/70">
        <h2 id="fusion-result-title" className="mb-4 text-center text-xl font-bold">{resultTitle}</h2>
        {fusion.message.kind === 'success' && <div className="fusion-reveal">
          {/* The selected images are kept in the layout if the player navigates away. */}
          <div className="fusion-animation" aria-hidden="true">
            <div className="fusion-parent fusion-parent-left"><img src={fusion.message.parents[0].imagePath} alt="" /></div>
            <div className="fusion-parent fusion-parent-right"><img src={fusion.message.parents[1].imagePath} alt="" /></div>
            <div className="fusion-glow" />
          </div>
          <div className="fusion-result"><MonsterInfo monster={fusion.message.monster} language={language} /></div>
        </div>}
        <div className="mt-4 text-center"><button ref={closeButtonRef} type="button" onClick={closeResult} className={`min-h-11 rounded-lg bg-purple-400 px-5 font-semibold text-slate-950 ${fusion.message.kind === 'success' ? 'fusion-close' : ''}`}>{text.fusionBack}</button></div>
      </dialog>}
    </div>
  )
}

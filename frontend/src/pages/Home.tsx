import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, JSX, MouseEvent, SyntheticEvent } from 'react'
import { ApiError, getMonsterDetail, getPlayerMonsters, getSession } from '../api.ts'
import type { MonsterDetailData, PlayerMonster } from '../api.ts'
import { translations } from '../i18n.ts'
import type { Language } from '../i18n.ts'
import { useOutletContext } from 'react-router'
import type { GameContext } from '../GameLayout.tsx'

import { TypeTag } from '../components/TypeTag.tsx'
import { TierTag } from '../components/TierTag.tsx'
import { MonsterDetail } from '../components/home/MonsterDetail.tsx'
import { MonsterImage } from '../components/MonsterImage.tsx'
import { ListSection } from '../components/ListSection.tsx'

type HomeProps = { userId: string; language: Language; onSessionChanged: () => void }
type MonsterCheck = { attempt: number; status: 'error' } | { attempt: number; status: 'ready'; monsters: PlayerMonster[] }
type SortOrder = 'tierAscending' | 'tierDescending' | 'type'
type DetailCheck =
  | { userId: string; id: string; attempt: number; status: 'error' | 'notFound' }
  | { userId: string; id: string; attempt: number; status: 'ready'; detail: MonsterDetailData }

export function Home({ userId, language, onSessionChanged }: HomeProps): JSX.Element {
  const text = translations[language]
  const game = useOutletContext<GameContext>()
  const [attempt, setAttempt] = useState(0)
  const [check, setCheck] = useState<MonsterCheck | null>(null)
  const [sort, setSort] = useState<SortOrder>('tierDescending')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detailAttempt, setDetailAttempt] = useState(0)
  const [detailCheck, setDetailCheck] = useState<DetailCheck | null>(null)
  const [desktop, setDesktop] = useState((): boolean => window.matchMedia('(min-width: 768px)').matches)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const selectedButtonRef = useRef<HTMLButtonElement | null>(null)
  const [releaseTarget, setReleaseTarget] = useState<PlayerMonster | null>(null)
  const releaseDialogRef = useRef<HTMLDialogElement>(null)

  useEffect((): (() => void) | undefined => {
    if (!releaseTarget) return
    const dialog = releaseDialogRef.current
    if (!dialog) return
    dialog.showModal()
    return (): void => { dialog.close() }
  }, [releaseTarget])

  useEffect((): (() => void) => {
    const query = window.matchMedia('(min-width: 768px)')
    function updateScreen(): void { setDesktop(query.matches) }
    query.addEventListener('change', updateScreen)
    updateScreen()
    return (): void => query.removeEventListener('change', updateScreen)
  }, [])

  useEffect((): (() => void) | undefined => {
    if (!selectedId || desktop) return
    const dialog = dialogRef.current
    if (!dialog) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.showModal()
    return (): void => {
      dialog.close()
      document.body.style.overflow = previousOverflow
    }
  }, [selectedId, desktop])

  useEffect((): (() => void) | undefined => {
    if (!selectedId) return
    let active = true
    const controller = new AbortController()
    const id = selectedId
    async function loadDetail(): Promise<void> {
      try {
        const detail = await getMonsterDetail(id, controller.signal)
        if (active) setDetailCheck({ userId, id, attempt: detailAttempt, status: 'ready', detail })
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
        if (!active) return
        const status = error instanceof ApiError && error.status === 404 ? 'notFound' : 'error'
        setDetailCheck({ userId, id, attempt: detailAttempt, status })
      }
    }
    void loadDetail()
    return (): void => { active = false; controller.abort() }
  }, [selectedId, detailAttempt, userId, onSessionChanged])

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

  const checking = check === null || check.attempt !== attempt
  let monsters = !checking && check.status === 'ready' ? [...check.monsters] : []
  if (game.recovery.status === 'ready') monsters = [...game.recovery.monsters]
  monsters.sort((a: PlayerMonster, b: PlayerMonster): number => {
    let order = 0
    if (sort === 'tierAscending') order = a.tier - b.tier
    if (sort === 'tierDescending') order = b.tier - a.tier
    if (sort === 'type') order = a.type.localeCompare(b.type, 'en')
    const firstName = language === 'es' ? a.nameEs : a.nameEn
    const secondName = language === 'es' ? b.nameEs : b.nameEn
    return order || firstName.localeCompare(secondName, language) || a.id.localeCompare(b.id, 'en')
  })
  const types: Record<string, string> = { normal: text.typeNormal, slime: text.typeSlime, fur: text.typeFur, wings: text.typeWings, scales: text.typeScales, quills: text.typeQuills, synthetic: text.typeSynthetic }
  const tiers = ['', 'D', 'C', 'B', 'A', 'S', 'S+']
  const detailPending = !detailCheck || detailCheck.userId !== userId || detailCheck.id !== selectedId || detailCheck.attempt !== detailAttempt
  let currentDetail: DetailCheck | { status: 'loading' } = { status: 'loading' }
  if (detailCheck && detailCheck.userId === userId) {
    if (!detailPending || detailCheck.status === 'ready') currentDetail = detailCheck
  }

  function closeDetail(): void {
    setSelectedId(null)
    setDetailCheck(null)
    requestAnimationFrame((): void => selectedButtonRef.current?.focus())
  }

  function retryDetail(): void {
    setDetailAttempt((previous: number): number => previous + 1)
  }

  function confirmRelease(): void {
    if (!releaseTarget || detailPending || releaseTarget.id !== selectedId) return
    const id = releaseTarget.id
    setReleaseTarget(null)
    setSelectedId(null)
    setDetailCheck(null)
    game.release(id)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-2 md:gap-4">
    <ListSection title={text.myMonsters} headingId="monsters-heading" headingLevel="h1" icon="/icons/mon_icon1.png" sortControl={
        <label className="flex items-center gap-2 text-sm">
          <span className="sr-only">{text.sortMonsters}</span>

          <select value={sort} onChange={changeSort} className="rounded-sm text-xs text-center border border-purple-400/40 bg-[#1b1d2b] px-3 py-2 text-slate-300">
            <option value="tierAscending">{text.tierAscending}</option>
            <option value="tierDescending">{text.tierDescending}</option>
            <option value="type">{text.sortByType}</option>
          </select>

        </label>
      }>

      {!checking && check.status === 'error' && <div className="space-y-2"><p role="alert">{text.monstersError}</p><button type="button" onClick={(): void => setAttempt((previous: number): number => previous + 1)} className="min-h-11 rounded border border-purple-400 px-3">{text.retry}</button></div>}
      {!checking && check.status === 'ready' && monsters.length === 0 && <p className='m-auto text-sm text-slate-300'>{text.noMonsters}</p>}
      {monsters.length > 0 && (
        <div tabIndex={0} aria-label={text.myMonsters} dir="rtl" className="min-h-0 flex-1 overflow-y-auto">
          <ul dir="ltr" className="grid grid-cols-1 gap-2 px-2">
            {monsters.map((monster: PlayerMonster): JSX.Element => {
              const name = language === 'es' ? monster.nameEs : monster.nameEn
              const stats = [
                { label: text.monsterHp, icon: '/icons/icon_hp.png', value: monster.maxHp },
                { label: text.monsterAttack, icon: '/icons/icon_atk.png', value: monster.atk },
                { label: text.monsterSpeed, icon: '/icons/icon_spd.png', value: monster.spd },
                { label: text.monsterAim, icon: '/icons/icon_aim.png', value: `${Math.round(70 + Math.min(monster.aim, 13) * 25 / 13)}%` },
              ]
              return (

                <li key={monster.id} className="min-w-0">
                  <button type="button" onClick={(event: MouseEvent<HTMLButtonElement>): void => { selectedButtonRef.current = event.currentTarget; setSelectedId(monster.id); setDetailAttempt((previous: number): number => previous + 1) }} aria-pressed={selectedId === monster.id}
                    className={`tier-${tiers[monster.tier]} flex w-full min-w-0 items-center overflow-hidden rounded-lg border border-[#39374f] border-l-3 border-l-[var(--tier-color,#94a3b8)] bg-[#171925] text-left hover:cursor-pointer hover:scale-101`}>
                    
                    <MonsterImage src={monster.imagePath} alt="" className="h-20 w-20 shrink-0 object-cover" />

                    <div className="min-w-0 flex-1 px-2 py-1">
                      <div className="flex flex-wrap items-center gap-2 border-b border-slate-600 pb-1">
                        <span className="min-w-0 flex-1 break-words text-xs">{name}</span>
                        <TierTag tier={tiers[monster.tier]} ></TierTag>
                        <TypeTag type={monster.type} label={Object.hasOwn(types, monster.type) ? types[monster.type] : monster.type} textVisible={true}></TypeTag>
                      </div>
                      
                      <div className="flex flex-wrap justify-between gap-x-1 gap-y-1 pt-1">
                        {stats.map((stat: { label: string; icon: string; value: number | string }): JSX.Element =>  <span key={stat.label} aria-label={`${stat.label}: ${stat.value}`} className="flex items-center gap-1 text-xs"><img src={stat.icon} alt="" className="h-4 w-4 object-contain" />{stat.value}</span>)}
                      </div>
                    </div>

                    <img src="/icons/icon_arrow.png" alt="" className="mx-1 h-5 w-2" />
                  </button>
                </li>
                
              )
            })}
          </ul>
        </div>
      )}
    </ListSection>
    
    {desktop && <aside aria-label={text.monsterDetails} aria-busy={Boolean(selectedId) && detailPending} tabIndex={0} className="min-h-0 min-w-0 overflow-y-auto">
      <MonsterDetail state={selectedId ? currentDetail : { status: 'empty' }} language={language} onRetry={retryDetail} onBack={closeDetail} onRelease={setReleaseTarget} releaseDisabled={detailPending || game.releaseBusy || game.releaseRecovery !== 'idle'} />
    </aside>}
    {!desktop && selectedId && (
      <dialog ref={dialogRef} onCancel={(event: SyntheticEvent<HTMLDialogElement>): void => { event.preventDefault(); closeDetail() }} aria-labelledby="monster-details-heading" className="monster-detail-dialog m-0 h-[100svh] max-h-none w-full max-w-none border-0 bg-[#0d0f17] px-1 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-slate-100 backdrop:bg-black/70">
        <MonsterDetail state={currentDetail} language={language} onRetry={retryDetail} onBack={closeDetail} onRelease={setReleaseTarget} releaseDisabled={detailPending || game.releaseBusy || game.releaseRecovery !== 'idle'} />
      </dialog>
    )}
    {releaseTarget && <dialog ref={releaseDialogRef} onCancel={(event: SyntheticEvent<HTMLDialogElement>): void => { event.preventDefault(); setReleaseTarget(null) }} aria-labelledby="release-confirm-title" aria-describedby="release-confirm-text" className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border border-[#39374f] bg-[#171925] p-4 text-slate-100 backdrop:bg-black/70">
      <h2 id="release-confirm-title" className="mb-3 text-center text-xl font-semibold">{text.releaseConfirmTitle}</h2>
      <p id="release-confirm-text" className="text-center text-sm">{text.releaseConfirmText}</p>
      <div className="mt-4 flex justify-center gap-3"><button type="button" onClick={(): void => setReleaseTarget(null)} className="min-h-11 rounded border border-purple-400 px-4">{text.cancel}</button><button type="button" disabled={detailPending || releaseTarget.id !== selectedId} onClick={confirmRelease} className="min-h-11 rounded bg-purple-400 px-4 font-semibold text-slate-950">{text.release}</button></div>
    </dialog>}
    </div>
  )
}








export type MonsterItemProps = {id:string,imagePath:string,}

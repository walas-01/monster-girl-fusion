import { useEffect, useRef, useState } from 'react'
import type { JSX, SyntheticEvent } from 'react'
import { useOutletContext } from 'react-router'
import { ApiError, getPlayerEggs, getSession } from '../api.ts'
import type { EggInventory, PlayerEgg } from '../api.ts'
import type { EggContext } from '../GameLayout.tsx'
import { translations } from '../i18n.ts'
import type { Language } from '../i18n.ts'


import { MonsterInfo } from '../components/MonsterInfo.tsx'
import { TierTag } from '../components/TierTag.tsx'

type EggsProps = { userId: string; language: Language; onSessionChanged: () => void }
type InventoryCheck = { attempt: number; status: 'error' } | { attempt: number; status: 'ready'; inventory: EggInventory; receivedAt: number }

// A card only presents the server's timestamps; it never decides the result.
function EggCard({ egg, now, language, blocked, onHatch, onDiscard }: {
  egg: PlayerEgg; now: number; language: Language; blocked: boolean
  onHatch: () => void; onDiscard: () => void
}): JSX.Element {
  const text = translations[language]
  const seconds = Math.max(0, Math.ceil((egg.readyAt - now) / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remaining = `${hours > 0 ? `${hours}:` : ''}${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
  const duration = egg.readyAt - egg.createdAt
  const progress = duration <= 0 ? 100 : Math.max(0, Math.min(100, Math.floor((now - egg.createdAt) * 100 / duration)))
  const tiers = ['', 'D', 'C', 'B', 'A']

  return (
    <article className={`tier-${tiers[egg.tier]} relative flex h-full flex-col gap-2 rounded-xl border border-[#39374f] border-b-3 border-b-[var(--tier-color,#94a3b8)] bg-[#171925] p-2`}>
      
      <img src={egg.imagePath} alt="" className="h-20 w-full object-contain sm:h-30"/>

      <span aria-label={`${text.tierLabel}: ${tiers[egg.tier]}`} className="absolute left-1 top-1">
        <TierTag tier={tiers[egg.tier]} />
      </span>

      <button type="button" disabled={blocked} onClick={onDiscard} aria-label={`${text.discardEgg} ${tiers[egg.tier]}`}
        className="hover:cursor-pointer hover:scale-105 flex items-center justify-center absolute right-1 top-1 min-h-7 min-w-7 rounded border border-purple-400/40 text-lg disabled:opacity-40">
        <img src={"/icons/trash_icon.png"} alt="" className="h-4 object-contain"/>
      </button>

      {seconds === 0 ? (
        <button type="button" disabled={blocked} onClick={onHatch} className="mt-auto min-h-8 rounded-lg bg-purple-400 px-2 font-semibold text-slate-950 disabled:opacity-40 hover:cursor-pointer">{text.hatch}</button>
      ) : (
        <div className="mt-auto space-y-1 text-xs sm:text-sm">
          <p>{text.eggRemaining} <span className="tabular-nums">{remaining}</span></p>
          <div className="flex items-center gap-1"><progress aria-label={text.eggProgress} value={progress} max={100} className="h-1 min-w-0 flex-1 overflow-hidden rounded bg-slate-700 [&::-webkit-progress-bar]:bg-slate-700 [&::-webkit-progress-value]:bg-purple-400 [&::-moz-progress-bar]:bg-purple-400" /><span>{progress}%</span></div>
        </div>
      )}
    </article>
  )
}



export function Eggs({ userId, language, onSessionChanged }: EggsProps): JSX.Element {
  const text = translations[language]
  const game = useOutletContext<EggContext>()
  const [attempt, setAttempt] = useState(0)
  const [check, setCheck] = useState<InventoryCheck | null>(null)
  const [clock, setClock] = useState((): number => Date.now())
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  // Hooks: reload safely on account changes and keep the visual clock moving.
  useEffect((): (() => void) | undefined => {
    if (game.eggBusy || game.eggRecovery.status === 'loading' || game.eggRecovery.status === 'error') return
    let active = true
    const controller = new AbortController()
    async function loadEggs(): Promise<void> {
      try {
        const inventory = await getPlayerEggs(controller.signal)
        if (active) setCheck({ attempt, status: 'ready', inventory, receivedAt: Date.now() })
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
            // A failed session check does not confirm logout.
          }
        }
        if (active) setCheck({ attempt, status: 'error' })
      }
    }
    void loadEggs()
    return (): void => { active = false; controller.abort() }
  }, [attempt, userId, onSessionChanged, game.eggBusy, game.eggRecovery.status])

  useEffect((): (() => void) => {
    function updateClock(): void { setClock(Date.now()) }
    const timer = window.setInterval(updateClock, 1000)
    document.addEventListener('visibilitychange', updateClock)
    return (): void => { window.clearInterval(timer); document.removeEventListener('visibilitychange', updateClock) }
  }, [])

  const showingDialog = confirmId !== null || game.eggMessage !== null
  useEffect((): (() => void) | undefined => {
    if (!showingDialog) return
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    return (): void => { dialog.close() }
  }, [showingDialog])

  // Methods: closing restores focus even if the original egg was consumed.
  function closeDialog(): void {
    setConfirmId(null)
    game.dismissEggMessage()
    requestAnimationFrame((): void => headingRef.current?.focus())
  }

  function confirmDiscard(): void {
    if (!confirmId) return
    game.mutateEgg(confirmId, 'discard')
    setConfirmId(null)
  }

  const checking = check === null || check.attempt !== attempt
  let data = !checking && check.status === 'ready' ? check : null
  if (game.eggRecovery.status === 'ready' && (!data || game.eggRecovery.receivedAt >= data.receivedAt)) {
    data = { attempt, ...game.eggRecovery }
  }
  if (game.eggBusy || game.eggRecovery.status === 'loading' || game.eggRecovery.status === 'error') data = null
  const blocked = game.eggBusy || game.eggRecovery.status === 'loading' || game.eggRecovery.status === 'error' || game.busy || game.recovery.status === 'loading' || game.recovery.status === 'error'
  const now = data ? data.inventory.serverTime + Math.max(0, clock - data.receivedAt) : clock
  const message = game.eggMessage
  let messageText = text.eggActionError
  if (message?.kind === 'hatch') messageText = text.eggHatched
  if (message?.kind === 'discard') messageText = text.eggDiscarded
  if (message?.kind === 'uncertain') messageText = text.eggUncertain
  if (message?.kind === 'notReady') messageText = text.eggNotReady
  if (message?.kind === 'full') messageText = text.eggFull
  if (message?.kind === 'unavailable') messageText = text.eggUnavailable
  if (message?.kind === 'stale') messageText = text.eggStale

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3">
      
      <div className={'flex flex-wrap items-center gap-3 border-t-2 border-x border-[#38344B] bg-[#171925] py-2 px-5 rounded-t-xl'}>
        <img src={'/icons/egg_page_icon.png'} alt="" className="h-8 w-8" />
        <div className="flex flex-col justify-around">
          <p className='text-sm font-semibold h-4'>{text.myEggs}</p>
          {data && <p className='text-xs text-purple-200'>{data.inventory.eggs.length} / { data.inventory.capacity}</p>}
        </div>
      </div>

      {(game.eggBusy || game.eggRecovery.status === 'loading') && <p role="status">{text.eggRecovering}</p>}
      {game.eggRecovery.status === 'error' && <div><p role="alert">{text.eggRecoveryError}</p><button type="button" onClick={game.retryEggRecovery} className="min-h-11 rounded border border-purple-400 px-3">{text.retry}</button></div>}
      {!data && checking && <p role="status">{text.loadingEggs}</p>}
      {!data && !checking && check.status === 'error' && <div><p role="alert">{text.eggsError}</p><button type="button" onClick={(): void => setAttempt((value: number): number => value + 1)} className="min-h-11 rounded border border-purple-400 px-3">{text.retry}</button></div>}
      {data && !blocked && data.inventory.eggs.length === 0 && <p className='m-auto text-sm text-slate-300'>{text.noEggs}</p>}
      {data && <ul className="grid min-h-0 grid-cols-2 sm:grid-cols-4 content-start gap-2 overflow-y-auto sm:grid-cols-3 md:grid-cols-4">
        {data.inventory.eggs.map((egg: PlayerEgg): JSX.Element => <li key={egg.id}><EggCard egg={egg} now={now} language={language} blocked={blocked} onHatch={(): void => game.mutateEgg(egg.id, 'hatch')} onDiscard={(): void => setConfirmId(egg.id)} /></li>)}
      </ul>}

      {showingDialog && <dialog ref={dialogRef} onCancel={(event: SyntheticEvent<HTMLDialogElement>): void => {
        event.preventDefault()
        // Keep Escape consistent with the hidden button during the reveal.
        if (message?.kind === 'hatch' && closeButtonRef.current && getComputedStyle(closeButtonRef.current).visibility === 'hidden') return
        closeDialog()
      }} aria-labelledby="egg-dialog-title" className="egg-dialog m-auto max-h-[90svh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-[#39374f]  bg-[#171925 p-4 text-slate-100 backdrop:bg-black/70">
        <h2 id="egg-dialog-title" className="mb-4 text-center text-xl font-semi-bold">{confirmId ? text.discardConfirm : messageText}</h2>
        
        {message?.kind === 'hatch' && (
          <div className="hatch-reveal">
            {/* Both images share the same canvas, so their edges stay aligned. */}
            <div className="hatch-animation" aria-hidden="true">
              <div className="hatch-glow" />
              <div className="hatch-shell">
                <img className="hatch-shell-bottom" src="/eggs/eggshell_bottom.png" alt="" />
                <img className="hatch-shell-top" src="/eggs/eggshell_top.png" alt="" />
              </div>
            </div>
            <div className="hatch-result"><MonsterInfo monster={message.monster} language={language} /></div>
          </div>
        )}
        {message?.kind === 'discard' && 
          <div>
            <ul className="flex gap-5 items-center justify-center">
              <li className='resource-pop flex items-center'><img src="/icons/crystal_icon.png" alt="crystal" className='w-10'/>  {message.resources.crystals}</li>
              <li className='resource-pop flex items-center'><img src="/icons/mushroom_icon.png" alt="crystal" className='w-10'/> {message.resources.mushrooms}</li>
              <li className='resource-pop flex items-center'><img src="/icons/souls_icon2.png" alt="crystal" className='w-10'/> {message.resources.souls}</li>
            </ul>

          </div>
          }
        <div className="mt-4 flex justify-center gap-3"><button ref={closeButtonRef} type="button" onClick={closeDialog} className={`min-h-11 rounded border border-purple-400 px-4 ${message?.kind === 'hatch' ? 'hatch-close' : ''}`}>{confirmId ? text.cancel : text.fusionBack}</button>{confirmId && <button type="button" onClick={confirmDiscard} disabled={blocked} className="min-h-11 rounded bg-purple-400 px-4 font-semibold text-slate-950">{text.discardEgg}</button>}</div>
      </dialog>}
    </section>
  )
}

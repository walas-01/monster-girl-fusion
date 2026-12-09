import { useEffect, useRef, useState } from 'react'
import type { JSX, KeyboardEvent } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { ApiError, fuseMonsters, getPlayerMonsters, getPlayerSummary, getSession } from './api.ts'
import type { PlayerMonster, PlayerSummary } from './api.ts'
import { translations } from './i18n.ts'
import type { Language } from './i18n.ts'

type SummaryCheck =
  | { attempt: number; status: 'error' }
  | { attempt: number; status: 'ready'; summary: PlayerSummary }

type FusionMessage = { kind: 'success'; monster: PlayerMonster } | { kind: 'no_recipe' | 'uncertain' | 'error' | 'stale' }
type Recovery = { status: 'idle' | 'loading' | 'error' } | { status: 'ready'; monsters: PlayerMonster[]; summary: PlayerSummary }
export type FusionContext = {
  busy: boolean
  recovery: Recovery
  message: FusionMessage | null
  fuse: (first: string, second: string) => void
  retryRecovery: () => void
  dismissMessage: () => void
}

type GameLayoutProps = {
  userId: string
  username: string
  language: Language
  languageControl: JSX.Element
  onSignOut: () => void
  signOutFailed: boolean
  onSessionChanged: () => void
  checkingRoute: boolean
}

export function GameLayout({ userId, username, language, languageControl, onSignOut, signOutFailed, onSessionChanged, checkingRoute }: GameLayoutProps): JSX.Element {
  const text = translations[language]
  const location = useLocation()
  const [summaryAttempt, setSummaryAttempt] = useState(0)
  const [summaryCheck, setSummaryCheck] = useState<SummaryCheck | null>(null)
  const userDialogRef = useRef<HTMLDialogElement>(null)
  const userButtonRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const [fusionBusy, setFusionBusy] = useState(false)
  const [fusionMessage, setFusionMessage] = useState<FusionMessage | null>(null)
  const [recovery, setRecovery] = useState<Recovery>({ status: 'idle' })
  const fusionLock = useRef(false)
  const active = useRef(true)

  useEffect((): (() => void) => {
    active.current = true
    return (): void => { active.current = false }
  }, [])

  async function recoverFusion(): Promise<void> {
    if (fusionLock.current) return
    fusionLock.current = true
    setRecovery({ status: 'loading' })
    try {
      const [monsters, updatedSummary] = await Promise.all([getPlayerMonsters(), getPlayerSummary()])
      if (active.current) setRecovery({ status: 'ready', monsters, summary: updatedSummary })
    } catch (error) {
      if (!active.current) return
      if (error instanceof ApiError && error.status === 401) {
        try {
          const session = await getSession()
          if (!active.current) return
          if (session.status !== 'authenticated' || session.user.id !== userId) {
            onSessionChanged()
            return
          }
        } catch {
          // A failed session check does not prove logout.
        }
      }
      if (active.current) setRecovery({ status: 'error' })
    } finally {
      fusionLock.current = false
    }
  }

  async function startFusion(first: string, second: string): Promise<void> {
    if (fusionLock.current || recovery.status === 'loading' || recovery.status === 'error') return
    fusionLock.current = true
    setFusionBusy(true)
    let shouldRecover = false
    try {
      const result = await fuseMonsters(first, second)
      if (!active.current) return
      if (result.outcome === 'success') {
        setFusionMessage({ kind: 'success', monster: result.monster })
        shouldRecover = true
      } else {
        setFusionMessage({ kind: 'no_recipe' })
      }
    } catch (error) {
      if (!active.current) return
      if (error instanceof ApiError && error.status === 401) {
        onSessionChanged()
      } else if (error instanceof ApiError && ((error.status === 400 && error.code === 'INVALID_INPUT') || (error.status === 403 && ['ORIGIN_REJECTED', 'INVALID_CSRF_TOKEN'].includes(error.code)) || (error.status === 404 && error.code === 'NOT_FOUND'))) {
        setFusionMessage({ kind: error.status === 404 ? 'stale' : 'error' })
        if (error.status === 404) shouldRecover = true
      } else {
        setFusionMessage({ kind: 'uncertain' })
        shouldRecover = true
      }
    } finally {
      fusionLock.current = false
      if (active.current) {
        setFusionBusy(false)
        if (shouldRecover) void recoverFusion()
      }
    }
  }

  function openUserMenu(): void {
    userDialogRef.current?.showModal()
    closeButtonRef.current?.focus()
  }

  function closeUserMenu(): void {
    userDialogRef.current?.close()
  }

  function restoreUserFocus(): void {
    userButtonRef.current?.focus()
  }

  function keepFocusInUserMenu(event: KeyboardEvent<HTMLDialogElement>): void {
    if (event.key !== 'Tab') return
    const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled)')
    const first = controls[0]
    const last = controls[controls.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }

  useEffect((): (() => void) => {
    let active = true
    const controller = new AbortController()

    async function loadSummary(): Promise<void> {
      try {
        const summary = await getPlayerSummary(controller.signal)
        if (active) setSummaryCheck({ attempt: summaryAttempt, status: 'ready', summary })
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
            // An unavailable session check is not proof of logout.
          }
        }
        if (active) setSummaryCheck({ attempt: summaryAttempt, status: 'error' })
      }
    }

    void loadSummary()
    return (): void => {
      active = false
      controller.abort()
    }
  }, [userId, summaryAttempt, onSessionChanged])

  function refreshSummary(): void {
    setSummaryAttempt((previous: number): number => previous + 1)
  }

  const checking = summaryCheck === null || summaryCheck.attempt !== summaryAttempt
  let summary = !checking && summaryCheck.status === 'ready' ? summaryCheck.summary : null
  if (recovery.status === 'loading' || recovery.status === 'error') summary = null
  if (recovery.status === 'ready') summary = recovery.summary
  const resources = [
    { label: text.crystals, icon: '/icons/crystal_icon.png', amount: summary?.resources.crystals },
    { label: text.mushrooms, icon: '/icons/mushroom_icon.png', amount: summary?.resources.mushrooms },
    { label: text.souls, icon: '/icons/souls_icon2.png', amount: summary?.resources.souls },
  ]
  const navigation = [
    { label: text.home, icon: '/icons/home_icon.png', path: '/' },
    { label: text.eggs, icon: '/icons/egg_page_icon.png', path: null },
    { label: text.fusion, icon: '/icons/fusion_icon.png', path: '/fusion' },
    { label: text.expeditions, icon: '/icons/expedition_page_icon.png', path: null },
  ]

  let pageContent = <Outlet context={{ busy: fusionBusy, recovery, message: fusionMessage, fuse: (first: string, second: string): void => { void startFusion(first, second) }, retryRecovery: (): void => { void recoverFusion() }, dismissMessage: (): void => setFusionMessage(null) } satisfies FusionContext} />
  if (checkingRoute) {
    pageContent = <p role="status">{text.checkingSession}</p>
  } else if (location.pathname !== '/fusion' && (fusionBusy || recovery.status === 'loading')) {
    pageContent = <p role="status">{fusionBusy ? text.fusionWorking : text.fusionRecovering}</p>
  } else if (location.pathname !== '/fusion' && recovery.status === 'error') {
    pageContent = <div><p role="alert">{text.fusionRecoveryError}</p><button type="button" onClick={(): void => { void recoverFusion() }} className="min-h-11 rounded border border-purple-400 px-3">{text.retry}</button></div>
  }

  return (
    <div className="flex h-svh flex-col bg-[#0d0f17] text-slate-100">
      
      <header className="z-10 shrink-0 bg-[#1b1d2b] px-4 py-3 shadow-sm">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button ref={userButtonRef} type="button" onClick={openUserMenu} aria-label={text.openUserMenu} aria-haspopup="dialog" className="shrink-0 rounded-full">
              <img src="/icons/witch_icon.png" alt="" className="h-12 w-12 rounded-full border-2 border-purple-400 object-cover" />
            </button>
            <div className="min-w-0">
              <p className="break-all font-semibold">{username}</p>
              <div className='flex items-center gap-1'>
                <img src="/icons/mon_icon1.png" alt="" className="h-6 w-6 rounded-full" />
                <p aria-label={`${text.monsters}: ${summary ? summary.monsterCount : '—'}`} className="text-xs text-slate-300"> {summary ? summary.monsterCount : '—'}</p>
              </div>
            </div>
          </div>
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {resources.map((resource: { label: string; icon: string; amount: number | undefined }): JSX.Element => (
              <li key={resource.label} aria-label={`${resource.label}: ${resource.amount ?? '—'}`} className="flex items-center gap-1 font-semibold">
                <img src={resource.icon} alt="" className="h-7 w-7 object-contain" />
                <span>{resource.amount ?? '—'}</span>
              </li>
            ))}
          </ul>
        </div>
        {checking && <p role="status" className="mx-auto mt-2 max-w-5xl text-sm text-slate-300">{text.loadingSummary}</p>}
        {!checking && summaryCheck.status === 'error' && (
          <div className="mx-auto mt-2 flex max-w-5xl flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-slate-300">{text.summaryError}</p>
            <button type="button" onClick={refreshSummary} className="min-h-11 rounded border border-purple-400 px-3">{text.retry}</button>
          </div>
        )}
      </header>

      <main className={`mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col pb-3 pt-4 ${location.pathname === '/fusion' ? 'px-2' : 'px-4'}`}>
        {signOutFailed && <p role="alert" className="mt-2 text-slate-300">{text.signOutError}</p>}
        {pageContent}
      </main>

      <dialog ref={userDialogRef} onClose={restoreUserFocus} onKeyDown={keepFocusInUserMenu} aria-labelledby="user-menu-title" className="m-auto w-[calc(100%-3rem)] max-w-sm rounded-lg border border-purple-400 bg-[#180d20] p-5 text-slate-100 backdrop:bg-black/70">
        <div className="flex justify-end">
          <button ref={closeButtonRef} type="button" onClick={closeUserMenu} aria-label={text.closeUserMenu} className="min-h-11 min-w-11 rounded-lg border border-purple-400 text-xl">×</button>
        </div>
        <div className="flex flex-col items-center gap-4 pb-2">
          <img src="/icons/witch_icon.png" alt="" className="h-24 w-24 rounded-full border border-purple-200 object-cover" />
          <h2 id="user-menu-title" className="break-all text-center text-2xl font-semibold"><span className="sr-only">{text.userMenu}: </span>{username}</h2>
          <div className="w-full rounded-lg border border-purple-400/40 p-3">{languageControl}</div>
          <button type="button" onClick={onSignOut} className="mt-5 min-h-11 w-full max-w-48 rounded-lg bg-purple-400 px-4 py-2 font-semibold text-slate-950">{text.signOut}</button>
        </div>
      </dialog>

      <nav aria-label={text.navigation} className="z-10 shrink-0 rounded-t-xl border border-[#39374f] bg-[#1b1d2b] px-2 pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto grid max-w-5xl grid-cols-4">
          {navigation.map((item: { label: string; icon: string; path: string | null }): JSX.Element => (
            <li key={item.label} className="min-w-0 text-center">
              {item.path ? (
                <Link to={item.path} aria-current={location.pathname === item.path ? 'page' : undefined} className={`flex min-h-16 w-full flex-col items-center justify-center gap-1 px-1 text-xs ${location.pathname === item.path ? 'text-purple-300' : 'text-slate-300'}`}>
                  <img src={item.icon} alt="" className="h-7 w-7 object-contain" />
                  <span className="break-words">{item.label}</span>
                </Link>
              ) : (
                <button type="button" disabled className="flex min-h-16 w-full flex-col items-center justify-center gap-1 px-1 text-xs text-slate-500 opacity-60">
                  <img src={item.icon} alt="" className="h-7 w-7 object-contain" />
                  <span className="break-words">{item.label}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      </nav>
    </div>
  )
}

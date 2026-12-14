import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent, JSX } from 'react'
import { getInitialLanguage, saveLanguage, translations } from './i18n.ts'

import { Link, Navigate, Route, Routes, useLocation } from 'react-router'
import { Home } from './pages/Home.tsx'
import { Fusion } from './pages/Fusion.tsx'
import { Eggs } from './pages/Eggs.tsx'
import { Login } from './pages/Login.tsx'
import { GameLayout } from './GameLayout.tsx'
import { ApiError, completeUsername, getSession, signInWithGoogle, signOut } from './api.ts'
import type { AuthSession } from './api.ts'

type SessionCheck =
  | { locationKey: string; attempt: number; status: 'error' }
  | { locationKey: string; attempt: number; status: 'ready'; session: AuthSession }

export function App(): JSX.Element {
  const [language, setLanguage] = useState(getInitialLanguage)
  const text = translations[language]
  const [sessionCheck, setSessionCheck] = useState<SessionCheck | null>(null)
  const [sessionAttempt, setSessionAttempt] = useState(0)
  const [signingIn, setSigningIn] = useState<string | null>(null)
  const [signInFailed, setSignInFailed] = useState<string | null>(null)
  const signInRequest = useRef<AbortController | null>(null)
  const usernameRequest = useRef<AbortController | null>(null)
  const signOutRequest = useRef<AbortController | null>(null)
  const [signingOut, setSigningOut] = useState<string | null>(null)
  const [signOutFailed, setSignOutFailed] = useState<string | null>(null)
  const [usernameSubmitting, setUsernameSubmitting] = useState<string | null>(null)
  const [usernameError, setUsernameError] = useState<'invalid' | 'taken' | 'other' | null>(null)
  const location = useLocation()
  const [username, setUsername] = useState('')


  useEffect((): (() => void) => {
    return (): void => {
      signInRequest.current?.abort()
      signInRequest.current = null
      usernameRequest.current?.abort()
      usernameRequest.current = null
      signOutRequest.current?.abort()
      signOutRequest.current = null
    }
  }, [location.key])

  useEffect((): (() => void) => {
    let active = true

    getSession().then((session: AuthSession): void => {
      if (active) {
        setSessionCheck({ locationKey: location.key, attempt: sessionAttempt, status: 'ready', session })
        if (session.status !== 'pending_username') {
          setUsername('')
          setUsernameError(null)
        }
        if (session.status === 'anonymous') {
          setSignOutFailed(null)
        }
      }
    }).catch((): void => {
      if (active) {
        setSessionCheck({ locationKey: location.key, attempt: sessionAttempt, status: 'error' })
      }
    })

    return (): void => {
      active = false
    }
  }, [location.key, sessionAttempt])

  useEffect((): void => { // cuando cambie el estado de idioma, modifica el lenguage
    document.documentElement.lang = language
    document.title = text.documentTitle
  }, [language, text.documentTitle])

  function handleLanguageChange(event: ChangeEvent<HTMLSelectElement>): void {
    const selectedLanguage = event.currentTarget.value

    if (selectedLanguage === 'en' || selectedLanguage === 'es') {
      setLanguage(selectedLanguage)
      saveLanguage(selectedLanguage)
    }
  }

  const retrySession = useCallback((): void => {
    setSessionAttempt((previous: number): number => previous + 1)
  }, [])

  function handleUsernameChange(value: string): void {
    setUsername(value)
    setUsernameError(null)
  }

  async function handleUsernameSubmit(value: string): Promise<void> {
    if (usernameRequest.current) {
      return
    }

    const controller = new AbortController()
    usernameRequest.current = controller
    setUsernameSubmitting(location.key)
    setUsernameError(null)

    try {
      await completeUsername(value, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof ApiError && error.code === 'INVALID_USERNAME') {
          setUsernameError('invalid')
        } else if (error instanceof ApiError && error.code === 'USERNAME_TAKEN') {
          setUsernameError('taken')
        } else {
          setUsernameError('other')
        }
      }
    } finally {
      if (usernameRequest.current === controller) {
        usernameRequest.current = null
        setUsernameSubmitting(null)
        // The account may already exist even if its response was lost.
        setSessionAttempt((previous: number): number => previous + 1)
      }
    }
  }

  async function handleSignOut(): Promise<void> {
    if (signOutRequest.current) {
      return
    }

    const controller = new AbortController()
    signOutRequest.current = controller
    setSigningOut(location.key)
    setSignOutFailed(null)

    try {
      await signOut(controller.signal)
    } catch {
      if (!controller.signal.aborted) {
        setSignOutFailed(location.key)
      }
    } finally {
      if (signOutRequest.current === controller) {
        signOutRequest.current = null
        setSigningOut(null)
        // A lost response does not tell us whether logout succeeded.
        setSessionAttempt((previous: number): number => previous + 1)
      }
    }
  }

  const handleGoogleCredential = useCallback(async (credential: string): Promise<void> => {
    if (signInRequest.current) {
      return
    }

    const controller = new AbortController()
    signInRequest.current = controller
    setSigningIn(location.key)
    setSignInFailed(null)

    try {
      await signInWithGoogle(credential, controller.signal)
    } catch {
      if (!controller.signal.aborted) {
        setSignInFailed(location.key)
      }
    } finally {
      if (signInRequest.current === controller) {
        signInRequest.current = null
        setSigningIn(null)
        // The mutation might have succeeded even if its response was lost.
        setSessionAttempt((previous: number): number => previous + 1)
      }
    }
  }, [location.key])

  const checking = sessionCheck === null
    || sessionCheck.locationKey !== location.key
    || sessionCheck.attempt !== sessionAttempt
  const keepGameLayout = checking && sessionCheck?.status === 'ready'
    && sessionCheck.session.status === 'authenticated'
    && sessionCheck.attempt === sessionAttempt
    && (location.pathname === '/' || location.pathname === '/fusion' || location.pathname === '/eggs')

  const languageControl = (
    <div className="flex justify-between flex-wrap items-center gap-3 w-full">
      <label htmlFor="language" className="text-sm font-medium text-purple-200">{text.languageLabel}</label>
      <select id="language" value={language} onChange={handleLanguageChange} className="min-h-11 rounded-lg border border-purple-400/40 bg-purple-800 px-3 py-2 text-base text-slate-100">
        <option value="en" lang="en">{text.englishOption}</option>
        <option value="es" lang="es">{text.spanishOption}</option>
      </select>
    </div>
  )

  let gameHome = false
  let routeContent: JSX.Element
  if (signingOut === location.key) {
    routeContent = <p role="status" className="text-base leading-relaxed text-slate-300">{text.signingOut}</p>
  } else if (usernameSubmitting === location.key) {
    routeContent = <p role="status" className="text-base leading-relaxed text-slate-300">{text.usernameSubmitting}</p>
  } else if (signingIn === location.key) {
    routeContent = <p role="status" className="text-base leading-relaxed text-slate-300">{text.signingIn}</p>
  } else if (checking && !keepGameLayout) {
    routeContent = <p role="status" className="text-base leading-relaxed text-slate-300">{text.checkingSession}</p>
  } else if (!sessionCheck || sessionCheck.status === 'error') {
    routeContent = (
      <div className="space-y-3">
        <p role="alert" className="text-base leading-relaxed text-slate-300">{text.sessionError}</p>
        <button type="button" onClick={retrySession} className="min-h-11 rounded-lg border border-purple-400/40 bg-purple-800 px-3 py-2 text-slate-100">{text.retry}</button>
      </div>
    )
  } else {
    const session = sessionCheck.session
    gameHome = session.status === 'authenticated' && (location.pathname === '/' || location.pathname === '/fusion' || location.pathname === '/eggs')
    routeContent = (
      <Routes>
        {session.status === 'authenticated' ? (
          <Route element={<GameLayout key={session.user.id} userId={session.user.id} username={session.user.username} language={language} languageControl={languageControl} onSignOut={handleSignOut} signOutFailed={signOutFailed === location.key} onSessionChanged={retrySession} checkingRoute={checking} />}>
            <Route path="/" element={<Home key={session.user.id} userId={session.user.id} language={language} onSessionChanged={retrySession} />} />
            <Route path="/fusion" element={<Fusion key={session.user.id} userId={session.user.id} language={language} onSessionChanged={retrySession} />} />
            <Route path="/eggs" element={<Eggs key={session.user.id} userId={session.user.id} language={language} onSessionChanged={retrySession} />} />
          </Route>
        ) : <>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/fusion" element={<Navigate to="/login" replace />} />
          <Route path="/eggs" element={<Navigate to="/login" replace />} />
        </>}

        <Route path="/login" element={session.status === 'authenticated' ? 
          <Navigate to="/" replace /> :
          <div>
            <Login
              message={session.status === 'pending_username' ? text.pendingUsername : text.signInPrompt}
              showGoogleButton={session.status === 'anonymous'}
              language={language} onCredential={handleGoogleCredential} 
              username={username}
              onUsernameChange={handleUsernameChange}
              onUsernameSubmit={handleUsernameSubmit}
              onCancel={handleSignOut}
            />
            {session.status === 'pending_username' && signOutFailed === location.key && <p role="alert" className="text-base leading-relaxed text-slate-300">{text.signOutError}</p>}
            {session.status === 'pending_username' && usernameError === 'invalid' && <p role="alert" className="text-base leading-relaxed text-slate-300">{text.usernameInvalid}</p>}
            {session.status === 'pending_username' && usernameError === 'taken' && <p role="alert" className="text-base leading-relaxed text-slate-300">{text.usernameTaken}</p>}
            {session.status === 'pending_username' && usernameError === 'other' && <p role="alert" className="text-base leading-relaxed text-slate-300">{text.usernameError}</p>}
            {signInFailed === location.key && session.status === 'anonymous' && <p role="alert" className="text-base leading-relaxed text-slate-300">{text.googleSignInError}</p>}
          </div>} 
        />
        
        <Route path="*" element={(
          <div className="space-y-3">
            <p className="text-base leading-relaxed text-slate-300">{text.pageNotFound}</p>
            <Link to="/" className="text-purple-200 underline">{text.backToHome}</Link>
          </div>
        )} />
        
      </Routes>
    )
  }

  if (gameHome) {
    return routeContent
  }

  return (
    <main className="flex min-h-svh items-center justify-center px-6 py-12">
      <div className="w-full max-w-md space-y-8">

        <div className="space-y-4">
          <h1 className="break-words text-3xl font-semibold tracking-tight text-purple-200 sm:text-4xl">
            {text.appName}
          </h1>



          {routeContent}



        </div>

        {languageControl}

        
      </div>
    </main>
  )
}

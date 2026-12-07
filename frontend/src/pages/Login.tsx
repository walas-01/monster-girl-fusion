import {useEffect, useRef, useState } from 'react'
import type { JSX, ChangeEvent, SubmitEvent } from 'react'

import { loadGoogleScript,renderGoogleButton } from '../google'
import { translations } from '../i18n.ts'



type LoginProps = { //  props para react
  message: string
  showGoogleButton: boolean
  language: 'en'|'es'
  onCredential: (credential: string) => void
  username: string
  onUsernameChange: (username: string) => void
  onUsernameSubmit: (username: string) => void
  onCancel: () => void
}

export function Login({ message,showGoogleButton,language,onCredential,username, onUsernameChange,onUsernameSubmit,onCancel }: LoginProps): JSX.Element {
  const [googleLoadAttempt, setGoogleLoadAttempt] = useState(0)
  const [failedAttempt, setFailedAttempt] = useState<number | null>(null)
  const googleButtonRef = useRef<HTMLDivElement>(null)

  const text = translations[language]

  const clientId: string |  undefined = import.meta.env.VITE_GOOGLE_CLIENT_ID

  useEffect((): (() => void) => {
    let active = true
    const container = googleButtonRef.current


    if (showGoogleButton && clientId) {
      loadGoogleScript().then((): void => {
        if (active) {
          if (!container) {
            throw new Error('Google button container is not available.')
          }

          renderGoogleButton(container, clientId, language, (credential: string): void => {
            if (active) {
              onCredential(credential)
            }
          })
          setFailedAttempt(null)
        }
      }).catch((): void => {
        if (active) {
          setFailedAttempt(googleLoadAttempt)
        }
      })
    }

    return (): void => {
      active = false
      container?.replaceChildren()
    }
  }, [showGoogleButton,clientId,language,onCredential,googleLoadAttempt])


  function retryGoogleLoad(): void {
    setGoogleLoadAttempt((previous: number): number => previous + 1)
  }


  function handleUsernameChange(event: ChangeEvent<HTMLInputElement>): void { // changing username
    onUsernameChange(event.currentTarget.value)
  }



  function handleUsernameSubmit(event: SubmitEvent<HTMLFormElement>): void { // submit the form
    event.preventDefault()

    onUsernameSubmit(username) // send to father function
  }


  return (
    <div lang={language}>
      <div ref={googleButtonRef}></div>

      <p className="text-base leading-relaxed text-slate-300">{message}</p>

      {!showGoogleButton && (
          <form onSubmit={handleUsernameSubmit} className="space-y-2">

            <label htmlFor="username" className="block text-sm font-medium text-purple-200">{text.usernameLabel}</label>
            <input id="username" value={username} onChange={handleUsernameChange} autoComplete="username" aria-describedby="username-help"
              className="min-h-11 w-full rounded-lg border border-purple-400/40 bg-purple-950 px-3 py-2 text-base text-slate-100"
            />

            <p id="username-help" className="text-sm text-slate-300">{text.usernameHelp}</p>

            <button type="submit" className="min-h-11 rounded-lg border border-purple-400/40 bg-purple-800 px-3 py-2 text-slate-100">{text.usernameSubmit}</button>
            <button type="button" onClick={onCancel} className="min-h-11 rounded-lg border border-purple-400/40 bg-purple-800 px-3 py-2 text-slate-100">{text.cancelRegistration}</button>

          </form>
      )}

      {showGoogleButton && (!clientId || failedAttempt === googleLoadAttempt) && (
        <div className="space-y-3">
          <p role="alert" className="text-base leading-relaxed text-slate-300">{text.googleUnavailable}</p>
          {clientId && <button type="button" onClick={retryGoogleLoad} className="min-h-11 rounded-lg border border-purple-400/40 bg-purple-800 px-3 py-2 text-slate-100">{text.retry}</button>}
        </div>
      )}

    </div>
  )
}

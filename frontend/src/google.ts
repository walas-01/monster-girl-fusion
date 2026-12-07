
let googleScriptPromise: Promise<void> | undefined

// types

type GoogleCredentialResponse = {
  credential: string
}

type GoogleIdentity = {
  initialize: (options: {
    client_id: string
    callback: (response: GoogleCredentialResponse) => void
    auto_select: boolean
    ux_mode: 'popup'
  }) => void
  renderButton: (parent: HTMLElement, options: {
    type: 'standard'
    theme: 'filled_black'
    size: 'large'
    locale: string
  }) => void
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: GoogleIdentity
      }
    }
  }
}



export function loadGoogleScript(): Promise<void> {
  if (googleScriptPromise) {
    return googleScriptPromise
  }

  googleScriptPromise = new Promise<void>((resolve: () => void, reject: (error: Error) => void): void => {
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true

    script.addEventListener('load', (): void => {
      resolve()
    }, { once: true })

    script.addEventListener('error', (): void => {
      script.remove()
      googleScriptPromise = undefined
      reject(new Error('Failed to load the Google Identity Services script.'))
    }, { once: true })

    document.head.appendChild(script)
  })

  return googleScriptPromise
}


export function renderGoogleButton( // renderGoogleButton( container, clientId, 'en' ,  ()=>{} )
  container: HTMLElement,
  clientId: string,
  language: 'en' | 'es',
  onCredential: (credential: string) => void,
): void {
  const google = window.google

  if (!google) {
    throw new Error('Google Identity Services is not available.')
  }

  google.accounts.id.initialize({
    client_id: clientId,
    auto_select: false,
    ux_mode: 'popup',
    callback: (response: GoogleCredentialResponse): void => {
      onCredential(response.credential)
    },
  })

  container.replaceChildren()

  google.accounts.id.renderButton(container, { // google has its own method to render a button inside a container you choose
    type: 'standard',
    theme: 'filled_black',
    size: 'large',
    locale: language,
  })
}
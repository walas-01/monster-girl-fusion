import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './index.css'
import {App} from './App.tsx'

document.addEventListener('pointerdown', (): void => {
  document.documentElement.classList.remove('keyboard-navigation')
})

document.addEventListener('keydown', (event: KeyboardEvent): void => {
  if (event.key === 'Tab') document.documentElement.classList.add('keyboard-navigation')
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)

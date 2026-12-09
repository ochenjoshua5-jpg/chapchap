import {useEffect, useRef, useState} from 'react'

import {useSession} from '#/state/session'
import {IS_WEB} from '#/env'
import {type WelcomeModalControl} from './useWelcomeModal.shared'

export function useWelcomeModal(): WelcomeModalControl {
  const {hasSession} = useSession()
  const [isOpen, setIsOpen] = useState(false)
  /*
   * The first open is scheduled a second after mount so the landing page can
   * paint. If the visitor has already started somewhere in that second - the
   * sheet's own buttons, "Create account" on the landing pane, anything at all
   * - a pending open would drop the sheet over the screen they just moved to
   * and swallow their clicks, so any interaction cancels it.
   */
  const interactedRef = useRef(false)

  const open = () => setIsOpen(true)
  const close = () => {
    interactedRef.current = true
    setIsOpen(false)
  }

  useEffect(() => {
    // Only show modal if:
    // 1. User is not logged in
    // 2. We're on the web (this is a web-only feature)
    // 3. We're on the homepage (path is '/' or '/home')
    // 4. Modal hasn't been shown before
    if (IS_WEB && !hasSession && typeof window !== 'undefined') {
      const currentPath = window.location.pathname
      const isHomePage = currentPath === '/'
      const hasModalBeenShown =
        localStorage.getItem('welcomeModalShown') === 'true'

      if (isHomePage && !hasModalBeenShown) {
        // Mark that the modal has been shown, don't show again
        localStorage.setItem('welcomeModalShown', 'true')
        // Small delay to ensure the page has loaded
        const markInteracted = () => {
          interactedRef.current = true
        }
        const timer = setTimeout(() => {
          if (interactedRef.current) return
          open()
        }, 1000)

        document.addEventListener('pointerdown', markInteracted, {
          capture: true,
          once: true,
        })
        document.addEventListener('keydown', markInteracted, {
          capture: true,
          once: true,
        })

        return () => {
          clearTimeout(timer)
          document.removeEventListener('pointerdown', markInteracted, {
            capture: true,
          })
          document.removeEventListener('keydown', markInteracted, {
            capture: true,
          })
        }
      }
    }
  }, [hasSession])

  return {isOpen, open, close}
}

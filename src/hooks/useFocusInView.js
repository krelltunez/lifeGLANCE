import { useEffect } from 'react'

/**
 * After a fold, a turn or an on-screen keyboard, bring the field being filled in
 * back into view: the form around it was resized, and its scroll position now
 * shows other rows.
 */
export function useFocusInView() {
  useEffect(() => {
    let frame = 0
    const onResize = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const field = document.activeElement
        if (field?.closest?.('.sheet, .onboarding')) field.scrollIntoView({ block: 'nearest' })
      })
    }
    window.addEventListener('resize', onResize)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', onResize) }
  }, [])
}

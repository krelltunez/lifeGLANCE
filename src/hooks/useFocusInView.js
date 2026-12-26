import { useEffect } from 'react'

const SETTLE_MS = 350

/**
 * After a fold, a turn or an on-screen keyboard, bring the field being filled in
 * back into view: the form around it was resized, and its scroll position now
 * shows other rows.
 *
 * Once at the next frame, and once more when things have settled: on an iPhone
 * the form can still be at its first row after the frame that follows the
 * keyboard's resize. A finger that scrolls in between has the last word.
 */
export function useFocusInView() {
  useEffect(() => {
    let frame = 0, timer = 0
    const show = () => {
      const field = document.activeElement
      if (field?.closest?.('.sheet, .onboarding')) field.scrollIntoView({ block: 'nearest' })
    }
    const settle = () => { clearTimeout(timer); timer = setTimeout(show, SETTLE_MS) }
    const leave = () => clearTimeout(timer)
    const onResize = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(show)
      settle()
    }
    window.addEventListener('resize', onResize)
    document.addEventListener('focusin', settle)
    document.addEventListener('touchmove', leave, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      leave()
      window.removeEventListener('resize', onResize)
      document.removeEventListener('focusin', settle)
      document.removeEventListener('touchmove', leave)
    }
  }, [])
}

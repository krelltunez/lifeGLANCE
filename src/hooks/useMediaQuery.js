import { useCallback, useSyncExternalStore } from 'react'

/**
 * Whether a media query matches, now and after every resize. A fold, a turn or
 * a split screen changes the window under a mounted app, so nothing that lays
 * out by the window's size may read it once.
 */
export function useMediaQuery(query) {
  const subscribe = useCallback((onChange) => {
    const mq = window.matchMedia(query)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

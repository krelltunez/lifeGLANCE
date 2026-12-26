import { useEffect, useState } from 'react'
import { settledSize } from '../utils/viewport'

const read = () => ({ w: window.innerWidth, h: window.innerHeight })
const isTyping = () => !!document.activeElement?.matches?.('input, textarea, [contenteditable]')

/** The window's height now and after every resize, an on-screen keyboard left out. */
export function useWindowHeight() {
  const [size, setSize] = useState(read)
  useEffect(() => {
    const onResize = () => setSize(prev => {
      const next = settledSize(prev, read(), isTyping())
      return next.w === prev.w && next.h === prev.h ? prev : next
    })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return size.h
}

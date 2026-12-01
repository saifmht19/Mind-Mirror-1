import {useEffect, useState} from 'react'

export function useMedia(query: string): boolean {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches
  const [match, setMatch] = useState(get)
  useEffect(() => {
    if (!window.matchMedia) return
    const m = window.matchMedia(query)
    const on = () => setMatch(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return match
}

export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)')
export const useNarrow = () => useMedia('(max-width: 760px)')

/** URL flags for QA screenshots and forcing the fallback: ?fallback=1, ?still=1 */
export const flag = (name: string) => typeof location !== 'undefined' && new URLSearchParams(location.search).has(name)

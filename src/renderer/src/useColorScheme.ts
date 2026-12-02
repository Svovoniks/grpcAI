import { useEffect, useState } from 'react'

const query = '(prefers-color-scheme: dark)'

export function useColorScheme(): 'light' | 'dark' {
  const [dark, setDark] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const listener = (e: MediaQueryListEvent) => setDark(e.matches)
    mq.addEventListener('change', listener)
    return () => mq.removeEventListener('change', listener)
  }, [])
  return dark ? 'dark' : 'light'
}

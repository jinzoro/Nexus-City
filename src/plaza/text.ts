/** Store messages predate this UI and shout; say them in a normal voice. */
export function plain(text: string | null | undefined) {
  if (!text) return ''
  const calm = text.replace(/\s*\/\/\s*/g, '. ')
  if (calm !== calm.toUpperCase()) return calm
  const lower = calm.toLowerCase().replace(/access code/g, 'password').replace(/handle/g, 'name')
  return lower.replace(/(^|\. )([a-z])/g, (_, gap: string, letter: string) => gap + letter.toUpperCase())
}

export function clockTime(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

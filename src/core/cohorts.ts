/** Grade/batch identity is encoded in the existing Hall of Fame class_key.
 * Existing Supabase SQL 005 accepts this format: prefix <=40 ASCII chars, then date.
 * No migration and no guesses about historical, unlabelled records. */
export type Cohort = { id: string; label: string }
export const DEFAULT_COHORTS: Cohort[] = [...[9, 10, 11, 12].map(n => ({ id: `class-${n}`, label: `Class ${n}` })), { id: 'jee-2027', label: 'JEE 2027' }, { id: 'neet-2027', label: 'NEET 2027' }]
/** Exam / board names shown in capitals ("jee-2027" -> "JEE 2027"). */
const ACRONYMS = new Set(['jee', 'neet', 'iit', 'nda', 'cbse', 'icse', 'upsc', 'ssc', 'cuet', 'kvpy', 'ntse', 'nta', 'mht', 'cet', 'bitsat', 'ioqm', 'imo', 'nso', 'ug', 'pg', 'mba', 'cat', 'gate', 'jee-main', 'ias', 'pcm', 'pcb', 'xi', 'xii', 'ix', 'x'])
export const LEGACY = 'legacy'
export const validCohort = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length <= 20 && id !== LEGACY
export function customCohort(label: unknown): Cohort | null {
  if (typeof label !== 'string' || !/^[a-zA-Z0-9]+(?:[ -]+[a-zA-Z0-9]+)*$/.test(label.trim()) || label.trim().length > 40) return null
  const id = label.trim().toLowerCase().replace(/[ -]+/g, '-')
  if (!validCohort(id)) return null
  return { id, label: cohortLabel(id) }
}
export function cohortLabel(id: string): string {
  return id.split('-').map(s => ACRONYMS.has(s) ? s.toUpperCase() : s.charAt(0).toUpperCase() + s.slice(1)).join(' ')
}
export function scopedKey(id: string, key: string): string {
  if (!validCohort(id)) throw new Error('Invalid class group')
  return `g-${id}__${key}`
}
export function cohortOf(key: string): string {
  const m = /^g-([a-z0-9-]{1,20})__[A-Za-z0-9_-]{11}_\d{4}-\d{2}-\d{2}$/.exec(key)
  return m && validCohort(m[1]) ? m[1] : LEGACY
}

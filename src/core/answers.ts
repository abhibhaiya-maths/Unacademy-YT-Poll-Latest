import type { Mode, Option } from './types.ts'

/* Separators = whitespace + ASCII punctuation (so Hindi/other text is never mistaken for a separator). */
const SEP = /[\s_!-/:-@[-`{-~]+/
const EMOJI = /[\p{Extended_Pictographic}\u200d\ufe0f\u20e3]/gu
/** Words students put BEFORE the answer ("option b", "answer is c", "both a and c"). */
const PREFIX = new Set(['option', 'options', 'opt', 'opts', 'op', 'ops', 'answer', 'answers', 'ans', 'correct', 'right', 'is', 'are', 'the', 'both', 'sir', 'mam', 'maam', 'madam', 'please', 'pls'])
/** Words students put AFTER the answer ("b sir", "c is correct", "a ji"). */
const TRAIL = new Set(['correct', 'right', 'is', 'sir', 'mam', 'maam', 'madam', 'ji', 'please', 'pls'])
/** Joiners between several options ("a and c", "a n c", "a aur c", "a plus c"). */
const JOIN = new Set(['and', 'aur', 'n', 'nd', 'plus', 'with', 'also'])
/** Hindi letter names for the options. */
const HINDI: Record<string, string> = { '\u090F': 'a', '\u092C\u0940': 'b', '\u0938\u0940': 'c', '\u0921\u0940': 'd' }

function tokens(text: string): string[] {
  const t = (text ?? '')
    .replace(EMOJI, ' ')
    .toLowerCase()
    .split(SEP)
    .filter(Boolean)
    .map((x) => HINDI[x] ?? x)
  while (t.length && PREFIX.has(t[0])) t.shift()
  while (t.length && TRAIL.has(t[t.length - 1])) t.pop()
  return t
}

/** Single correct: "a", "AAA", "A A", "(c)", "option b", "Answer: D" -> that letter. "AB"/other text -> null. */
export function parseAnswer(text: string): Option | null {
  const t = tokens(text)
  if (!t.length) return null
  let letter = ''
  for (const tok of t) {
    const m = /^([a-d])\1*$/.exec(tok)
    if (!m || (letter && letter !== m[1])) return null
    letter = m[1]
  }
  return letter.toUpperCase() as Option
}

/** Common words made only of A-D letters; never treated as an answer in multi mode. */
const NOT_ANSWERS = new Set(['bad', 'dad', 'add', 'cab', 'dab', 'cad', 'abba', 'baba', 'dada', 'caca', 'bead'])

/** Multiple correct: "AC", "a,c", "A and C", "option b d", "abcd" -> "A,C" (sorted, unique). */
export function parseMulti(text: string): string | null {
  const t = tokens(text).filter((x) => !JOIN.has(x))
  if (!t.length) return null
  const set = new Set<string>()
  for (const tok of t) {
    if (!/^[a-d]+$/.test(tok) || NOT_ANSWERS.has(tok)) return null
    for (const ch of tok) set.add(ch.toUpperCase())
  }
  return [...set].sort().join(',')
}

const squash = (x: string) => x.replace(/(.)\1+/g, '$1') // "truee"/"ttrue"/"ffff" -> one copy of each letter
const TRUE_RE = /^(?:t|tru|true|ture|treu)+$/
const FALSE_RE = /^(?:f|fal|fals|false|flase|fasle|flse)+$/

/** True/False: "true", "TRUE", "TrUe", "t", "truee", "tru", "ture", "false", "F", "flase", "true true" -> TRUE/FALSE. Mixed -> null. */
export function parseTF(text: string): 'TRUE' | 'FALSE' | null {
  const t = tokens(text)
  if (!t.length) return null
  let v: 'TRUE' | 'FALSE' | null = null
  for (const tok of t) {
    const q = squash(tok)
    const x = TRUE_RE.test(q) ? 'TRUE' : FALSE_RE.test(q) ? 'FALSE' : null
    if (!x || (v && v !== x)) return null
    v = x
  }
  return v
}

const DEVANAGARI_DIGITS = '\u0966\u0967\u0968\u0969\u096A\u096B\u096C\u096D\u096E\u096F'

/** Integer: "42", "-5", "+7", "minus 5", "ans = -3", "x = 4", "answer is 12", "(8)", "5 sir", "12." -> "42". Decimals / words -> null. */
export function parseInteger(text: string): string | null {
  let s = (text ?? '').replace(EMOJI, ' ').toLowerCase().trim()
  s = s.replace(/[\u0966-\u096F]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)))
  s = s.replace(/(?:[\s,.!]+(?:sir|mam|maam|madam|ji|please|pls))+[\s.!]*$/, '')
  s = s.replace(/^(?:(?:sir|mam|maam|madam|please|pls)\s+)?(?:(?:the\s+)?(?:answer|ans)\b\s*(?:is\b)?\s*[:=]?\s*)?(?:[a-z]\s*=\s*)?/, '')
  s = s.replace(/^(?:minus|negative|neg)\s*/, '-').replace(/^plus\s*/, '+')
  const m = /^[([\s]*([+\-\u2212\u2013]?)\s*(\d{1,9})[\s.!)\]]*$/.exec(s)
  if (!m) return null
  const neg = m[1] === '-' || m[1] === '\u2212' || m[1] === '\u2013'
  return String(Number((neg ? '-' : '') + m[2]))
}

export function parseFor(mode: Mode, text: string): string | null {
  switch (mode) {
    case 'single':
      return parseAnswer(text)
    case 'multi':
      return parseMulti(text)
    case 'tf':
      return parseTF(text)
    case 'int':
      return parseInteger(text)
  }
}

/** Validates/normalizes the teacher's chosen correct answer into the same canonical form as parsed answers. */
export function normalizeCorrect(mode: Mode, input: string): string | null {
  const s = String(input ?? '').trim()
  if (mode === 'int') return /^[+\-−]?\d{1,9}$/.test(s) ? parseInteger(s) : null
  if (mode === 'single') return /^[A-Da-d]$/.test(s) ? s.toUpperCase() : null
  if (mode === 'tf') return /^(true|false)$/i.test(s) ? s.toUpperCase() : null
  return /^[A-Da-d](,[A-Da-d])*$/.test(s) ? parseMulti(s) : null
}

export function labelFor(mode: Mode, key: string): string {
  if (mode === 'tf') return key === 'TRUE' ? 'True' : 'False'
  if (mode === 'multi') return key.split(',').join(' + ')
  return key
}

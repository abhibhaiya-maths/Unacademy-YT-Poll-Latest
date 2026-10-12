// Hand-drawn SVG icons (same look on Windows and Mac, unlike emoji).

type P = { size?: number }
const stroke = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** One correct option: a ring with a single tick. */
export const IconSingle = ({ size = 30 }: P) => (
  <svg width={size} height={size} viewBox="0 0 32 32" {...stroke} strokeWidth="2.8" aria-hidden>
    <circle cx="16" cy="16" r="11.5" />
    <path d="M10.5 16.5l3.9 3.9 7.3-8.1" strokeWidth="3.2" />
  </svg>
)

/** Several correct options: stacked ticked boxes. */
export const IconMulti = ({ size = 30 }: P) => (
  <svg width={size} height={size} viewBox="0 0 32 32" {...stroke} strokeWidth="2.6" aria-hidden>
    <rect x="3.5" y="4" width="10" height="10" rx="2.8" />
    <path d="M6 9l2.1 2.1 3.6-4" strokeWidth="2.4" />
    <path d="M18 9h10" />
    <rect x="3.5" y="18" width="10" height="10" rx="2.8" />
    <path d="M6 23l2.1 2.1 3.6-4" strokeWidth="2.4" />
    <path d="M18 23h10" />
  </svg>
)

/** True / False: a toggle switch. */
export const IconTF = ({ size = 30 }: P) => (
  <svg width={size} height={size} viewBox="0 0 32 32" {...stroke} strokeWidth="2.6" aria-hidden>
    <rect x="3.5" y="9" width="25" height="14" rx="7" />
    <path d="M8.2 16.2l2.2 2.2 3.8-4.2" strokeWidth="2.4" />
    <circle cx="21.5" cy="16" r="4" fill="currentColor" stroke="none" />
  </svg>
)

/** Integer: a hash mark. */
export const IconInt = ({ size = 30 }: P) => (
  <svg width={size} height={size} viewBox="0 0 32 32" {...stroke} strokeWidth="3" aria-hidden>
    <path d="M12.5 5.5l-2.2 21" />
    <path d="M22 5.5l-2.2 21" />
    <path d="M5.5 12h21" />
    <path d="M4.8 20.5h21" />
  </svg>
)

export const ModeIcon = ({ id, size }: { id: string; size?: number }) =>
  id === 'single' ? <IconSingle size={size} /> : id === 'multi' ? <IconMulti size={size} /> : id === 'tf' ? <IconTF size={size} /> : <IconInt size={size} />

export const Trophy = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden style={{ filter: 'drop-shadow(0 0 4px #fbbf2488)' }}>
    <defs>
      <linearGradient id="tg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff3b0" />
        <stop offset=".55" stopColor="#fbbf24" />
        <stop offset="1" stopColor="#c2760a" />
      </linearGradient>
    </defs>
    <path d="M8 4h16v7a8 8 0 0 1-16 0z" fill="url(#tg)" />
    <path d="M8 6H4v2.5a5.5 5.5 0 0 0 5 5.4M24 6h4v2.5a5.5 5.5 0 0 1-5 5.4" fill="none" stroke="url(#tg)" strokeWidth="2.4" strokeLinecap="round" />
    <rect x="14.2" y="17.5" width="3.6" height="5" fill="url(#tg)" />
    <rect x="9.5" y="22.5" width="13" height="4.5" rx="1.6" fill="url(#tg)" />
    <path d="M11.5 6.5v4.5a4.5 4.5 0 0 0 2 3.7" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
)

const MEDALS = [
  { a: '#fff1a8', b: '#f5a60b', c: '#9a5a00', rib: '#3b82f6', ink: '#5b3a00' },
  { a: '#ffffff', b: '#aab6c8', c: '#5f6b80', rib: '#8b5cf6', ink: '#2b3445' },
  { a: '#ffd2a1', b: '#e07a2b', c: '#8a3d0c', rib: '#ef4444', ink: '#4a1f05' }
]

/** Podium medal for ranks 1-3. */
export const Medal = ({ rank, size = 34 }: { rank: 1 | 2 | 3; size?: number }) => {
  const m = MEDALS[rank - 1]
  const id = 'md' + rank
  return (
    <svg width={size} height={size} viewBox="0 0 36 40" aria-hidden style={{ filter: `drop-shadow(0 2px 5px ${m.b}99)` }}>
      <defs>
        <radialGradient id={id} cx=".35" cy=".3" r=".9">
          <stop offset="0" stopColor={m.a} />
          <stop offset=".55" stopColor={m.b} />
          <stop offset="1" stopColor={m.c} />
        </radialGradient>
      </defs>
      <path d="M9 1h7l4 12-6 2z" fill={m.rib} />
      <path d="M27 1h-7l-4 12 6 2z" fill={m.rib} opacity=".78" />
      <circle cx="18" cy="25" r="12.5" fill={`url(#${id})`} stroke={m.c} strokeWidth="1" />
      <circle cx="18" cy="25" r="9" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="1.2" />
      <path d="M10.5 20a9 9 0 0 1 9-5" fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="2" strokeLinecap="round" />
      <text x="18" y="29.6" textAnchor="middle" fontSize="12.5" fontWeight="900" fill={m.ink} fontFamily="Segoe UI, system-ui, sans-serif">
        {rank}
      </text>
    </svg>
  )
}

export const Crown = ({ size = 18 }: P) => (
  <svg width={size} height={size * 0.9} viewBox="0 0 28 25" aria-hidden style={{ filter: 'drop-shadow(0 0 5px #fbbf24aa)' }}>
    <defs>
      <linearGradient id="cg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff3b0" />
        <stop offset="1" stopColor="#f59e0b" />
      </linearGradient>
    </defs>
    <path d="M2.5 21.5L1.5 7l7 6L14 3l5.5 10 7-6-1 14.5z" fill="url(#cg)" stroke="#b8740a" strokeWidth="1" strokeLinejoin="round" />
    <rect x="3" y="21.5" width="22" height="2.6" rx="1.2" fill="#d98a0b" />
    <circle cx="14" cy="3.4" r="1.7" fill="#fff" fillOpacity=".85" />
  </svg>
)

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNoDrag } from './overlay'
import tgQr from './social/tg-qr.png'
import igQr from './social/ig-qr.png'

/** Account-specific "join my community" QR codes. Only accounts listed here see the button. */
export const FAMILY: Record<string, { who: string; links: { key: 'tg' | 'ig'; app: string; handle: string; img: string }[] }> = {
  abhiytpoll: {
    who: 'Abhi Bhaiya',
    links: [
      { key: 'tg', app: 'Telegram', handle: '@mathsvalebhaiya', img: tgQr },
      { key: 'ig', app: 'Instagram', handle: '@abhinay.rai_unstoppable', img: igQr }
    ]
  }
}

const TgIcon = () => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden><path fill="currentColor" d="M21.9 4.6 18.7 19.7c-.2 1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.3-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13.4 1.4 11.9c-1-.3-1-1 .2-1.5l18.9-7.3c.9-.3 1.6.2 1.4 1.5z" /></svg>
const IgIcon = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4.2" /><circle cx="17.4" cy="6.6" r="1.2" fill="currentColor" stroke="none" /></svg>

export default function Family({ user, onClose }: { user: string; onClose: () => void }) {
  const f = FAMILY[user]
  const [big, setBig] = useState<number | null>(null)
  useNoDrag(true)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && (big !== null ? setBig(null) : onClose())
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [big, onClose])
  if (!f) return null
  const zoom = big !== null ? f.links[big] : null
  // rendered straight into <body>: never clipped or shifted by a scrolled / maximised panel
  return createPortal(
    <div className="famshade" onClick={onClose}>
      <section className="fam" role="dialog" aria-label={`Join ${f.who}'s Unstoppables`} onClick={(e) => e.stopPropagation()}>
        <button className="famx" onClick={onClose} aria-label="Close">✕</button>
        <div className="famhead">
          <span className="famheart" aria-hidden>💙</span>
          <h2>Join {f.who}'s Unstoppables</h2>
          <small>Scan With Your Phone Camera · Stay Connected After Class</small>
        </div>
        {f.links.map((l, i) => (
          <button key={l.key} className={'famcard ' + l.key} onClick={() => setBig(i)} title="Tap To Make It Big">
            <span className="famtitle">{l.key === 'tg' ? <TgIcon /> : <IgIcon />} Connect With Your {f.who} On {l.app}</span>
            <span className="famqr">
              <img src={l.img} alt={`${l.app} QR code ${l.handle}`} draggable={false} />
              <i className="famcorner tl" /><i className="famcorner tr" /><i className="famcorner bl" /><i className="famcorner br" />
            </span>
            <span className="famhandle">{l.handle}</span>
          </button>
        ))}
        <small className="famtip">Tap A QR To Show It Full Screen</small>
      </section>
      {zoom && (
        <div className={'famzoom ' + zoom.key} role="dialog" aria-label={`${zoom.app} QR code`} onClick={(e) => { e.stopPropagation(); setBig(null) }}>
          <button className="famzx" onClick={(e) => { e.stopPropagation(); setBig(null) }} aria-label="Close big QR">✕</button>
          <span className="famztitle">{zoom.key === 'tg' ? <TgIcon /> : <IgIcon />} {f.who} On {zoom.app}</span>
          <img src={zoom.img} alt="" draggable={false} />
          <span className="famzhint">Scan With Your Phone Camera · Tap Anywhere To Close</span>
        </div>
      )}
    </div>,
    document.body
  )
}

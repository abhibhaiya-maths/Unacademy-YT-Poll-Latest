import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import logo from './logo.png'
import qr from './insta-qr.jpg'
import UpdateBar, { VersionLine } from './UpdateBar'
import type { UpdateInfo } from './UpdateBar'
import { useNoDrag } from './overlay'

type View = 'login' | 'change' | 'sub'
const PLANS = ['Monthly', 'Half-Yearly', 'Yearly', 'Lifetime']
const EMAIL = 'abhinay.sds@gmail.com' // shown for reading only; the real address used by the buttons lives in the main process

const Eye = ({ off }: { off: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
    {off && <path d="M4 4l16 16" />}
  </svg>
)

const STATUS_MSG: Record<string, string> = {
  pending: 'Your Account Is Awaiting Activation. Please Contact The Admin.',
  suspended: 'Your Account Is Suspended. Please Contact The Admin.',
  expired: 'Your Subscription Has Expired. Please Contact The Admin To Renew.',
  in_use: 'This Account Is Already Open On Another Device. Close The App There, or Try Again In 5 Minutes.',
  none: 'No Account Found. Please Contact The Admin.',
  outdated: 'Old Version. Please Update The App.',
  ended: 'Your Session Has Ended. Please Sign In Again.',
  admin_logout: 'You Were Signed Out By The Admin. Please Sign In Again.',
  offline: 'Internet Was Off For Too Long. Please Connect and Sign In Again.'
}
const ERR_MSG: Record<string, string> = {
  bad: 'Incorrect Username or Password. Please Try Again.',
  badname: 'Enter Your Username and Password.',
  offline: 'No Internet Connection. Please Check and Try Again.',
  error: 'Something Went Wrong. Please Try Again.'
}

/** Sign-in screen shown every time the app opens (until the server confirms an active account). */
export default function Lock({ wait, busy, status, lastUser, update, version, brand }: { wait: number; busy: boolean; status: string; lastUser: string; update?: UpdateInfo; version?: string; brand?: { name: string; logo: string | null } | null }) {
  const [view, setView] = useState<View>('login')
  const [user, setUser] = useState(lastUser)
  const [pw, setPw] = useState('')
  const [cur, setCur] = useState('')
  const [nw, setNw] = useState('')
  const [nw2, setNw2] = useState('')
  const [show, setShow] = useState(false)
  const [working, setWorking] = useState(false)
  const [msg, setMsg] = useState<{ t: string; ok?: boolean } | null>(null)
  const [pause, setPause] = useState(wait)
  const [shake, setShake] = useState(0)
  const [plan, setPlan] = useState('Monthly')
  const [nm, setNm] = useState('')
  const [copied, setCopied] = useState(false)
  const [zoom, setZoom] = useState(false) // QR shown full-window so a phone can scan it from a distance
  useNoDrag(zoom)
  const first = useRef<HTMLInputElement>(null)
  const pwRef = useRef<HTMLInputElement>(null)

  // username is pre-filled (still editable): go straight to the password box
  useEffect(() => {
    if (view === 'login' && user) pwRef.current?.focus()
    else first.current?.focus()
  }, [view, busy])
  // As soon as a username has been typed (and the typing has paused), ask which institute it belongs to.
  // Only the typed text is sent; the app then shows that institute's name + logo (or Unacademy YT Poll when there is none).
  useEffect(() => {
    if (view !== 'login') return
    const u = user.trim().toLowerCase()
    if (!/^[a-z0-9_]{3,24}$/.test(u)) return
    const t = setTimeout(() => { window.api.brandLookup(u) }, 700)
    return () => clearTimeout(t)
  }, [user, view])
  useEffect(() => {
    window.api.lockSize(view === 'sub') // the subscription page needs a little more room
  }, [view])
  useEffect(() => {
    if (lastUser && !user) setUser(lastUser)
  }, [lastUser])
  useEffect(() => {
    if (pause <= 0) return
    const t = setInterval(() => setPause((p) => Math.max(0, p - 1)), 1000)
    return () => clearInterval(t)
  }, [pause > 0])

  const fail = (t: string) => {
    setMsg({ t })
    setShake((n) => n + 1)
  }
  const paused = (w: number) => {
    setPause(w)
    fail(`Too Many Attempts. Try Again In ${w}s.`)
  }
  const note = status && STATUS_MSG[status] ? STATUS_MSG[status] : ''

  const login = async () => {
    if (!user || !pw || pause > 0 || working) return
    setWorking(true)
    try {
      const { r, wait: w, status: st } = await window.api.login(user, pw)
      if (r === 'wait') return paused(w)
      if (r === 'bad') {
        setPw('')
        return w > 0 ? paused(w) : fail(ERR_MSG.bad)
      }
      if (r === 'ok') {
        setPw('')
        if (st === 'active') return // the app replaces this screen by itself
        return fail(STATUS_MSG[st] ?? STATUS_MSG.none)
      }
      fail(ERR_MSG[r] ?? ERR_MSG.error)
    } finally {
      setWorking(false)
    }
  }

  const save = async () => {
    if (pause > 0 || working) return
    if (!user || !cur) return fail('Enter Your Username and Old Password.')
    if (nw.length < 6) return fail('New Password Needs At Least 6 Characters.')
    if (nw !== nw2) return fail('The Two New Passwords Do Not Match.')
    setWorking(true)
    try {
      const { r, wait: w } = await window.api.changePassword(user, cur, nw)
      if (r === 'wait') return paused(w)
      if (r === 'bad') return w > 0 ? paused(w) : fail('Username or Old Password Is Incorrect.')
      if (r === 'short') return fail('New Password Is Not Accepted. Use 6+ Characters.')
      if (r !== 'ok') return fail(ERR_MSG[r] ?? ERR_MSG.error)
      setCur('')
      setNw('')
      setNw2('')
      setPw('')
      setView('login')
      setMsg({ t: 'Password Updated. Sign In With The New Password.', ok: true })
    } finally {
      setWorking(false)
    }
  }

  const key = (fn: () => void) => (e: KeyboardEvent) => e.key === 'Enter' && fn()
  const type = show ? 'text' : 'password'
  const line = pause > 0 ? `Too Many Attempts. Try Again In ${pause}s.` : msg?.t ?? note

  return (
    <div className={'app lock lk2' + (view !== 'login' ? ' lkview-' + view : '')}>
      <div className="lk-bg" aria-hidden><i className="a1" /><i className="a2" /><i className="a3" /><i className="dots" /><i className="floor" /></div>
      <header className="title">
        <img className="logo" src={brand?.logo ?? logo} alt="" />
        <span className="brandtx"><span className="name">{brand?.name ?? 'Unacademy YT Poll'}</span></span>
        <span className="wgroup">
          <button className="wbtn" title="Minimise To Floating Icon" onClick={() => window.api.collapse()}>–</button>
          <button className="wbtn wclose" title="Close" onClick={() => window.api.close()}>✕</button>
        </span>
      </header>

      <UpdateBar u={update} />
      <div className={'lockbody' + (view !== 'login' ? ' ' + view : '')}>
        {view === 'login' && (
          <div className="lk-orb" aria-hidden><i className="r1" /><i className="r2" /><i className="sat" /><img src={brand?.logo ?? logo} alt="" /></div>
        )}

        {busy ? (
          <>
            <div className="lockh">Checking Your Session</div>
            <div className="lockp">Please Wait A Moment…</div>
          </>
        ) : view === 'login' ? (
          <>
            <h1 className="lk-h">Welcome Back</h1>
            <div className="lk-sub">{working ? 'Checking Your Account…' : 'Sign In To Start Your Live Class'}</div>
            <div className={'lk-form' + (shake ? ' shake' : '')} key={shake}>
              <label className="lk-f">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>
                <span className="lk-l">USERNAME</span>
                <input ref={first} type="text" placeholder="Your Username" value={user} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => setUser(e.target.value)} onKeyDown={key(login)} />
              </label>
              <label className="lk-f">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><rect x="4" y="10" width="16" height="11" rx="3" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
                <span className="lk-l">PASSWORD</span>
                <input ref={pwRef} type={type} placeholder="Enter Password" value={pw} autoComplete="off" onChange={(e) => setPw(e.target.value)} onKeyDown={key(login)} />
                <button type="button" className="eye" title={show ? 'Hide' : 'Show'} onClick={() => setShow((v) => !v)}><Eye off={show} /></button>
              </label>
            </div>
            {line && <div className={'lockmsg' + (msg?.ok ? ' ok' : '')}>{line}</div>}
            <button className={'lk-go' + (!user || !pw || pause > 0 ? ' off' : '')} disabled={!user || !pw || pause > 0 || working} onClick={login}>
              {working ? <><i className="lk-spin" />Signing In…</> : <>Sign In <span aria-hidden>→</span></>}
            </button>
            <div className="lk-links">
              <button className="linkbtn" onClick={() => { setMsg(null); setView('change') }}>Change Password</button>
              <button className="linkbtn alt" onClick={() => { setMsg(null); setView('sub') }}>Get Access →</button>
            </div>
          </>
        ) : view === 'sub' ? (
          <>
            <div className="lockh">Request A Subscription</div>
            <div className="lockp">Select Your Preferred Plan, Then Reach Us Through Either Option Below.</div>
            <div className="pwcol">
              <input className="pwin" type="text" placeholder="Your Full Name (Optional)" maxLength={60} value={nm} autoComplete="off" onChange={(e) => setNm(e.target.value)} />
              <div className="plans">
                {PLANS.map((p) => (
                  <button key={p} className={'chip' + (plan === p ? ' on' : '')} onClick={() => setPlan(p)}>{p}</button>
                ))}
              </div>
            </div>
            <div className="subbox">
              <div className="subh">Contact By Email</div>
              <div className="mailaddr">{EMAIL}</div>
              <div className="subbtns">
                <button className="btn go" onClick={() => window.api.contactOpen('mail', plan, nm)}>Send Email</button>
                <button className="btn" onClick={() => { window.api.contactCopy(); setCopied(true); setTimeout(() => setCopied(false), 1800) }}>{copied ? 'Copied ✓' : 'Copy Address'}</button>
              </div>
              <div className="subnote">Opens Your Email App With The Request Prepared. If It Does Not Open, Copy The Address.</div>
            </div>
            <div className="subbox">
              <div className="subh">Contact On Instagram</div>
              <div className="instarow">
                <button className="qrbtn" title="Tap To Enlarge" onClick={() => setZoom(true)}>
                  <img className="qr" src={qr} alt="Instagram QR code" draggable={false} />
                  <span className="qrhint">Tap To Enlarge</span>
                </button>
                <div className="instaside">
                  <div className="subnote">Scan The QR Code With Your Phone, Then Message Us Your Preferred Plan.</div>
                  <button className="btn" onClick={() => window.api.contactOpen('insta')}>Open Instagram</button>
                </div>
              </div>
            </div>
            <button className="linkbtn" onClick={() => setView('login')}>Back To Sign In</button>
          </>
        ) : (
          <>
            <div className="lockh">Change Password</div>
            <div className="lockp">Forgot Your Password? Please Contact The Admin To Reset It.</div>
            <div className={'pwcol' + (shake ? ' shake' : '')} key={shake}>
              <input ref={first} className="pwin" type="text" placeholder="Username" value={user} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => setUser(e.target.value)} />
              <input className="pwin" type={type} placeholder="Old Password" value={cur} autoComplete="off" onChange={(e) => setCur(e.target.value)} />
              <input className="pwin" type={type} placeholder="New Password (6+ Characters)" value={nw} autoComplete="off" onChange={(e) => setNw(e.target.value)} />
              <div className="pwrow">
                <input className="pwin" type={type} placeholder="Confirm New Password" value={nw2} autoComplete="off" onChange={(e) => setNw2(e.target.value)} onKeyDown={key(save)} />
                <button className="eye" title={show ? 'Hide' : 'Show'} onClick={() => setShow((v) => !v)}><Eye off={show} /></button>
              </div>
            </div>
            <div className="lockmsg">{pause > 0 ? `Too Many Attempts. Try Again In ${pause}s.` : msg?.t ?? ''}</div>
            <button className="btn go lockgo" disabled={pause > 0 || working} onClick={save}>{working ? 'Saving…' : 'Save New Password'}</button>
            <button className="linkbtn" onClick={() => { setMsg(null); setView('login') }}>Back</button>
          </>
        )}
      </div>
      {view === 'login' && !busy && (
        <footer className="lk-foot"><span className="sec">🔒 Secure Sign-In</span><VersionLine version={version} u={update} compact /></footer>
      )}
      {zoom && (
        <div className="qrzoom" onClick={() => setZoom(false)}>
          <img src={qr} alt="Instagram QR code" draggable={false} />
          <div className="qrclose">Tap Anywhere To Close</div>
        </div>
      )}
    </div>
  )
}

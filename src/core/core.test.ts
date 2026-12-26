import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseVideoId } from './url.ts'
import { parseAnswer, PollEngine, csvCell, clean } from './engine.ts'
import { ChatWatcher } from './watcher.ts'
import { extractJsonAfter } from './parse.ts'
import { isTrustedUrl } from './trust.ts'
import { CloudAuth, emailFor, MAX_FAILS as CLOUD_FAILS, LOCKOUT_MS as CLOUD_LOCK } from './cloudAuth.ts'
import { Licence, GRACE_MS } from './licence.ts'
import { handle as adminHandle, cleanBrandName, validLogo } from '../../supabase/functions/admin-users/index.ts'
import { Session } from './session.ts'
import { parseMulti, parseTF, parseInteger, normalizeCorrect, labelFor } from './answers.ts'

test('url parsing', () => {
  const id = 'dQw4w9WgXcQ'
  for (const u of [id, `https://www.youtube.com/watch?v=${id}`, `youtube.com/watch?v=${id}&t=5`, `https://youtu.be/${id}?si=x`, `https://www.youtube.com/live/${id}?feature=share`, `https://m.youtube.com/watch?v=${id}`])
    assert.equal(parseVideoId(u), id, u)
  for (const u of ['', 'hello', 'https://example.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?v=short']) assert.equal(parseVideoId(u), null, u)
})

test('answer parsing', () => {
  for (const [t, o] of [['a', 'A'], ['AAA', 'A'], ['AaA', 'A'], ['A A A', 'A'], ['(c)', 'C'], ['d!!', 'D'], [' b ', 'B'], ['option b', 'B'], ['Option B', 'B'], ['OPTION b', 'B'], ['answer: c', 'C'], ['Ans D', 'D'], ['option bbb', 'B'], ['bbbbbbbb', 'B']] as const) assert.equal(parseAnswer(t), o, t)
  for (const t of ['AB', 'AABB', 'hello', 'E', '', 'abcd', 'option', 'option ab', 'answer', 'option e', 'optionb c']) assert.equal(parseAnswer(t), null, t)
})

const msg = (id: string, ch: string, text: string, at = 1) => ({ id, channelId: ch, name: 'N' + ch, text, at })

test('first answer wins, per student', () => {
  const e = new PollEngine()
  e.start()
  assert.ok(e.ingest(msg('1', 'u1', 'a', 10)))
  assert.ok(!e.ingest(msg('2', 'u1', 'b', 11)))
  assert.ok(!e.ingest(msg('3', 'u2', 'hello')))
  assert.ok(e.ingest(msg('4', 'u2', 'AAA', 12)))
  assert.deepEqual(e.counts(), { A: 2, B: 0, C: 0, D: 0 })
  e.stop()
  assert.ok(!e.ingest(msg('5', 'u3', 'c')))
})

test('percentages sum to 100 and zero is safe', () => {
  const e = new PollEngine()
  e.start()
  assert.deepEqual(e.percents(), { A: 0, B: 0, C: 0, D: 0 })
  ;['a', 'b', 'c'].forEach((t, i) => e.ingest(msg('x' + i, 'u' + i, t)))
  const p = e.percents()
  assert.equal(p.A + p.B + p.C + p.D, 100)
  const e2 = new PollEngine()
  e2.start()
  for (let i = 0; i < 40; i++) e2.ingest(msg('m' + i, 'u' + i, i < 6 ? 'a' : i < 7 ? 'b' : i < 32 ? 'c' : 'd'))
  const q = e2.percents()
  assert.equal(q.A, 15)
  assert.equal(q.D, 20)
  assert.equal(q.A + q.B + q.C + q.D, 100)
})

test('leaderboard: correct only, fastest first, top 10', () => {
  const e = new PollEngine()
  e.start()
  for (let i = 0; i < 15; i++) e.ingest(msg('m' + i, 'u' + i, 'c', 100 - i))
  e.ingest(msg('w', 'w1', 'a', 1))
  const lb = e.leaderboard('C')
  assert.equal(lb.length, 10)
  assert.equal(lb[0].channelId, 'u14')
  assert.ok(lb.every((r) => r.channelId !== 'w1'))
  assert.match(e.toCsv('C'), /^name,answer,correct,seconds_taken,second_try\n/)
})

/* ---- watcher against a mock YouTube ---- */
const page = (cont: string) =>
  `<html><script>"INNERTUBE_API_KEY":"KEY123","INNERTUBE_CONTEXT_CLIENT_VERSION":"2.2024"</script><script>window["ytInitialData"] = ${JSON.stringify({ contents: { liveChatRenderer: { continuations: [{ invalidationContinuationData: { continuation: cont, timeoutMs: 1 } }] } } })};</script></html>`
const item = (id: string, ch: string, text: string) => ({ addChatItemAction: { item: { liveChatTextMessageRenderer: { id, authorExternalChannelId: ch, authorName: { simpleText: 'S' + ch }, message: { runs: [{ text }] }, timestampUsec: '1700000000000000' } } } })
const resp = (actions: any[], cont: string | null) => ({ continuationContents: { liveChatContinuation: { actions, continuations: cont ? [{ timedContinuationData: { continuation: cont, timeoutMs: 1 } }] : [] } } })
const ok = (v: any) => ({ ok: true, status: 200, text: async () => (typeof v === 'string' ? v : JSON.stringify(v)), json: async () => v })

test('watcher: reads, dedupes, recovers from a failure, ends', async () => {
  let call = 0
  const got: string[] = []
  const statuses: string[] = []
  const w = new ChatWatcher({
    sleep: async () => {},
    onMessage: (m) => got.push(m.text),
    onStatus: (s) => statuses.push(s.state),
    fetch: async (url) => {
      if (url.includes('/live_chat?')) return ok(page('c0'))
      call++
      if (call === 1) return ok(resp([item('1', 'u1', 'a'), item('2', 'u2', 'B')], 'c1'))
      if (call === 2) throw new Error('network down')
      if (call === 3) return ok(resp([item('2', 'u2', 'B'), item('3', 'u3', 'c')], 'c2'))
      return ok(resp([], null))
    }
  })
  await w.start('https://youtu.be/dQw4w9WgXcQ')
  assert.deepEqual(got, ['a', 'B', 'c'])
  assert.equal(w.stats.duplicates, 1)
  assert.ok(statuses.includes('reconnecting'))
  assert.equal(statuses.at(-1), 'ended')
})

test('watcher: bad link, chat disabled, unreadable page', async () => {
  const run = async (input: string, html: string) => {
    let last: any
    const w = new ChatWatcher({ sleep: async () => {}, onMessage() {}, onStatus: (s) => (last = s), fetch: async () => ok(html) })
    await w.start(input)
    return last
  }
  assert.equal((await run('nonsense', '')).state, 'error')
  const noChat = `<script>"INNERTUBE_API_KEY":"K"</script><script>window["ytInitialData"] = {"contents":{}};</script>`
  assert.equal((await run('dQw4w9WgXcQ', noChat)).state, 'error')
  assert.equal((await run('dQw4w9WgXcQ', '<html></html>')).state, 'error')
})

test('stop() halts the loop', async () => {
  let polls = 0
  const w: ChatWatcher = new ChatWatcher({
    sleep: async () => {},
    onMessage() {},
    onStatus() {},
    fetch: async (url) => {
      if (url.includes('/live_chat?')) return ok(page('c0'))
      if (++polls === 3) w.stop()
      return ok(resp([], 'cx'))
    }
  })
  await w.start('dQw4w9WgXcQ')
  assert.equal(polls, 3)
})

test('json extraction handles braces inside strings', () => {
  assert.deepEqual(extractJsonAfter('x = {"a":"}{","b":{"c":1}}; y', 'x ='), { a: '}{', b: { c: 1 } })
})

test('time taken is measured from poll start and never negative', () => {
  const e = new PollEngine()
  e.start(10_000)
  e.ingest(msg('1', 'u1', 'a', 18_240))
  e.ingest(msg('2', 'u2', 'a', 9_000))
  const lb = e.leaderboard('A')
  assert.equal(lb[0].secs, 0)
  assert.equal(lb[1].secs, 8.2)
})

test('overall leaderboard: points, tie-break by time, no double count', () => {
  const s = new Session()
  const r = (key: string, option: any, secs: number) => ({ key, name: key.toUpperCase(), option, secs })
  s.record(1, 'A', [r('x', 'A', 5), r('y', 'A', 3), r('z', 'B', 1)])
  s.record(2, 'C', [r('x', 'C', 4), r('y', 'D', 2), r('z', 'C', 9)])
  s.record(3, 'B', [r('x', 'B', 6), r('y', 'B', 2), r('z', 'B', 1)])
  let lb = s.leaderboard()
  assert.deepEqual(lb.map((x) => [x.name, x.correct, x.secs]), [['X', 3, 15], ['Y', 2, 5], ['Z', 2, 10]])
  assert.equal(s.pollCount(), 3)
  // revealing poll 1 again with a different correct option replaces it (not added twice)
  s.record(1, 'B', [r('x', 'A', 5), r('y', 'A', 3), r('z', 'B', 1)])
  lb = s.leaderboard()
  assert.deepEqual(lb.map((x) => [x.name, x.correct]), [['Z', 3], ['X', 2], ['Y', 1]])
  assert.equal(s.pollCount(), 3)
  s.reset()
  assert.deepEqual(s.leaderboard(), [])
})

test('multi-correct parsing', () => {
  for (const [t, k] of [['AC', 'A,C'], ['a,c', 'A,C'], ['A and C', 'A,C'], ['c a', 'A,C'], ['option b d', 'B,D'], ['answer: a, b, d', 'A,B,D'], ['abcd', 'A,B,C,D'], ['a', 'A'], ['AAC', 'A,C'], ['A & D', 'A,D']] as const)
    assert.equal(parseMulti(t), k, t)
  for (const t of ['bad', 'dad', 'cab', 'hello', 'a e', 'ae', 'option', '', 'a or c', 'a1']) assert.equal(parseMulti(t), null, t)
})

test('true/false parsing', () => {
  for (const [t, v] of [['true', 'TRUE'], ['TRUE', 'TRUE'], ['TrUe', 'TRUE'], ['t', 'TRUE'], ['T', 'TRUE'], ['false', 'FALSE'], ['FALSE', 'FALSE'], ['fAlSe', 'FALSE'], ['f', 'FALSE'], ['true true', 'TRUE'], ['ffff', 'FALSE'], ['option true', 'TRUE'], ['Answer: False', 'FALSE'], ['  True!! ', 'TRUE']] as const)
    assert.equal(parseTF(t), v, t)
  for (const t of ['tf', 'true false', 'yes', 'trues', 'tr', '', 'a']) assert.equal(parseTF(t), null, t)
})

test('integer parsing', () => {
  for (const [t, v] of [['42', '42'], ['-5', '-5'], ['+7', '7'], ['  12 ', '12'], ['ans = -3', '-3'], ['answer is 12', '12'], ['(8)', '8'], ['12.', '12'], ['007', '7'], ['-0', '0'], ['\u22125', '-5'], ['ans: 9', '9']] as const)
    assert.equal(parseInteger(t), v, t)
  for (const t of ['3.5', 'abc', '1,000', '4 2', '', '-', '12a', '1234567890', 'a']) assert.equal(parseInteger(t), null, t)
})

test('correct-answer normalizing and labels', () => {
  assert.equal(normalizeCorrect('single', 'c'), 'C')
  assert.equal(normalizeCorrect('single', 'E'), null)
  assert.equal(normalizeCorrect('multi', 'C,A'), 'A,C')
  assert.equal(normalizeCorrect('multi', ''), null)
  assert.equal(normalizeCorrect('tf', 'true'), 'TRUE')
  assert.equal(normalizeCorrect('tf', 'maybe'), null)
  assert.equal(normalizeCorrect('int', '-12'), '-12')
  assert.equal(normalizeCorrect('int', '1.5'), null)
  assert.equal(labelFor('multi', 'A,C'), 'A + C')
  assert.equal(labelFor('tf', 'FALSE'), 'False')
})

test('engine: multiple-correct is all-or-nothing, first answer wins', () => {
  const e = new PollEngine()
  e.start(0, 'multi')
  e.ingest(msg('1', 'u1', 'AC', 3000))
  e.ingest(msg('2', 'u2', 'a', 4000))
  e.ingest(msg('3', 'u3', 'A,C,D', 5000))
  e.ingest(msg('4', 'u1', 'B', 6000)) // ignored: u1 already answered
  assert.equal(e.total(), 3)
  assert.deepEqual(e.counts(), { A: 3, B: 0, C: 2, D: 1 })
  assert.deepEqual(e.leaderboard('A,C').map((r) => r.channelId), ['u1'])
  assert.equal(e.correctCount('A,C'), 1)
  const bars = e.bars('A,C')
  assert.deepEqual(bars.map((b) => [b.key, b.pct, b.right]), [['A', 100, true], ['B', 0, false], ['C', 67, true], ['D', 33, false]])
})

test('engine: true/false bars sum to 100 and score correctly', () => {
  const e = new PollEngine()
  e.start(0, 'tf')
  ;['true', 'T', 'false', 'hello'].forEach((t, i) => e.ingest(msg('m' + i, 'u' + i, t, 1000 * (i + 1))))
  const bars = e.bars('TRUE')
  assert.deepEqual(bars.map((b) => [b.label, b.count, b.pct, b.right]), [['True', 2, 67, true], ['False', 1, 33, false]])
  assert.deepEqual(e.leaderboard('TRUE').map((r) => r.secs), [1, 2])
})

test('engine: integer polls tally most common answers and include the correct one', () => {
  const e = new PollEngine()
  e.start(0, 'int')
  const answers = ['5', '5', '5', '-2', '-2', '7', '10', '11', '12', '13', '3.5', 'abc']
  answers.forEach((t, i) => e.ingest(msg('m' + i, 'u' + i, t, 1000)))
  assert.equal(e.total(), 10)
  let bars = e.bars(null)
  assert.equal(bars.length, 6)
  assert.deepEqual(bars.slice(0, 2).map((b) => [b.key, b.count, b.pct]), [['5', 3, 30], ['-2', 2, 20]])
  bars = e.bars('99') // nobody said 99 -> still shown, with 0 votes, marked right
  assert.deepEqual(bars.at(-1), { key: '99', label: '99', count: 0, pct: 0, right: true })
  assert.deepEqual(e.leaderboard('5').length, 3)
  assert.ok(e.toCsv('5').includes('Nu0,5,yes,1'))
})

test('session works with any answer type', () => {
  const s = new Session()
  s.record(1, 'A,C', [{ key: 'x', name: 'X', option: 'A,C', secs: 4 }, { key: 'y', name: 'Y', option: 'A', secs: 2 }])
  s.record(2, 'TRUE', [{ key: 'x', name: 'X', option: 'FALSE', secs: 1 }, { key: 'y', name: 'Y', option: 'TRUE', secs: 3 }])
  assert.deepEqual(s.leaderboard().map((r) => [r.name, r.correct, r.secs]), [['Y', 1, 3], ['X', 1, 4]])
})

test('more answer styles (multi)', () => {
  for (const [t, k] of [['A+C', 'A,C'], ['a/c', 'A,C'], ['a|c', 'A,C'], ['A-C', 'A,C'], ['a n c', 'A,C'], ['a aur c', 'A,C'], ['A plus C', 'A,C'], ['both a and c', 'A,C'], ['(a)(c)', 'A,C'], ['a, c and d', 'A,C,D'], ['A.C.', 'A,C'], ['options a c', 'A,C'], ['answers are a and b', 'A,B'], ['ac sir', 'A,C'], ['a c is correct', 'A,C'], ['A ✅ C ✅', 'A,C'], ['\u090F \u0938\u0940', 'A,C'], ['ACD', 'A,C,D'], ['  Ac  ', 'A,C']] as const)
    assert.equal(parseMulti(t), k, t)
  for (const t of ['a or c', 'ace', 'a c e', 'both', 'sir', '👍', 'ab cde']) assert.equal(parseMulti(t), null, t)
})

test('more answer styles (true/false)', () => {
  for (const [t, v] of [['truee', 'TRUE'], ['TRUEEE', 'TRUE'], ['tru', 'TRUE'], ['ture', 'TRUE'], ['treu', 'TRUE'], ['t t t', 'TRUE'], ['truetrue', 'TRUE'], ['True sir', 'TRUE'], ['true ✅', 'TRUE'], ['it is true'.split(' ').slice(2).join(' '), 'TRUE'], ['falsee', 'FALSE'], ['FALSEEE', 'FALSE'], ['fals', 'FALSE'], ['flase', 'FALSE'], ['fasle', 'FALSE'], ['f f', 'FALSE'], ['falsefalse', 'FALSE'], ['f', 'FALSE'], ['F', 'FALSE'], ['False mam', 'FALSE'], ['false ❌', 'FALSE'], ['answer is false', 'FALSE']] as const)
    assert.equal(parseTF(t), v, t)
  for (const t of ['tf', 'ft', 'true f', 'yes', 'no', 'trues', 'tr', 'fa', '❌']) assert.equal(parseTF(t), null, t)
})

test('more answer styles (single)', () => {
  for (const [t, o] of [['b sir', 'B'], ['sir b', 'B'], ['C mam', 'C'], ['answer is b', 'B'], ['b is correct', 'B'], ['B ✅', 'B'], ['\u092C\u0940', 'B'], ['\u0921\u0940', 'D'], ['a ji', 'A'], ['  Option:  c ', 'C']] as const)
    assert.equal(parseAnswer(t), o, t)
  for (const t of ['sir', 'a b', '5', 'true']) assert.equal(parseAnswer(t), null, t)
})

test('more answer styles (integer)', () => {
  for (const [t, v] of [['minus 5', '-5'], ['negative 12', '-12'], ['plus 3', '3'], ['5 sir', '5'], ['sir 5', '5'], ['x = 4', '4'], ['x=-4', '-4'], ['a = 9', '9'], ['The answer is 7', '7'], ['ans -5', '-5'], ['= 5'.replace('= ', ''), '5'], ['5 ✅', '5'], ['\u096B', '5'], ['\u0967\u0968', '12'], ['-  5', '-5']] as const)
    assert.equal(parseInteger(t), v, t)
  for (const t of ['x', 'x = y', '5.5', '5/2', 'five', 'minus', '5 6', 'ans']) assert.equal(parseInteger(t), null, t)
})

test('only the active poll type is evaluated', () => {
  const run = (mode: any, text: string) => {
    const e = new PollEngine()
    e.start(0, mode)
    return e.ingest(msg('1', 'u', text))
  }
  assert.ok(run('single', 'b') && !run('tf', 'b') && !run('int', 'b'))
  assert.ok(run('tf', 'true') && !run('single', 'true') && !run('multi', 'true') && !run('int', 'true'))
  assert.ok(run('int', '5') && !run('single', '5') && !run('tf', '5') && !run('multi', '5'))
  const e = new PollEngine() // nothing is parsed while no poll is open
  assert.equal(e.ingest(msg('1', 'u', 'a')), false)
})

test('switching poll type resets the screen to the new type', () => {
  const e = new PollEngine()
  e.start(0, 'tf')
  e.ingest(msg('1', 'u1', 'true'))
  assert.deepEqual(e.bars(null).map((b) => b.key), ['TRUE', 'FALSE'])
  e.setMode('single') // teacher goes back to Poll Types and picks MCQ
  assert.equal(e.total(), 0)
  assert.deepEqual(e.bars(null).map((b) => b.key), ['A', 'B', 'C', 'D'])
  e.setMode('int')
  assert.deepEqual(e.bars(null), [])
  e.setMode('multi')
  assert.deepEqual(e.bars(null).map((b) => b.key), ['A', 'B', 'C', 'D'])
})

test('watcher: unreadable replies are counted and never treated as "stream ended"', async () => {
  let polls = 0
  const w: ChatWatcher = new ChatWatcher({
    sleep: async () => {},
    onMessage() {},
    onStatus() {},
    fetch: async (url) => {
      if (url.includes('/live_chat?')) return ok(page('c0'))
      if (++polls === 5) w.stop()
      return ok({ somethingNew: true })
    }
  })
  await w.start('dQw4w9WgXcQ')
  assert.ok(w.stats.badPolls >= 3)
})

test('watcher: chat items in an unknown shape are flagged unreadable, normal ones are not', async () => {
  const { parseChatResponse } = await import('./parse.ts')
  const odd = resp([{ addChatItemAction: { item: { liveChatBrandNewRenderer: { id: 'x' } } } }], 'c')
  assert.equal(parseChatResponse(odd).readable, false)
  assert.equal(parseChatResponse(resp([item('1', 'u', 'a')], 'c')).readable, true)
  assert.equal(parseChatResponse(resp([], 'c')).readable, true)
})

test('session: save and restore keeps the scores', () => {
  const s = new Session()
  s.record(1, 'A', [{ key: 'u1', name: 'Asha', option: 'A', secs: 2 }])
  const s2 = new Session()
  assert.equal(s2.load(JSON.parse(JSON.stringify(s.toJSON()))), 1)
  assert.equal(s2.leaderboard()[0].name, 'Asha')
  assert.equal(new Session().load('garbage'), 0)
})

test('csv: formula-injection neutralised, quotes kept', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"')
  for (const c of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) assert.ok(csvCell(c).startsWith("'") || csvCell(c).startsWith('"\''), c)
  assert.equal(csvCell('Ravi'), 'Ravi')
  assert.equal(csvCell('a,b'), '"a,b"')
})

test('names: control/bidi stripped and capped', () => {
  assert.equal(clean('A\u202eB\u0000C', 60), 'A B C')
  assert.equal(clean('x'.repeat(500), 60).length, 60)
})

test('engine: long/odd names are cleaned; backlog is never counted', () => {
  const e = new PollEngine()
  e.start()
  assert.equal(e.ingest({ id: '1', channelId: 'c1', name: 'Z'.repeat(300), text: 'a', at: Date.now() }), true)
  assert.equal(e.ingest({ id: '2', channelId: 'c2', name: 'Old', text: 'a', at: Date.now(), backlog: true }), false)
  assert.ok(e.toCsv('A').split('\n')[1].split(',')[0].length <= 60)
})

test('watcher: first batch after connect is marked backlog, later ones are live', async () => {
  let call = 0
  const got: { text: string; backlog?: boolean }[] = []
  const w = new ChatWatcher({
    sleep: async () => {},
    onMessage: (m) => got.push({ text: m.text, backlog: m.backlog }),
    onStatus: () => {},
    fetch: async (url) => {
      if (url.includes('/live_chat?')) return ok(page('c0'))
      call++
      if (call === 1) return ok(resp([item('1', 'u1', 'a')], 'c1'))
      if (call === 2) return ok(resp([item('2', 'u2', 'b')], 'c2'))
      return ok(resp([], null))
    }
  })
  await w.start('https://youtu.be/dQw4w9WgXcQ')
  assert.deepEqual(got, [{ text: 'a', backlog: true }, { text: 'b', backlog: undefined }])
})

test('trust: only our own renderer pages are trusted', () => {
  const dev = 'http://localhost:5173'
  assert.equal(isTrustedUrl('http://localhost:5173/', dev), true)
  assert.equal(isTrustedUrl('http://localhost:5173/#bubble', dev), true)
  assert.equal(isTrustedUrl('file:///C:/Users/x/AppData/Local/Programs/app/resources/app.asar/out/renderer/index.html#bubble'), true)
  assert.equal(isTrustedUrl('file:///etc/passwd'), false)
  assert.equal(isTrustedUrl('https://evil.example/renderer/index.html', dev), false)
  assert.equal(isTrustedUrl('http://localhost:5174/', dev), false)
  assert.equal(isTrustedUrl('http://localhost:5173/', null), false)
  assert.equal(isTrustedUrl('', dev), false)
  assert.equal(isTrustedUrl(undefined, dev), false)
  assert.equal(isTrustedUrl('not a url', dev), false)
})

/* ---- cloud login against a mock Supabase ---- */
function mockCloud(opts: { status?: string; offline?: boolean } = {}) {
  const users: Record<string, string> = { [emailFor('ravi_01')]: 'goodpass1' }
  const refresh = new Map<string, string>()
  const log: { url: string; headers: any; body: any }[] = []
  let status = opts.status ?? 'active'
  let n = 0
  const j = (code: number, v: any) => ({ ok: code < 300, status: code, json: async () => v })
  const fetch = async (url: string, init: any) => {
    if (opts.offline) throw new Error('down')
    const body = init?.body ? JSON.parse(init.body) : null
    log.push({ url, headers: init?.headers, body })
    if (url.includes('grant_type=password')) {
      if (users[body.email] !== body.password) return j(400, { error_code: 'invalid_credentials' })
      const rt = 'rt' + ++n
      refresh.set(rt, body.email)
      return j(200, { access_token: 'at' + n, refresh_token: rt, expires_in: 3600 })
    }
    if (url.includes('grant_type=refresh_token')) {
      const em = refresh.get(body.refresh_token)
      if (!em) return j(400, { error_code: 'refresh_token_not_found' })
      return j(200, { access_token: 'at' + ++n, refresh_token: body.refresh_token, expires_in: 3600 })
    }
    if (url.endsWith('/rest/v1/rpc/get_my_access')) return j(200, { username: 'ravi_01', display_name: 'ravi_01', role: 'teacher', status, expires_at: null, server_time: 'now' })
    if (url.endsWith('/auth/v1/user')) {
      const em = [...refresh.values()][0]
      if (body.current_password !== users[em]) return j(400, {})
      users[em] = body.password
      return j(200, {})
    }
    return j(404, {})
  }
  return { fetch: fetch as any, log, setStatus: (s: string) => (status = s) }
}
const memTok = () => {
  let t: string | null = null
  return { load: () => t, save: (v: string | null) => (t = v), peek: () => t }
}

test('cloud login: right password signs in, username is case-insensitive, key is sent', async () => {
  const m = mockCloud()
  const tok = memTok()
  const c = new CloudAuth({ url: 'https://x.supabase.co', key: 'PUBKEY', fetch: m.fetch, store: tok })
  const r = await c.login('  Ravi_01 ', 'goodpass1')
  assert.equal(r.r, 'ok')
  assert.equal(r.access?.status, 'active')
  assert.equal(c.isActive(), true)
  assert.equal(m.log[0].body.email, 'ravi_01@pollverse.example')
  assert.equal(m.log[0].headers.apikey, 'PUBKEY')
  assert.equal(m.log[1].headers.Authorization, 'Bearer at1')
  assert.equal(tok.peek(), 'rt1')
})

test('cloud login: wrong password / bad username / non-active status', async () => {
  const m = mockCloud({ status: 'suspended' })
  const c = new CloudAuth({ url: 'u', key: 'k', fetch: m.fetch, store: memTok() })
  assert.equal((await c.login('ravi_01', 'nope')).r, 'bad')
  assert.equal((await c.login('a b', 'x')).r, 'badname')
  assert.equal((await c.login('ravi_01', '')).r, 'badname')
  const r = await c.login('ravi_01', 'goodpass1')
  assert.equal(r.r, 'ok')
  assert.equal(r.access?.status, 'suspended')
  assert.equal(c.isActive(), false)
})

test('cloud login: 5 wrong tries pause 30 seconds, then work again', async () => {
  let t = 1000
  const m = mockCloud()
  const c = new CloudAuth({ url: 'u', key: 'k', fetch: m.fetch, store: memTok(), now: () => t })
  for (let i = 0; i < CLOUD_FAILS; i++) assert.equal((await c.login('ravi_01', 'wrong')).r, 'bad')
  assert.equal((await c.login('ravi_01', 'goodpass1')).r, 'wait')
  t += CLOUD_LOCK + 1
  assert.equal((await c.login('ravi_01', 'goodpass1')).r, 'ok')
})

test('cloud login: no internet is reported as offline, never as a wrong password', async () => {
  const c = new CloudAuth({ url: 'u', key: 'k', fetch: mockCloud({ offline: true }).fetch, store: memTok() })
  assert.equal((await c.login('ravi_01', 'goodpass1')).r, 'offline')
  assert.equal(await c.resume(), 'none')
})

test('cloud resume: remembered session signs in without a password; revoked one is forgotten', async () => {
  const m = mockCloud()
  const tok = memTok()
  await new CloudAuth({ url: 'u', key: 'k', fetch: m.fetch, store: tok }).login('ravi_01', 'goodpass1')
  const c2 = new CloudAuth({ url: 'u', key: 'k', fetch: m.fetch, store: tok })
  assert.equal(await c2.resume(), 'ok')
  assert.equal(c2.isActive(), true)
  tok.save('revoked-token')
  const c3 = new CloudAuth({ url: 'u', key: 'k', fetch: m.fetch, store: tok })
  assert.equal(await c3.resume(), 'none')
  assert.equal(tok.peek(), null)
})

test('cloud: owner suspends a teacher -> next refresh shows suspended', async () => {
  const m = mockCloud()
  const c = new CloudAuth({ url: 'u', key: 'k', fetch: m.fetch, store: memTok() })
  await c.login('ravi_01', 'goodpass1')
  m.setStatus('suspended')
  const a = await c.refreshAccess()
  assert.equal(typeof a === 'object' && a.status, 'suspended')
  assert.equal(c.isActive(), false)
})

test('cloud change password: old one verified, short new one refused, new one works after', async () => {
  const m = mockCloud()
  const tok = memTok()
  const c = new CloudAuth({ url: 'u', key: 'k', fetch: m.fetch, store: tok })
  assert.equal((await c.changePassword('ravi_01', 'goodpass1', 'abc')).r, 'short')
  assert.equal((await c.changePassword('ravi_01', 'WRONG', 'newpass99')).r, 'bad')
  assert.equal((await c.changePassword('ravi_01', 'goodpass1', 'newpass99')).r, 'ok')
  assert.equal(c.current(), null) // signed out, must log in again
  assert.equal(tok.peek(), null)
  assert.equal((await c.login('ravi_01', 'goodpass1')).r, 'bad')
  assert.equal((await c.login('ravi_01', 'newpass99')).r, 'ok')
})

/* ---- licence: expiry, suspension, offline grace, clock tricks ---- */
function fakeCloud(first: any) {
  let cur: any = null
  const st = { next: first as any }
  return {
    st,
    set: (a: any) => (cur = a),
    c: {
      current: () => cur,
      login: async () => {
        cur = st.next
        return { r: 'ok', wait: 0, access: cur }
      },
      refreshAccess: async () => {
        if (st.next === 'offline' || st.next === 'signedout') {
          if (st.next === 'signedout') cur = null
          return st.next
        }
        cur = st.next
        return cur
      },
      logout: () => (cur = null)
    }
  }
}
const acc = (o: any = {}) => ({ username: 'ravi', displayName: 'ravi', role: 'teacher', status: 'active', expiresAt: null, serverTime: new Date(1_000_000_000_000).toISOString(), ...o })
const clk = () => {
  const k = { m: 0, w: 1_000_000_000_000 }
  return { k, clock: { mono: () => k.m, wall: () => k.w }, adv: (ms: number) => ((k.m += ms), (k.w += ms)) }
}

test('licence: active allows, suspended on next check locks, reactivated unlocks', async () => {
  const f = fakeCloud(acc())
  const t = clk()
  const L = new Licence(f.c, t.clock)
  await L.login('ravi', 'x')
  assert.equal(L.allowed(), true)
  f.st.next = acc({ status: 'suspended' })
  await L.tick()
  assert.equal(L.allowed(), false)
  assert.equal(L.lockReason(), 'suspended')
  f.st.next = acc({ status: 'active' })
  await L.tick()
  assert.equal(L.allowed(), true)
})

test('licence: offline works for 24h, then locks; coming back online resets it', async () => {
  const f = fakeCloud(acc())
  const t = clk()
  const L = new Licence(f.c, t.clock)
  await L.login('ravi', 'x')
  f.st.next = 'offline'
  t.adv(GRACE_MS - 3600_000)
  await L.tick()
  assert.equal(L.allowed(), true)
  assert.equal(L.info().offlineHoursLeft, 1)
  t.adv(2 * 3600_000)
  assert.equal(L.allowed(), false)
  assert.equal(L.lockReason(), 'offline')
  f.set(acc())
  f.st.next = acc()
  await L.tick()
  assert.equal(L.allowed(), true)
  assert.equal(L.info().offlineHoursLeft, null)
})

test('licence: setting the computer clock back does not extend offline access', async () => {
  const f = fakeCloud(acc())
  const t = clk()
  const L = new Licence(f.c, t.clock)
  await L.login('ravi', 'x')
  f.st.next = 'offline'
  await L.tick()
  t.k.m += GRACE_MS + 1000 // real time passes (monotonic clock)
  t.k.w -= 10 * 86400_000 // teacher sets the wall clock back
  assert.equal(L.allowed(), false)
})

test('licence: expiry date is enforced even offline, using server time + elapsed', async () => {
  const exp = new Date(1_000_000_000_000 + 2 * 3600_000).toISOString()
  const f = fakeCloud(acc({ expiresAt: exp }))
  const t = clk()
  const L = new Licence(f.c, t.clock)
  await L.login('ravi', 'x')
  f.st.next = 'offline'
  await L.tick()
  t.adv(3600_000)
  assert.equal(L.allowed(), true)
  t.adv(2 * 3600_000)
  assert.equal(L.allowed(), false)
  assert.equal(L.lockReason(), 'expired')
})

test('licence: expiry warning only inside the last 7 days; session ended by server', async () => {
  const soon = new Date(1_000_000_000_000 + 3 * 86400_000 - 1000).toISOString()
  const far = new Date(1_000_000_000_000 + 30 * 86400_000).toISOString()
  const t = clk()
  const a = new Licence(fakeCloud(acc({ expiresAt: soon })).c, t.clock)
  await a.login('r', 'x')
  assert.equal(a.info().daysLeft, 3)
  const b = new Licence(fakeCloud(acc({ expiresAt: far })).c, t.clock)
  await b.login('r', 'x')
  assert.equal(b.info().daysLeft, null)
  const f = fakeCloud(acc())
  const L = new Licence(f.c, t.clock)
  await L.login('r', 'x')
  f.st.next = 'signedout'
  await L.tick()
  assert.equal(L.allowed(), false)
  assert.equal(L.lockReason(), 'ended')
})

test('cloud: server rejecting the session (401) signs out instead of using offline grace', async () => {
  const base = mockCloud()
  const c = new CloudAuth({ url: 'u', key: 'k', store: memTok(), fetch: base.fetch })
  await c.login('ravi_01', 'goodpass1')
  const c2 = new CloudAuth({ url: 'u', key: 'k', store: memTok(), fetch: (async (u: string, i: any) => (u.endsWith('/rpc/get_my_access') ? { ok: false, status: 401, json: async () => ({}) } : base.fetch(u, i))) as any })
  await c2.login('ravi_01', 'goodpass1').catch(() => {})
  assert.equal(await c2.refreshAccess(), 'signedout')
  assert.equal(c2.current(), null)
})

/* ---- admin edge function against a mock Supabase ---- */
function mockAdmin(opts: { owner?: boolean } = {}) {
  const calls: { url: string; method: string; headers: any; body: any }[] = []
  const users = new Map<string, { id: string; role: string }>([['boss', { id: 'id-boss', role: 'owner' }], ['ravi_01', { id: 'id-ravi', role: 'teacher' }]])
  const r = (code: number, v: any) => ({ ok: code < 300, status: code, json: async () => v })
  const f = async (url: string, init: any = {}) => {
    const body = init.body ? JSON.parse(init.body) : null
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers, body })
    if (url.endsWith('/rpc/is_owner')) return r(200, opts.owner !== false)
    if (url.endsWith('/auth/v1/user')) return r(200, { email: 'boss@pollverse.example' })
    if (url.endsWith('/auth/v1/admin/users') && init.method === 'POST') {
      const u = body.email.split('@')[0]
      if (users.has(u)) return r(422, { error_code: 'email_exists' })
      users.set(u, { id: 'id-' + u, role: 'teacher' })
      return r(200, { id: 'id-' + u })
    }
    if (url.includes('/rest/v1/brands')) {
      const id = /id=eq\.([0-9a-f-]+)/.exec(url)?.[1]
      if (init.method === 'POST') return r(201, [{ id: '11111111-1111-4111-8111-111111111111' }])
      if (init.method === 'PATCH') return r(200, id === '11111111-1111-4111-8111-111111111111' ? [{ id }] : [])
      if (init.method === 'DELETE') return r(204, null)
      if (id) return r(200, id === '11111111-1111-4111-8111-111111111111' ? [{ id }] : [])
      return r(200, [{ id: '11111111-1111-4111-8111-111111111111', name: 'Acme', logo: null }])
    }
    const m = /profiles\?username=eq\.([a-z0-9_]+)/.exec(url)
    if (m) return r(200, users.has(m[1]) ? [users.get(m[1])] : [])
    return r(200, {})
  }
  return { f: f as any, calls }
}
const ENV = { url: 'https://x.supabase.co', serviceKey: 'SERVICE-SECRET', fallbackApiKey: 'ANON' }
const call = (b: any, h: Partial<{ authorization: string; method: string }> = {}) => ({ method: 'POST', authorization: 'Bearer owner-jwt', apikey: 'PUB', body: b, ...h })

test('admin fn: not signed in / not owner / wrong method are refused before anything happens', async () => {
  const m = mockAdmin({ owner: false })
  assert.equal((await adminHandle(call({ action: 'create' }, { authorization: '' }), ENV, m.f)).status, 401)
  assert.equal((await adminHandle(call({ action: 'create', username: 'abc_1', password: 'longenough1' }), ENV, m.f)).status, 403)
  assert.equal((await adminHandle(call({}, { method: 'GET' }), ENV, mockAdmin().f)).status, 405)
  assert.ok(!m.calls.some((c) => c.url.includes('/admin/users')), 'no admin call was made')
})

test('admin fn: owner creates accounts (active for N days), duplicates and bad input rejected', async () => {
  const m = mockAdmin()
  const t = Date.UTC(2026, 0, 1)
  const r = await adminHandle(call({ action: 'create_many', accounts: [{ username: 'Asha_1', password: 'password123', days: 30 }, { username: 'ravi_01', password: 'password123' }, { username: 'a b', password: 'password123' }, { username: 'meena', password: 'short' }] }), ENV, m.f, () => t)
  assert.deepEqual(r.body.results.map((x: any) => x.ok ? 'ok' : x.error), ['ok', 'exists', 'bad_username', 'bad_password'])
  const patch = m.calls.find((c) => c.method === 'PATCH')!
  assert.equal(patch.body.status, 'active')
  assert.equal(patch.body.expires_at, new Date(t + 30 * 86400_000).toISOString())
  const create = m.calls.find((c) => c.url.endsWith('/admin/users'))!
  assert.equal(create.body.email, 'asha_1@pollverse.example')
  assert.equal(create.body.email_confirm, true)
  assert.equal(create.headers.Authorization, 'Bearer SERVICE-SECRET')
  assert.ok(m.calls.some((c) => c.url.endsWith('/rest/v1/audit_log') && c.body.action === 'create_account' && c.body.actor_username === 'boss'))
})

test('admin fn: reset password and delete work for teachers, never for owners', async () => {
  const m = mockAdmin()
  assert.equal((await adminHandle(call({ action: 'reset_password', username: 'ravi_01', password: 'brandnew99' }), ENV, m.f)).status, 200)
  assert.equal(m.calls.find((c) => c.method === 'PUT')!.body.password, 'brandnew99')
  assert.equal((await adminHandle(call({ action: 'reset_password', username: 'boss', password: 'brandnew99' }), ENV, m.f)).status, 403)
  assert.equal((await adminHandle(call({ action: 'delete', username: 'boss' }), ENV, m.f)).status, 403)
  assert.equal((await adminHandle(call({ action: 'delete', username: 'nobody' }), ENV, m.f)).status, 404)
  assert.equal((await adminHandle(call({ action: 'reset_password', username: 'ravi_01', password: 'short' }), ENV, m.f)).status, 400)
  assert.equal((await adminHandle(call({ action: 'delete', username: 'ravi_01' }), ENV, m.f)).status, 200)
  assert.ok(m.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/admin/users/id-ravi')))
})

test('cloud login: spaces/tabs copied along with a password are ignored; blank password is refused', async () => {
  const c = new CloudAuth({ url: 'u', key: 'k', fetch: mockCloud().fetch, store: memTok() })
  assert.equal((await c.login('ravi_01', '   goodpass1 \t')).r, 'ok')
  assert.equal((await c.login('ravi_01', '    ')).r, 'badname')
})

test('password length: 6 characters (e.g. a 6-digit PIN) is allowed, 5 is not', async () => {
  const c = new CloudAuth({ url: 'u', key: 'k', fetch: mockCloud().fetch, store: memTok() })
  assert.equal((await c.changePassword('ravi_01', 'goodpass1', '48291')).r, 'short')
  assert.equal((await c.changePassword('ravi_01', 'goodpass1', '482915')).r, 'ok')
  assert.equal((await c.login('ravi_01', '482915')).r, 'ok')
  const m = mockAdmin()
  const r = await adminHandle(call({ action: 'create_many', accounts: [{ username: 'pin_user', password: '482915', days: 30 }, { username: 'too_short', password: '48291', days: 30 }] }), ENV, m.f)
  assert.deepEqual(r.body.results.map((x: any) => (x.ok ? 'ok' : x.error)), ['ok', 'bad_password'])
})

/* ---- one account, one device ---- */
test('single device: second login gets in_use and stays signed out; release is sent on quit', async () => {
  const calls: string[] = []
  let status = 'active'
  const f: any = async (url: string, init: any) => {
    calls.push(url.replace('https://x', ''))
    const r = (v: any) => ({ ok: true, status: 200, json: async () => v })
    if (url.includes('grant_type=password')) return r({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 })
    if (url.endsWith('/rpc/get_my_access')) return r({ username: 'ravi_01', display_name: 'ravi_01', role: 'teacher', status, expires_at: null, server_time: 'now' })
    return r({})
  }
  const c = new CloudAuth({ url: 'https://x', key: 'k', fetch: f, store: memTok() })
  const a = await c.login('ravi_01', 'goodpass1')
  assert.equal(a.access?.status, 'active')
  await c.release()
  assert.ok(calls.includes('/rest/v1/rpc/release_session'), 'release sent for the active session')
  status = 'in_use'
  const c2 = new CloudAuth({ url: 'https://x', key: 'k', fetch: f, store: memTok() })
  const b = await c2.login('ravi_01', 'goodpass1')
  assert.equal(b.access?.status, 'in_use')
  assert.equal(c2.isActive(), false)
  const n = calls.length
  await c2.release()
  assert.equal(calls.length, n, 'a blocked device does not send a release')
})

test('single device: an active session that is taken over locks at the next check, with the in_use reason', async () => {
  const t = { m: 0, w: 1_000_000 }
  let status = 'active'
  const cloud: any = {
    cur: null as any,
    current() { return this.cur },
    async login() { this.cur = { username: 'r', displayName: 'r', role: 'teacher', status, expiresAt: null, serverTime: new Date(t.w).toISOString() }; return { r: 'ok', wait: 0, access: this.cur } },
    async refreshAccess() { this.cur = { ...this.cur, status }; return this.cur },
    logout() { this.cur = null }
  }
  const L = new Licence(cloud, { mono: () => t.m, wall: () => t.w })
  await L.login('r', 'p')
  assert.equal(L.allowed(), true)
  status = 'in_use'
  await L.tick()
  assert.equal(L.allowed(), false)
  assert.equal(L.lockReason(), 'in_use')
})

/* ---- lifetime plan ---- */
test('lifetime: active with no expiry never expires, never shows a warning, even years later', async () => {
  const f = fakeCloud(acc({ expiresAt: null }))
  const t = clk()
  const L = new Licence(f.c, t.clock)
  await L.login('ravi', 'x')
  t.adv(5 * 365 * 86400_000)
  assert.equal(L.allowed(), true)
  assert.equal(L.info().daysLeft, null)
})

test('admin fn: Lifetime account is created Active with expires_at = null', async () => {
  const m = mockAdmin()
  const r = await adminHandle(call({ action: 'create_many', accounts: [{ username: 'life_01', password: 'password123', days: 'lifetime' }, { username: 'bad_01', password: 'password123', days: 'forever' }] }), ENV, m.f)
  assert.deepEqual(r.body.results.map((x: any) => (x.ok ? 'ok' : x.error)), ['ok', 'bad_days'])
  const patch = m.calls.find((c) => c.method === 'PATCH')!
  assert.equal(patch.body.status, 'active')
  assert.equal(patch.body.expires_at, null)
  assert.ok(m.calls.some((c) => c.url.endsWith('/rest/v1/audit_log') && c.body.detail?.days === 'lifetime'))
})

test('poll leaderboard ranks 25 students fastest first; overall board stays at 10', () => {
  const e = new PollEngine()
  e.start(0)
  for (let i = 1; i <= 30; i++) e.ingest(msg('m' + i, 'u' + i, 'a', i * 1000))
  const b = e.leaderboard('A', 25)
  assert.equal(b.length, 25)
  assert.deepEqual([b[0].rank, b[24].rank], [1, 25])
  assert.equal(b[0].channelId, 'u1')
  assert.equal(b[24].channelId, 'u25')
  assert.ok(b.every((r, i) => i === 0 || r.secs >= b[i - 1].secs))
  assert.equal(e.leaderboard('A').length, 10) // default limit unchanged
})

test('admin fn: create failure other than "exists" reports the real reason', async () => {
  const m = mockAdmin()
  const f2: any = async (url: string, init: any) => {
    if (String(url).endsWith('/auth/v1/admin/users') && init?.method === 'POST') return { ok: false, status: 422, json: async () => ({ error_code: 'weak_password', msg: 'Password should be at least 8 characters.' }) }
    return m.f(url, init)
  }
  const r = await adminHandle(call({ action: 'create_many', accounts: [{ username: 'newbie_1', password: '482915', days: 30 }] }), ENV, f2)
  assert.equal(r.body.results[0].error, 'weak_password')
  assert.match(r.body.results[0].detail, /at least 8/)
})

/* ---- subscription contact ---- */
import { buildMailto, CONTACT_EMAIL, INSTAGRAM_URL } from './contact.ts'
test('contact: mailto goes to the owner with plan + name filled in; bad input cannot change the address', () => {
  const u = buildMailto('Yearly', 'Ravi Kumar')
  assert.ok(u.startsWith('mailto:' + CONTACT_EMAIL + '?subject='))
  const body = decodeURIComponent(u.split('&body=')[1])
  assert.match(body, /Name: Ravi Kumar/)
  assert.match(body, /Plan: Yearly/)
  const evil = buildMailto('<script>', 'x\r\nBcc: evil@x.com')
  assert.ok(evil.startsWith('mailto:' + CONTACT_EMAIL + '?'))
  assert.ok(!/^bcc:/im.test(decodeURIComponent(evil.split('&body=')[1])), 'injected line break was flattened')
  assert.ok(!evil.includes('&bcc='))
  assert.match(decodeURIComponent(evil.split('&body=')[1]), /Plan: Monthly/)
  assert.ok(INSTAGRAM_URL.startsWith('https://www.instagram.com/'))
})

/* ---- add time to a running poll ---- */
import { extendPoll } from './timer.ts'
test('timer: adding time moves the end and the total; junk / ended / too-long requests are refused', () => {
  const now = 1_000_000
  const r = extendPoll(now + 10_000, 60_000, 15, now)!
  assert.equal(r.endsAt, now + 25_000)
  assert.equal(r.totalMs, 75_000)
  const again = extendPoll(r.endsAt, r.totalMs, 30, now)! // two taps stack
  assert.equal(again.endsAt, now + 55_000)
  for (const bad of [0, 4, -15, NaN, 'abc', null, undefined, 301, 1e9]) assert.equal(extendPoll(now + 10_000, 60_000, bad, now), null)
  assert.equal(extendPoll(now - 1, 60_000, 15, now), null) // already closed
  assert.equal(extendPoll(now + 29 * 60_000, 60_000, 90, now), null) // would pass the 30-minute cap
  assert.ok(extendPoll(now + 29 * 60_000, 60_000, 45, now))
})

test('groups: who picked each option (correct and wrong), fastest first, capped at 50', () => {
  const e = new PollEngine()
  e.start(0, 'single')
  for (let i = 0; i < 60; i++) e.ingest(msg('b' + i, 'b' + i, 'B', 1000 + i))
  e.ingest(msg('a2', 'a2', 'A', 900))
  e.ingest(msg('a1', 'a1', 'A', 500))
  e.ingest(msg('d1', 'd1', 'D', 700))
  const g = e.groups('B', 50)
  assert.deepEqual(g.map((x) => [x.key, x.right, x.count]), [['A', false, 2], ['B', true, 60], ['C', false, 0], ['D', false, 1]])
  assert.equal(g[1].rows.length, 50)
  assert.deepEqual(g[0].rows.map((r) => [r.rank, r.name]), [[1, 'Na1'], [2, 'Na2']])
  assert.equal(g[0].rows[0].secs, 0.5)
})

test('groups: multi / integer split into Correct and Wrong with each wrong answer shown', () => {
  const e = new PollEngine()
  e.start(0, 'int')
  e.ingest(msg('1', 'u1', '42', 1000))
  e.ingest(msg('2', 'u2', '7', 2000))
  const g = e.groups('42')
  assert.deepEqual(g.map((x) => [x.key, x.count]), [['RIGHT', 1], ['WRONG', 1]])
  assert.equal(g[1].rows[0].ans, '7')
  assert.equal(g[0].rows[0].ans, undefined)
})

// ---------------- Hall of Fame ----------------
import { aggFromPolls, mergeAgg, buildBoard, classKey, cleanRecord, mergeRecords, prune, type ClassRecord } from './hof.ts'

const D = 86_400_000
const NOW = Date.UTC(2026, 10, 24, 10)
const poll = (correct: string, rows: [string, string, string, number][]) => ({ correct, results: rows.map(([key, name, option, secs]) => ({ key, name, option, secs })) })
const cls = (daysAgo: number, st: ClassRecord['st'], polls = 5, key = 'vid' + daysAgo): ClassRecord => ({ key: key + '_2026-11-01', heldAt: NOW - daysAgo * D, polls, st })

test('hof: class summary counts correct, answered, time and chat-only students', () => {
  const a = aggFromPolls(
    [poll('A', [['c1', 'Ravi', 'A', 2.04], ['c2', 'Meena', 'B', 1]]), poll('B', [['c1', 'Ravi', 'B', 3], ['c2', 'Meena 2', 'B', 4]])],
    new Map([['c3', 'Chat Only'], ['c1', 'Ravi']])
  )
  assert.equal(a.polls, 2)
  assert.deepEqual(a.st.c1, ['Ravi', 2, 2, 50, 1])
  assert.deepEqual(a.st.c2, ['Meena 2', 1, 2, 40, 0])
  assert.deepEqual(a.st.c3, ['Chat Only', 0, 0, 0, 1])
})

test('hof: a restarted app adds to the same class instead of replacing it', () => {
  const first = aggFromPolls([poll('A', [['c1', 'Ravi', 'A', 1]])], {})
  const second = aggFromPolls([poll('C', [['c1', 'Ravi K', 'C', 2], ['c2', 'New', 'D', 1]])], { c9: 'Hi' })
  const m = mergeAgg(first, second)
  assert.equal(m.polls, 2)
  assert.deepEqual(m.st.c1, ['Ravi K', 2, 2, 30, 0])
  assert.deepEqual(m.st.c9, ['Hi', 0, 0, 0, 1])
})

test('hof: class key = video + local day', () => {
  // 23:30 UTC on 23 Nov is already 24 Nov in India (UTC+5:30 -> offset -330)
  assert.equal(classKey('abcDEF12345', Date.UTC(2026, 10, 23, 23, 30), -330), 'abcDEF12345_2026-11-24')
  assert.equal(classKey('abcDEF12345', Date.UTC(2026, 10, 23, 12, 0), -330), 'abcDEF12345_2026-11-23')
})

test('hof: first class = empty board with no awards', () => {
  const b = buildBoard([], 30, NOW)
  assert.equal(b.classes, 0)
  assert.equal(b.champion, null)
  assert.equal(b.regular, null)
  assert.deepEqual(b.top, [])
})

test('hof: champion, regular, speed (needs 10 correct), streak, top list with badges', () => {
  const classes = [
    cls(3, { a: ['Aarav', 6, 6, 120, 1], d: ['Diya', 4, 5, 200, 1], k: ['Kabir', 5, 5, 50, 0] }),
    cls(2, { a: ['Aarav', 5, 5, 100, 1], d: ['Diya', 4, 5, 200, 1], k: ['Kabir', 5, 5, 50, 0] }),
    cls(1, { d: ['Diya', 3, 5, 150, 0], s: ['Saanvi', 1, 1, 10, 0] })
  ]
  const b = buildBoard(classes, 30, NOW)
  assert.equal(b.classes, 3)
  assert.equal(b.students, 4)
  assert.deepEqual(b.champion, { name: 'Aarav', value: '11 Correct Answers · 2 Classes' })
  assert.deepEqual(b.regular, { name: 'Diya', value: '3 / 3 Classes' })
  assert.deepEqual(b.speed, { name: 'Kabir', value: '1.0s Average' }) // Aarav 2.0s avg; Diya 5.0s
  assert.deepEqual(b.streak, { name: 'Diya', value: '3 Classes In A Row' })
  assert.equal(b.rising, null) // needs 4 classes
  assert.deepEqual(b.top.map((t) => [t.rank, t.name, t.correct, t.classes]), [[1, 'Aarav', 11, 2], [2, 'Diya', 11, 3], [3, 'Kabir', 10, 2], [4, 'Saanvi', 1, 1]])
  assert.deepEqual(b.top[0].badges, ['champion'])
  assert.deepEqual(b.top[1].badges, ['regular', 'streak'])
  assert.deepEqual(b.top[2].badges, ['speed'])
})

test('hof: one class only -> no Most Regular / Streak yet; speed needs 10 correct', () => {
  const b = buildBoard([cls(0, { a: ['A', 9, 9, 10, 0] })], 15, NOW)
  assert.ok(b.champion)
  assert.equal(b.regular, null)
  assert.equal(b.streak, null)
  assert.equal(b.speed, null)
})

test('hof: rolling window - 15 days drops older classes, 30 keeps them', () => {
  const classes = [cls(20, { old: ['Old Topper', 50, 50, 100, 0] }), cls(2, { n: ['New Kid', 3, 3, 30, 0] })]
  assert.equal(buildBoard(classes, 15, NOW).champion?.name, 'New Kid')
  assert.equal(buildBoard(classes, 30, NOW).champion?.name, 'Old Topper')
  assert.equal(buildBoard(classes, 15, NOW).classes, 1)
})

test('hof: rising star needs 4 classes and a climb of 3+ places', () => {
  const st = (x: number): ClassRecord['st'] => ({ p: ['P', 9, 9, 9, 0], q: ['Q', 8, 9, 9, 0], r: ['R', 7, 9, 9, 0], z: ['Zoya', x, 9, 9, 0] })
  const b = buildBoard([cls(4, st(1)), cls(3, st(1)), cls(2, st(10)), cls(1, st(10))], 30, NOW)
  assert.deepEqual(b.rising, { name: 'Zoya', value: 'Rank 4 → 1' })
})

test('hof: streak stops at the first missed class', () => {
  const b = buildBoard([cls(3, { a: ['A', 1, 1, 1, 0], b: ['B', 1, 1, 1, 0] }), cls(2, { b: ['B', 1, 1, 1, 0] }), cls(1, { a: ['A', 1, 1, 1, 0], b: ['B', 1, 1, 1, 0] })], 30, NOW)
  assert.deepEqual(b.streak, { name: 'B', value: '3 Classes In A Row' })
})

test('hof: stored data is cleaned; the bigger copy of a class wins; 60-day prune', () => {
  assert.equal(cleanRecord({ key: 'bad key', heldAt: 1, st: {} }), null)
  const r = cleanRecord({ key: 'vid_2026-11-01', held_at: '2026-11-01T10:00:00Z', polls: 3, students: { c1: ['<b>X</b>\u0007', -5, 2, 'x', 1], ['x'.repeat(80)]: ['too long id', 1, 1, 1, 0] } })!
  assert.deepEqual(r.st, { c1: ['<b>X</b>', 0, 2, 0, 1] })
  const small = { key: 'v_2026-11-01', heldAt: 1, polls: 2, st: {} }
  const big = { key: 'v_2026-11-01', heldAt: 1, polls: 5, st: {} }
  assert.equal(mergeRecords([big], [small])[0].polls, 5)
  assert.equal(mergeRecords([small], [big])[0].polls, 5)
  assert.equal(prune([cls(61, {}), cls(59, {})], NOW).length, 1)
})

test('hof: a link with chat but no poll is not counted as a class', () => {
  const b = buildBoard([cls(1, { x: ['Stranger', 0, 0, 0, 1] }, 0), cls(2, { a: ['A', 1, 1, 1, 0] }, 3)], 30, NOW)
  assert.equal(b.classes, 1)
  assert.equal(b.students, 1)
})

import { HofSync, type RpcResult } from './hofSync.ts'
function fakeHof(start = NOW) {
  const disk: Record<string, any> = {}
  const server = new Map<string, any>()
  const calls: string[] = []
  const st = { now: start, net: true }
  const io = {
    load: (f: string) => (disk[f] ? JSON.parse(disk[f]) : null),
    save: (f: string, d: any) => void (disk[f] = JSON.stringify(d)),
    now: () => st.now,
    rpc: async (name: string, body: any): Promise<RpcResult> => {
      calls.push(name)
      if (!st.net) return 'offline'
      if (name === 'hof_save') {
        server.set(body.p_class_key, { class_key: body.p_class_key, held_at: body.p_held_at, polls: body.p_polls, students: body.p_students })
        return { ok: true, status: 204, body: null }
      }
      return { ok: true, status: 200, body: [...server.values()] }
    }
  }
  return { io, disk, server, calls, st, h: new HofSync(io) }
}
const sp = (n: number, who = 'c1') => Array.from({ length: n }, (_, i) => ({ no: i + 1, correct: 'A', results: [{ key: who, name: 'Ravi', option: 'A', secs: 2 }] }))

test('hofSync: no poll = no class; first poll saves + uploads; board shows it', async () => {
  const { h, server } = fakeHof()
  h.setUser('abhi')
  h.selectGroup('class-9')
  h.startClass('abcDEF12345')
  h.chat('c9', 'Chatter')
  assert.equal(h.update([]), false)
  assert.equal(h.update(sp(1)), true)
  await h.flush()
  assert.equal(server.size, 1)
  const v = h.view()
  assert.equal(v.boards[30].classes, 1)
  assert.equal(v.boards[30].students, 2) // the chat-only student counts as present
  assert.equal(v.pending, 0)
})

test('hofSync: offline -> kept on this computer, uploaded later; survives an app restart', async () => {
  const f = fakeHof()
  f.st.net = false
  f.h.setUser('abhi')
  f.h.selectGroup('class-9')
  f.h.startClass('abcDEF12345')
  f.h.update(sp(3))
  await f.h.flush()
  assert.equal(f.h.view().pending, 1)
  assert.equal(f.h.view().offline, true)
  // app restarts (new HofSync, same disk), internet is back, same class continues with a fresh run
  const h2 = new HofSync(f.io)
  h2.setUser('abhi')
  h2.selectGroup('class-9')
  assert.equal(h2.view().boards[30].classes, 1)
  h2.startClass('abcDEF12345')
  h2.update(sp(2))
  f.st.net = true
  await h2.flush()
  assert.equal([...f.server.values()][0].polls, 5) // 3 before the restart + 2 after, not replaced
})

test('hofSync: clearing the class leaderboard mid-class keeps the Hall of Fame totals', () => {
  const { h } = fakeHof()
  h.setUser('abhi')
  h.selectGroup('class-9')
  h.startClass('abcDEF12345')
  h.update(sp(4))
  h.freeze(sp(4))
  h.update([]) // session was reset
  assert.equal(h.view().boards[30].top[0].correct, 4)
  h.update(sp(1))
  assert.equal(h.view().boards[30].top[0].correct, 5)
})

test('hofSync: other computers\' classes arrive on pull; each teacher sees only their own file', async () => {
  const f = fakeHof()
  f.server.set('otherPC1234_2026-11-20', { class_key: 'otherPC1234_2026-11-20', held_at: new Date(NOW - 4 * D).toISOString(), polls: 7, students: { z: ['Zoya', 7, 7, 70, 0] } })
  f.h.setUser('abhi')
  f.h.selectGroup('class-9')
  assert.equal(await f.h.pull(), true)
  assert.equal(f.h.view().legacyBoards[30].champion?.name, 'Zoya')
  assert.equal(f.h.view().legacyBoards[15].classes, 1)
  f.h.setUser('ravi')
  assert.equal(f.h.view().boards[30].classes, 0)
})

test('hofSync: a refused upload (403, e.g. subscription paused) is kept for later; a bad one (400) is dropped', async () => {
  const f = fakeHof()
  f.h.setUser('abhi')
  f.h.selectGroup('class-9')
  f.h.startClass('abcDEF12345')
  f.h.update(sp(2))
  f.io.rpc = async () => ({ ok: false, status: 403, body: null })
  await f.h.flush()
  assert.equal(f.h.view().pending, 1)
  f.io.rpc = async () => ({ ok: false, status: 404, body: null }) // SQL file not run yet on the server
  await f.h.flush()
  assert.equal(f.h.view().pending, 1)
  f.io.rpc = async () => ({ ok: false, status: 400, body: null })
  await f.h.flush()
  assert.equal(f.h.view().pending, 0)
})


import { cleanName, cleanLogo, cleanBrand, lookupBrand, brandLookupGate, olderThan } from './brand.ts'
import { readFileSync as readFileSync2 } from 'node:fs'
/* ---- brands ---- */
const PNG_OK = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 1, 0, 0, 0, 1, 0]), Buffer.alloc(40)]).toString('base64')
const BID = '11111111-1111-4111-8111-111111111111'

test('brand name: plain text, trimmed, control chars and angle brackets removed, 1..30 chars', () => {
  assert.equal(cleanBrandName('  Acme   Maths \n'), 'Acme Maths')
  assert.equal(cleanBrandName('<b>Hi</b>'), 'bHi/b')
  assert.equal(cleanBrandName(''), null)
  assert.equal(cleanBrandName('x'.repeat(31)), null)
  assert.equal(cleanBrandName('x'.repeat(30)), 'x'.repeat(30))
  assert.equal(cleanBrandName(undefined), null)
})

test('brand logo: only a real PNG data URL of sane size passes', () => {
  assert.equal(validLogo(PNG_OK), true)
  assert.equal(validLogo('data:image/svg+xml;base64,PHN2Zz4='), false)
  assert.equal(validLogo('data:image/png;base64,' + Buffer.from('not a png at all, just text........').toString('base64')), false)
  assert.equal(validLogo('http://evil.example/x.png'), false)
  assert.equal(validLogo(PNG_OK + '"onerror=1'), false)
  assert.equal(validLogo('data:image/png;base64,' + 'A'.repeat(300000)), false)
  assert.equal(validLogo(123 as any), false)
})

test('admin fn: brand_save / list / delete / assign work for owner and validate input', async () => {
  const m = mockAdmin()
  assert.equal((await adminHandle(call({ action: 'brand_save', name: '' }), ENV, m.f)).status, 400)
  assert.equal((await adminHandle(call({ action: 'brand_save', name: 'Acme', logo: 'data:image/png;base64,AAAA' }), ENV, m.f)).status, 400)
  const ok = await adminHandle(call({ action: 'brand_save', name: ' Acme Maths ', logo: PNG_OK }), ENV, m.f)
  assert.equal(ok.status, 200)
  const posted = m.calls.find((c) => c.url.includes('/rest/v1/brands') && c.method === 'POST')!
  assert.equal(posted.body.name, 'Acme Maths')
  assert.equal((await adminHandle(call({ action: 'brand_save', id: BID, name: 'New' }), ENV, m.f)).status, 200)
  assert.equal((await adminHandle(call({ action: 'brand_save', id: 'nope', name: 'New' }), ENV, m.f)).status, 400)
  assert.equal((await adminHandle(call({ action: 'brand_list' }), ENV, m.f)).body.brands.length, 1)
  assert.equal((await adminHandle(call({ action: 'brand_delete', id: BID }), ENV, m.f)).status, 200)
  assert.equal((await adminHandle(call({ action: 'brand_delete', id: "1' or 1=1" }), ENV, m.f)).status, 400)
  const a = await adminHandle(call({ action: 'brand_assign', usernames: ['ravi_01', 'boss', 'ghost_1'], brand_id: BID }), ENV, m.f)
  assert.deepEqual(a.body.results.map((x: any) => x.error ?? 'ok'), ['ok', 'owner_protected', 'no_such_user'])
  assert.equal((await adminHandle(call({ action: 'brand_assign', username: 'ravi_01', brand_id: '22222222-2222-4222-8222-222222222222' }), ENV, m.f)).status, 400)
  assert.equal((await adminHandle(call({ action: 'brand_assign', username: 'ravi_01', brand_id: null }), ENV, m.f)).status, 200)
})

test('admin fn: brand actions are owner-only', async () => {
  const m = mockAdmin({ owner: false })
  for (const action of ['brand_save', 'brand_list', 'brand_delete', 'brand_assign']) assert.equal((await adminHandle(call({ action, name: 'x' }), ENV, m.f)).status, 403)
})

test('admin fn: create_many applies the chosen brand; a fake brand id stops everything', async () => {
  const m = mockAdmin()
  const r = await adminHandle(call({ action: 'create_many', brand_id: BID, accounts: [{ username: 'teach_1', password: 'password123', days: 30 }] }), ENV, m.f)
  assert.equal(r.body.results[0].ok, true)
  assert.ok(m.calls.some((c) => c.method === 'PATCH' && c.body?.brand_id === BID))
  const bad = await adminHandle(call({ action: 'create_many', brand_id: '33333333-3333-4333-8333-333333333333', accounts: [{ username: 'teach_2', password: 'password123' }] }), ENV, m.f)
  assert.equal(bad.status, 400)
  assert.ok(!m.calls.some((c) => c.url.endsWith('/auth/v1/admin/users') && c.body?.email?.startsWith('teach_2')))
})

/* ---- app side brand handling ---- */
test('app brand: server values are re-checked before they can reach the screen', () => {
  assert.equal(cleanName('  Sharma   Classes '), 'Sharma Classes')
  assert.equal(cleanName('<script>'), 'script')
  assert.equal(cleanName('x'.repeat(31)), null)
  assert.ok(cleanLogo(PNG_OK))
  assert.equal(cleanLogo('data:image/png;base64,AAAA'), null)
  assert.equal(cleanLogo('javascript:alert(1)'), null)
  assert.deepEqual(cleanBrand({ name: 'Ok', logo: 'nope' }), { name: 'Ok', logo: null }, 'bad logo: name kept, neutral icon used')
  assert.deepEqual(cleanBrand({ name: 'Only Name', logo: null }), { name: 'Only Name', logo: null })
  assert.equal(cleanBrand({ name: '', logo: PNG_OK }), null)
  assert.deepEqual(cleanBrand({ name: 'Ok', logo: PNG_OK }), { name: 'Ok', logo: PNG_OK })
})

test('app brand: lookup sends only the username, never fails loudly', async () => {
  const sent: any[] = []
  const f = (async (u: string, i: any) => { sent.push({ u, i }); return { ok: true, status: 200, json: async () => [{ name: 'Acme', logo: PNG_OK }] } }) as any
  assert.deepEqual(await lookupBrand('https://x', 'PUBKEY', ' Asha_1 ', f), { name: 'Acme', logo: PNG_OK })
  assert.equal(sent[0].u, 'https://x/rest/v1/rpc/brand_for_username')
  assert.equal(sent[0].i.body, JSON.stringify({ p_username: 'asha_1' }))
  assert.equal(await lookupBrand('https://x', 'k', 'a b!', f), 'none')
  assert.equal(sent.length, 1, 'bad usernames never leave the PC')
  assert.equal(await lookupBrand('https://x', 'k', 'asha_1', (async () => ({ ok: true, status: 200, json: async () => [] })) as any), 'none')
  assert.equal(await lookupBrand('https://x', 'k', 'asha_1', (async () => { throw new Error('offline') }) as any), 'error')
  assert.equal(await lookupBrand('https://x', 'k', 'asha_1', (async () => ({ ok: false, status: 500, json: async () => ({}) })) as any), 'error')
  assert.deepEqual(await lookupBrand('https://x', 'k', 'asha_1', (async () => ({ ok: true, status: 200, json: async () => [{ name: 'Evil', logo: 'http://x/y.png' }] })) as any), { name: 'Evil', logo: null })
})

test('app brand: lookup throttle and cache', () => {
  let t = 0
  const g = brandLookupGate(3, 1000, 5000, () => t)
  assert.ok(g.allow() && g.allow() && g.allow())
  assert.equal(g.allow(), false)
  t = 1500
  assert.ok(g.allow())
  g.remember('a', 'none'); assert.equal(g.cached('a'), 'none'); t = 9000; assert.equal(g.cached('a'), undefined)
})

test('min app version: older versions are blocked, garbage never blocks', () => {
  assert.equal(olderThan('1.19.9', '1.20.0'), true)
  assert.equal(olderThan('1.20.0', '1.20.0'), false)
  assert.equal(olderThan('1.20.1', '1.20.0'), false)
  assert.equal(olderThan('2.0.0', '1.99.9'), false)
  assert.equal(olderThan('1.0.0', '0.0.0'), false)
  assert.equal(olderThan('1.0.0', 'abc'), false)
  assert.equal(olderThan('1.0.0', null), false)
})


test('hardening config: fuses, bytecode, no source maps, Unacademy name kept as the default', () => {
  const pkg = JSON.parse(readFileSync2(new URL('../../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.build.appId, 'com.abhibhaiya.ytpoll', 'appId must never change (auto-update)')
  assert.equal(pkg.productName, 'Unacademy YT Poll')
  assert.equal(pkg.build.afterPack, 'scripts/afterPack.cjs')
  assert.equal(pkg.build.asar, true)
  assert.ok(pkg.devDependencies['@electron/fuses'])
  assert.match(pkg.scripts.release, /check-build/)
  assert.match(pkg.scripts.dist, /check-build/)
  const vite = readFileSync2(new URL('../../electron.vite.config.ts', import.meta.url), 'utf8')
  assert.match(vite, /bytecodePlugin/)
  assert.ok(!/sourcemap:\s*true/.test(vite))
  const wf = readFileSync2(new URL('../../.github/workflows/build-windows.yml', import.meta.url), 'utf8')
  assert.equal((wf.match(/PV_BYTECODE: '1'/g) || []).length, 2)
  const main = readFileSync2(new URL('../main/index.ts', import.meta.url), 'utf8')
  assert.match(main, /DEFAULT_NAME = 'Unacademy YT Poll'/)
})


test('class groups: mandatory selection, same video/day stays isolated, legacy excluded, custom persists', async () => {
  const f = fakeHof()
  f.h.setUser('abhi')
  f.h.startClass('abcDEF12345')
  assert.equal(f.h.update(sp(1)), false)
  assert.equal(f.h.view().activeGroup, null)
  assert.equal(f.h.selectGroup('class-9'), true)
  f.h.startClass('abcDEF12345')
  f.h.update(sp(3, 'nine'))
  f.h.endClass(sp(3, 'nine'))
  assert.equal(f.h.selectGroup('class-10'), true)
  f.h.startClass('abcDEF12345')
  f.h.update(sp(1, 'ten'))
  assert.equal(f.h.view().boards[30].top[0].correct, 1)
  await f.h.flush()
  assert.equal(f.server.size, 2)
  f.h.endClass(sp(1, 'ten'))
  f.h.selectGroup('class-9')
  assert.equal(f.h.view().boards[30].top[0].correct, 3)
  const id = f.h.addGroup('JEE Foundation')
  assert.equal(id, 'jee-foundation')
  assert.equal(f.h.addGroup('Legacy'), null)
  assert.equal(f.h.selectGroup(id), true)
  f.h.startClass('abcDEF12345')
  f.h.update(sp(2, 'jee'))
  await f.h.flush()
  const next = new HofSync(f.io)
  next.setUser('abhi')
  assert.equal(next.view().activeGroup, null)
  assert.equal(next.selectGroup('jee-foundation'), true)
  assert.equal(next.view().boards[30].top[0].correct, 2)
  const fresh = new HofSync({...f.io, load: () => null, save: () => {}})
  fresh.setUser('abhi')
  await fresh.pull()
  assert.equal(fresh.selectGroup('class-10'), true)
  assert.equal(fresh.view().boards[30].top[0].correct, 1)
  assert.equal(fresh.selectGroup('jee-foundation'), true)
  assert.equal(fresh.view().boards[30].top[0].correct, 2)
})

import { Session as StreakSession } from './session.ts'
test('streaks: correct in a row up to the latest poll; wrong or skipped breaks it; best streak + summary', () => {
  const s = new StreakSession()
  const r = (key: string, option: string, secs = 3) => ({ key, name: key.toUpperCase(), option, secs })
  s.record(1, 'A', [r('a', 'A'), r('b', 'A'), r('c', 'B')])
  s.record(2, 'B', [r('a', 'B'), r('b', 'C'), r('c', 'B')])
  s.record(3, 'C', [r('a', 'C', 1.2), r('c', 'C')])
  assert.deepEqual(s.streaks(2), { a: 3, c: 2 })
  s.record(4, 'D', [r('a', 'A'), r('c', 'D')])
  assert.deepEqual(s.streaks(2), { c: 3 })
  assert.deepEqual(s.bestStreak(), { name: 'A', n: 3 })
  const sum = s.summary()
  assert.equal(sum.polls, 4); assert.equal(sum.students, 3); assert.equal(sum.answers, 10); assert.equal(sum.accuracy, 70)
  assert.deepEqual(sum.fastest, { name: 'A', secs: 1.2 })
})

import { buildCard, caption as cardCaption, pngBytes, SEND_ERRORS } from './dailyCard.ts'
import { handle as tgSend, isPng, isPdf, cleanName as tgCleanName } from '../../supabase/functions/telegram-send/index.ts'
import { tgTarget, tgProbe } from '../../supabase/functions/admin-users/index.ts'

test('daily card: trend vs previous class, NEW, most improved, streak, badges; no trend without a previous class', () => {
  const all = [
    { rank: 1, key: 'a', name: 'Aarav', correct: 8, answered: 8, acc: 100, avg: 2.4, best: 8 },
    { rank: 2, key: 'b', name: 'Priya', correct: 8, answered: 8, acc: 100, avg: 4.1, best: 4 },
    { rank: 3, key: 'c', name: 'Rohit', correct: 7, answered: 8, acc: 88, avg: 5.8, best: 6 },
    { rank: 4, key: 'd', name: 'Ananya', correct: 7, answered: 8, acc: 88, avg: 7.5, best: 2 },
    { rank: 5, key: 'e', name: 'Ishita', correct: 6, answered: 8, acc: 75, avg: 9, best: 1 }
  ]
  const base = { teacher: "Shivangi Ma'am", link: 't.me/x', logo: null, group: 'Class 11', date: '11 Dec 2026 · Thu', polls: 8, students: 40, accuracy: 68 }
  const d = buildCard({ ...base, all, prev: new Map([['a', 2], ['b', 1], ['d', 7], ['e', 14]]), fastest: { key: 'd', name: 'Ananya', secs: 1.4 } })
  assert.deepEqual(d.rows.map((r) => r.trend), [1, -1, 'new', 3, 9])
  assert.deepEqual(d.improved, { name: 'Ishita', up: 9 })
  assert.deepEqual(d.streak, { name: 'Aarav', n: 8 })
  assert.deepEqual(d.rows[3].badges, ['⚡ 1.4s'])
  assert.deepEqual(d.rows[4].badges, ['🚀 ▲9'])
  const first = buildCard({ ...base, all, prev: null, fastest: null })
  assert.ok(first.rows.every((r) => r.trend === null)); assert.equal(first.improved, null)
  assert.match(cardCaption({ teacher: "Shivangi Ma'am", group: 'Class 11', date: 'x', polls: 1, students: 1, champion: 'Aarav' }), /1 Poll · 1 Student/)
  assert.ok(SEND_ERRORS.no_channel)
  const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0]).toString('base64')
  assert.ok(pngBytes(png)); assert.equal(pngBytes('data:text/html;base64,AAAA'), null)
})

test('admin: telegram link parsing + bot check (channel needs admin; group member is fine)', async () => {
  assert.equal(tgTarget('https://t.me/mathsvalebhaiya'), '@mathsvalebhaiya')
  assert.equal(tgTarget('@mathsvalebhaiya'), '@mathsvalebhaiya')
  assert.equal(tgTarget('-1001234567890'), '-1001234567890')
  assert.equal(tgTarget('https://t.me/+AbCd'), null)
  assert.equal(tgTarget('https://evil.com/x'), null)
  const fake = (type: string, member: any) => async (u: string) => ({ ok: true, status: 200, json: async () => (
    u.includes('/getMe') ? { ok: true, result: { id: 9, username: 'PollBot' } } :
    u.includes('/getChat?') ? { ok: true, result: { id: -1001, type, title: 'Maths Wale Bhaiya' } } :
    { ok: true, result: member }) })
  const ch = await tgProbe('t', '@x', fake('channel', { status: 'member' }) as any)
  assert.ok(ch.ok && ch.can === false && ch.title === 'Maths Wale Bhaiya')
  const chA = await tgProbe('t', '@x', fake('channel', { status: 'administrator', can_post_messages: true }) as any)
  assert.ok(chA.ok && chA.can === true)
  const gr = await tgProbe('t', '@x', fake('supergroup', { status: 'member' }) as any)
  assert.ok(gr.ok && gr.can === true)
})

test('telegram-send: only own channel, active account, png only, 45 s gap + daily limit', async () => {
  const env = { url: 'https://x.supabase.co', serviceKey: 'svc', fallbackApiKey: 'pub', botToken: 'tok' }
  const png = new Uint8Array(40); png.set([0x89, 0x50, 0x4e, 0x47])
  const now = Date.parse('2026-12-11T10:00:00Z')
  const calls: string[] = []
  const mk = (o: { profile?: any; sends?: any[]; tgOk?: boolean }) => async (u: string, init?: any) => {
    calls.push((init?.method ?? 'GET') + ' ' + u)
    const json = u.endsWith('/auth/v1/user') ? { id: '11111111-1111-4111-8111-111111111111' }
      : u.includes('/profiles?id=eq.') && !init?.method ? [o.profile]
      : u.includes('/tg_sends?') ? o.sends ?? []
      : u.includes('/sendPhoto') ? (o.tgOk === false ? { ok: false, description: 'Forbidden: bot is not a member of the channel chat' } : { ok: true })
      : null
    return { ok: true, status: 200, json: async () => json }
  }
  const form = (chat: string) => ({ chat })
  const input = { method: 'POST', authorization: 'Bearer t', apikey: 'pub', photo: png, caption: 'hi' }
  const active = { status: 'active', expires_at: null, tg_chat: '-1001', tg_ok: true }
  assert.equal((await tgSend(input, env, mk({ profile: active }) as any, form, () => now)).status, 200)
  assert.ok(calls.some((c) => c.includes('/sendPhoto')))
  assert.equal((await tgSend(input, env, mk({ profile: { ...active, tg_chat: null } }) as any, form, () => now)).body.error, 'no_channel')
  assert.equal((await tgSend(input, env, mk({ profile: { ...active, status: 'suspended' } }) as any, form, () => now)).body.error, 'not_active')
  assert.equal((await tgSend({ ...input, photo: new Uint8Array(40) }, env, mk({ profile: active }) as any, form, () => now)).body.error, 'bad_picture')
  assert.equal((await tgSend(input, env, mk({ profile: active, sends: [{ sent_at: new Date(now - 10_000).toISOString() }] }) as any, form, () => now)).body.error, 'too_soon')
  assert.equal((await tgSend(input, env, mk({ profile: active, sends: Array(30).fill({ sent_at: new Date(now - 3_600_000).toISOString() }) }) as any, form, () => now)).body.error, 'daily_limit')
  assert.equal((await tgSend(input, env, mk({ profile: active, tgOk: false }) as any, form, () => now)).body.error, 'bot_cannot_post')
  assert.equal((await tgSend(input, { ...env, botToken: '' }, mk({ profile: active }) as any, form, () => now)).body.error, 'bot_not_configured')
  assert.equal((await tgSend({ ...input, authorization: '' }, env, mk({ profile: active }) as any, form, () => now)).status, 401)
  assert.ok(isPng(png))
})

test('telegram-send: PDFs go with sendDocument, PDF only, own limits, nothing else changes', async () => {
  const env = { url: 'https://x.supabase.co', serviceKey: 'svc', fallbackApiKey: 'pub', botToken: 'tok' }
  const pdf = new Uint8Array(200); pdf.set([0x25, 0x50, 0x44, 0x46, 0x2d])
  const now = Date.parse('2026-12-17T10:00:00Z')
  const calls: string[] = []
  const bodies: any[] = []
  const mk = (o: { sends?: any[] }) => async (u: string, init?: any) => {
    calls.push((init?.method ?? 'GET') + ' ' + u)
    if (init?.body && u.includes('/tg_sends')) bodies.push(JSON.parse(init.body))
    const json = u.endsWith('/auth/v1/user') ? { id: '11111111-1111-4111-8111-111111111111' }
      : u.includes('/profiles?id=eq.') && !init?.method ? [{ status: 'active', expires_at: null, tg_chat: '-1001', tg_ok: true }]
      : u.includes('/tg_sends?') ? o.sends ?? []
      : u.includes('/sendDocument') || u.includes('/sendPhoto') ? { ok: true }
      : null
    return { ok: true, status: 200, json: async () => json }
  }
  const forms: any[] = []
  const form = (chat: string, cap: string, _p: Uint8Array, d?: { bytes: Uint8Array; name: string }) => { forms.push({ chat, cap, d }); return {} }
  const input = { method: 'POST', authorization: 'Bearer t', apikey: 'pub', photo: null, caption: '📘 Class Notes', kind: 'doc' as const, doc: pdf, filename: 'Limits/L4?.pdf' }
  const r = await tgSend(input, env, mk({}) as any, form, () => now)
  assert.equal(r.status, 200)
  assert.ok(calls.some((c) => c.includes('/sendDocument')) && !calls.some((c) => c.includes('/sendPhoto')))
  assert.ok(calls.some((c) => c.includes('kind=eq.doc')))
  assert.equal(forms[0].d.name, 'LimitsL4.pdf')
  assert.equal(bodies.at(-1).kind, 'doc')
  assert.equal(bodies.at(-1).bytes, 200)
  assert.equal((await tgSend({ ...input, doc: new Uint8Array(200) }, env, mk({}) as any, form, () => now)).body.error, 'bad_pdf')
  assert.equal((await tgSend(input, env, mk({ sends: Array(80).fill({ sent_at: new Date(now - 3_600_000).toISOString(), bytes: 1 }) }) as any, form, () => now)).body.error, 'doc_daily_limit')
  assert.equal((await tgSend(input, env, mk({ sends: [{ sent_at: new Date(now - 3_600_000).toISOString(), bytes: 800 * 1024 * 1024 }] }) as any, form, () => now)).body.error, 'doc_daily_limit')
  // a card sent right after PDFs is not blocked by them (cards count only cards)
  const png = new Uint8Array(40); png.set([0x89, 0x50, 0x4e, 0x47])
  assert.equal((await tgSend({ method: 'POST', authorization: 'Bearer t', apikey: 'pub', photo: png, caption: '' }, env, mk({}) as any, form, () => now)).status, 200)
  assert.ok(isPdf(pdf) && !isPdf(new Uint8Array(21 * 1024 * 1024)))
  assert.equal(tgCleanName(''), 'notes.pdf')
})

import { boardLive, cityOf } from '../../supabase/functions/admin-users/index.ts'
test('admin boards: list with live/active, city once, logout one or all; owner only', async () => {
  const env = { url: 'https://x.supabase.co', serviceKey: 'svc', fallbackApiKey: 'pub', botToken: '' }
  const t = Date.parse('2026-12-17T12:00:00Z')
  const iso = (ms: number) => new Date(t - ms).toISOString()
  const calls: { u: string; init?: any }[] = []
  const devs = [
    { id: 'd1', name: 'STUDIO4-PC', app_version: '1.24.0', os: 'Windows', ip: '49.37.1.2', city: null, region: null, first_seen: iso(9e8), last_seen: iso(60_000), started_at: iso(3_600_000), minutes: 125, session_id: 's1', logout_sid: null },
    { id: 'd2', name: '', app_version: '1.24.0', os: 'Windows', ip: '49.37.1.2', city: null, region: null, first_seen: iso(2e9), last_seen: iso(10 * 86400_000), started_at: iso(10 * 86400_000), minutes: 30, session_id: 's2', logout_sid: null },
    { id: 'd3', name: 'LAB-PC', app_version: '1.24.0', os: 'Windows', ip: '', city: 'Lucknow', region: 'UP', first_seen: iso(9e8), last_seen: iso(30_000), started_at: iso(60_000), minutes: 5, session_id: 's3', logout_sid: 's3' }
  ]
  let owner = true
  const f = async (u: string, init?: any) => {
    calls.push({ u, init })
    const json = u.endsWith('/rpc/is_owner') ? owner
      : u.endsWith('/auth/v1/user') ? { email: 'boss@pollverse.example' }
      : u.includes('/profiles?username=eq.') ? [{ id: '22222222-2222-4222-8222-222222222222', role: 'teacher' }]
      : u.includes('/app_devices?user_id=eq.') ? devs
      : u.includes('/app_device_events?') ? [{ kind: 'blocked', name: 'STUDIO2-PC', ip: '49.37.1.2', city: null, at: iso(7_200_000) }]
      : u.includes('ipwho.is') ? { success: true, city: 'Bengaluru', region: 'Karnataka' }
      : u.includes('/app_devices?select=') ? devs.map((d) => ({ ...d, user_id: '11111111-1111-4111-8111-111111111111' }))
      : u.includes('/profiles?id=in.') ? [{ id: '11111111-1111-4111-8111-111111111111', username: 'ravi' }]
      : u.includes('/rpc/admin_logout_devices') ? { ok: true, boards: 1, server_revoked: true }
      : null
    return { ok: true, status: 200, json: async () => json }
  }
  const call = (body: any) => adminHandle({ method: 'POST', authorization: 'Bearer tok', apikey: 'pub', body }, env, f as any, () => t)
  const r = await call({ action: 'boards', username: 'ravi' })
  assert.equal(r.status, 200)
  assert.deepEqual([r.body.total, r.body.active, r.body.live], [3, 2, 1]) // d3 was logged out by the admin -> not live
  assert.equal(r.body.boards[0].city, 'Bengaluru'); assert.equal(r.body.boards[1].name, 'Windows PC')
  assert.equal(r.body.boards[0].hours, 2.1)
  assert.equal(r.body.events[0].city, 'Bengaluru')
  assert.equal(calls.filter((c) => c.u.includes('ipwho.is')).length, 1) // the same address asked once
  assert.ok(!JSON.stringify(r.body).includes('49.37.1.2') && !JSON.stringify(r.body).includes('"s1"')) // no IP / session ids to the browser
  const s = await call({ action: 'boards_summary' })
  assert.deepEqual(s.body.by_username.ravi, { total: 3, active: 2, live: true })
  const one = await call({ action: 'boards_logout', username: 'ravi', device_id: '33333333-3333-4333-8333-333333333333' })
  assert.equal(one.body.ok, true)
  assert.equal(JSON.parse(calls.filter((c) => c.u.includes('admin_logout_devices')).at(-1)!.init.body).p_device, '33333333-3333-4333-8333-333333333333')
  await call({ action: 'boards_logout', username: 'ravi', device_id: 'all' })
  assert.equal(JSON.parse(calls.filter((c) => c.u.includes('admin_logout_devices')).at(-1)!.init.body).p_device, null)
  assert.equal((await call({ action: 'boards_logout', username: 'ravi', device_id: 'x' })).body.error, 'bad_device')
  owner = false
  assert.equal((await call({ action: 'boards', username: 'ravi' })).status, 403)
  assert.equal(boardLive({ last_seen: iso(6 * 60_000) }, t), false)
  assert.equal(await cityOf('192.168.1.4', f as any), null) // private addresses never leave
})

test('2nd Try board: changed exactly once, wrong → correct; switchers and late answers left out', () => {
  const e = new PollEngine()
  e.start(0, 'single')
  // in: C → D
  e.ingest(msg('1', 'in1', 'c', 1000)); e.ingest(msg('2', 'in1', 'd', 6000))
  // in (faster 2nd answer): A → D, repeats of the same letter are not a change
  e.ingest(msg('3', 'in2', 'a', 1500)); e.ingest(msg('4', 'in2', 'a', 2000)); e.ingest(msg('5', 'in2', 'd', 4000)); e.ingest(msg('6', 'in2', 'd', 4500))
  // out: right the first time
  e.ingest(msg('7', 'r1', 'd', 900))
  // out: right then wrong
  e.ingest(msg('8', 'rw', 'd', 1000)); e.ingest(msg('9', 'rw', 'a', 2000))
  // out: 3 answers
  e.ingest(msg('10', 's3', 'c', 1000)); e.ingest(msg('11', 's3', 'b', 2000)); e.ingest(msg('12', 's3', 'd', 3000))
  // out: back and forth 4 times
  e.ingest(msg('13', 's4', 'a', 1000)); e.ingest(msg('14', 's4', 'c', 1100)); e.ingest(msg('15', 's4', 'a', 1200)); e.ingest(msg('16', 's4', 'd', 1300))
  // out: wrong twice
  e.ingest(msg('17', 'ww', 'c', 1000)); e.ingest(msg('18', 'ww', 'b', 2000))
  // nothing while the poll is open
  assert.deepEqual(e.secondTry('D'), { count: 0, rows: [] })
  e.stop()
  // out: changed after Time Up (not recorded)
  e.ingest(msg('19', 'late', 'd', 99000))
  const st = e.secondTry('D')
  assert.equal(st.count, 2)
  assert.deepEqual(st.rows.map((r) => [r.rank, r.channelId, r.from, r.to, r.secs]), [[1, 'in2', 'A', 'D', 4], [2, 'in1', 'C', 'D', 6]])
  // scoring is unchanged: main board = first answers only
  assert.deepEqual(e.leaderboard('D').map((r) => r.channelId), ['r1', 'rw'])
  const csv = e.toCsv('D').split('\n')
  assert.ok(csv.some((l) => l.startsWith('Nin1,C,no,1,yes (6s)')))
  assert.ok(csv.some((l) => l.startsWith('Ns3,C,no,1,') && l.endsWith(',')))
  assert.equal(e.secondTry('D', 1).rows.length, 1)
})

test('2nd Try board: True/False and integer use the same rule', () => {
  const t = new PollEngine()
  t.start(0, 'tf')
  t.ingest(msg('1', 'x', 'false', 1000)); t.ingest(msg('2', 'x', 'true', 3000))
  t.stop()
  assert.deepEqual(t.secondTry('TRUE').rows.map((r) => [r.from, r.to]), [['False', 'True']])
  const n = new PollEngine()
  n.start(0, 'int')
  n.ingest(msg('1', 'x', '12', 1000)); n.ingest(msg('2', 'x', '15', 2000))
  n.ingest(msg('3', 'y', '15', 1000))
  n.stop()
  assert.deepEqual(n.secondTry('15').rows.map((r) => r.channelId), ['x'])
})

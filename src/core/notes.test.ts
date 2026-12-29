import test from 'node:test'
import assert from 'node:assert/strict'
import { choose, partFileName, notesCaption, notesFooter, mb, pageScale, looksLikePdf, sizeHint, PART_MAX } from './notesPlan.ts'

const M = 1024 * 1024
test('notes: keeps real text when it is not much bigger, otherwise the compressed images', () => {
  assert.equal(choose({ original: 1 * M, lossless: null, image: 3 * M }), 'original')
  assert.equal(choose({ original: 40 * M, lossless: 6 * M, image: 5.5 * M }), 'lossless')
  assert.equal(choose({ original: 212 * M, lossless: null, image: 18 * M }), 'image')
  assert.equal(choose({ original: 18 * M, lossless: 17 * M, image: 4 * M }), 'image')
  // never a text version that is too big for one Telegram message
  assert.equal(choose({ original: 30 * M, lossless: 25 * M, image: 24 * M }), 'image')
  assert.equal(choose({ original: 30 * M, lossless: null, image: null }), 'original')
  assert.ok(PART_MAX < 50 * M)
})
test('notes: file names and captions', () => {
  assert.equal(partFileName('Limits L4.pdf', 0, 1), 'Limits L4.pdf')
  assert.equal(partFileName('Limits L4.PDF', 1, 3), 'Limits L4 (Part 2 of 3).pdf')
  assert.equal(partFileName('a/b:c?.pdf', 0, 1), 'abc.pdf')
  const c = notesCaption({ tab: 'notes', title: 'Limits Lecture 4', fileName: 'x.pdf', group: 'JEE 2027', date: '17 Dec 2026 · Thu', part: 0, parts: 2 })
  assert.equal(c, '📘 Class Notes · Limits Lecture 4\nJEE 2027 · 17 Dec 2026 · Thu\nPart 1 of 2')
  const g = notesCaption({ tab: 'gift', title: '', fileName: 'Revision Sheet.pdf', group: null, date: '17 Dec 2026', part: 0, parts: 1 })
  assert.equal(g, '🎁 Free Giveaway · Revision Sheet\n17 Dec 2026')
  const foot = notesFooter('abhiytpoll')
  assert.ok(foot.includes('padhleindia.com') && foot.includes('unacademy.com/content/abhinay-sir-maths/'))
  assert.equal(notesFooter('shiviytpoll'), '')
  const long = notesCaption({ tab: 'notes', title: 'x'.repeat(5000), fileName: '', group: null, date: 'd', part: 0, parts: 1, footer: foot })
  assert.ok(long.length <= 1000 && long.endsWith(foot))
})
test('notes: sizes, render scale and PDF check', () => {
  assert.equal(mb(18.4 * M), '18 MB')
  assert.equal(mb(6.2 * M), '6.2 MB')
  assert.equal(mb(300 * 1024), '300 KB')
  assert.equal(Math.round(pageScale(595, 842) * 595), 1240) // A4 at 150 DPI
  assert.ok(Math.max(1920, 1080) * pageScale(1920, 1080) <= 2000 + 0.01) // huge board page capped
  assert.ok(looksLikePdf('a.pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])))
  assert.ok(!looksLikePdf('a.png'))
  assert.ok(!looksLikePdf('a.pdf', new Uint8Array([1, 2, 3, 4, 5])))
})
test('notes: size hint helps choosing what to compress', () => {
  assert.equal(sizeHint(25 * 1024), 'small')
  assert.equal(sizeHint(6 * M), 'medium')
  assert.equal(sizeHint(40 * M), 'must')
})

// ---- one Telegram message
import { onePartSettings, groupParts, PART_MAX as PM, ONE_PART_MIN_DPI } from './notesPlan.ts'
test('a file a little too big is redone a little less sharp', () => {
  const r = onePartSettings(PM * 1.3, 150)!
  assert.ok(r.dpi < 150 && r.dpi >= 100); assert.equal(r.jpeg, 0.74)
})
test('a much bigger file also lowers JPEG quality but never below the minimum sharpness', () => {
  const r = onePartSettings(PM * 3, 150)!
  assert.ok(r.dpi >= ONE_PART_MIN_DPI && r.dpi < 150); assert.equal(r.jpeg, 0.62)
})
test('a file that already fits is left alone', () => assert.equal(onePartSettings(PM * 0.9, 150), null))
test('neighbouring pieces are joined while they fit one message', () => {
  const MB = 1024 * 1024
  assert.deepEqual(groupParts([8 * MB, 7 * MB]), [[0, 1]])
  assert.deepEqual(groupParts([12 * MB, 5 * MB, 9 * MB]), [[0, 1], [2]])
  assert.deepEqual(groupParts([18 * MB, 18 * MB]), [[0], [1]])
})

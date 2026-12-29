import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bottomRight, topRight, fitSize, contentWidth, resizeAtAnchor, clampRect, FIT_WIDTH, COMPACT_WIDTH, MIN_PANEL_WIDTH, type FitView } from './windowGeometry.ts'
const area = {x:0,y:0,width:1920,height:1040}
test('bubble is bottom-right with taskbar clearance',()=>assert.deepEqual(bottomRight(area,{width:96,height:96}),{x:1808,y:928,width:96,height:96}))
test('negative coordinates on secondary display are respected',()=>assert.deepEqual(bottomRight({x:-1600,y:25,width:1600,height:875},{width:96,height:96}),{x:-112,y:788,width:96,height:96}))
test('Hall of Fame empty content uses measured height, not 760',()=>assert.deepEqual(fitSize(area,'hof',420),{width:300,height:420}))
test('automatic large panels capped even on 4K working area',()=>assert.equal(fitSize({x:0,y:0,width:3840,height:2100},'hof',3000).height,660))
test('small monitor height cap preserves working area',()=>assert.equal(fitSize({x:0,y:0,width:1024,height:600},'hof',800).height,468))
test('zoom converted to physical DIP content size',()=>assert.equal(fitSize(area,'home',400,1.25).height,500))
test('shrinking panel keeps top-right anchor',()=>assert.deepEqual(resizeAtAnchor(area,{x:1534,y:364,width:370,height:660},{width:320,height:410}),{x:1584,y:364,width:320,height:410}))
test('growing panel expands downward',()=>assert.deepEqual(resizeAtAnchor(area,{x:1584,y:200,width:320,height:410},{width:320,height:600}),{x:1584,y:200,width:320,height:600}))
test('growing panel near the bottom is pushed up only as much as needed',()=>{const r=resizeAtAnchor(area,{x:1584,y:614,width:320,height:410},{width:320,height:600});assert.equal(r.y+r.height,area.y+area.height);assert.equal(r.height,600)})
test('manual resize cannot extend beyond working area',()=>assert.deepEqual(clampRect(area,{x:1800,y:950,width:400,height:500}),{x:1520,y:540,width:400,height:500}))
test('tiny content uses compact minimum, not giant blank window',()=>assert.equal(fitSize(area,'ready',150).height,200))

test('short panel returns measured height rather than old 330px minimum',()=>assert.equal(fitSize(area,'ready',280).height,280))
test('narrow work area still keeps the panel inside bounds',()=>{const a={x:10,y:20,width:300,height:280};const r=bottomRight(a,fitSize(a,'hof',500));assert.ok(r.x>=a.x&&r.y>=a.y&&r.x+r.width<=a.x+a.width&&r.y+r.height<=a.y+a.height)})

for (const view of Object.keys(FIT_WIDTH) as FitView[]) test(`compact width is identical in ${view}`,()=>assert.equal(fitSize(area,view,400).width,COMPACT_WIDTH))
test('manual 280 DIP width stays narrow in every view',()=>{for(const view of Object.keys(FIT_WIDTH) as FitView[]) assert.equal(fitSize(area,view,400,1,280).width,MIN_PANEL_WIDTH)})
test('explicit wider manual width is preserved on view change',()=>assert.equal(fitSize(area,'hof',400,1,420).width,420))

test('short names keep rankings compact',()=>assert.equal(contentWidth('revealed',240),300))
test('long names allow only necessary bounded expansion',()=>assert.equal(contentWidth('revealed',353),360))
test('extreme names wrap at maximum automatic width',()=>assert.equal(contentWidth('hof',10000),420))
test('returning to live poll drops automatic expanded width',()=>assert.equal(contentWidth('running',410),300))
test('overall ranking width scales for zoom but remains bounded',()=>assert.equal(contentWidth('overall',350,1.25),420))
test('invalid text measurement defaults to compact',()=>assert.equal(contentWidth('revealed',NaN),300))

test('single-answer history can shrink below the regular panel minimum',()=>assert.equal(fitSize(area,'history',178).height,178))
test('long history still respects compact height cap',()=>assert.equal(fitSize(area,'history',2400).height,660))
test('history compact minimum does not change regular poll minimum',()=>{assert.equal(fitSize(area,'history',90).height,150);assert.equal(fitSize(area,'home',90).height,200)})

test('results screens may grow taller (more names visible) but stay on screen',()=>{assert.equal(fitSize({x:0,y:0,width:1920,height:1040},'revealed',3000).height,760);assert.equal(fitSize({x:0,y:0,width:1366,height:728},'overall',3000).height,626)})

test('first open sits top-right with room to grow downward',()=>{const r=topRight(area,{width:264,height:380});assert.equal(r.y,area.y+16);assert.equal(r.x+r.width,area.x+area.width-16)})
test('after a tall screen pushed the panel up, the next small screen sits at the teacher\'s spot again', () => {
  const homeTop = area.y + area.height - 16 - 380, right = area.x + area.width - 16
  const at = (h: number) => resizeAtAnchor(area, { x: right - 264, y: homeTop, width: 264, height: 380 }, { width: 264, height: h })
  const tall = at(600)
  assert.equal(tall.y + tall.height, area.y + area.height) // pushed up only as much as needed
  const small = at(380)
  assert.equal(small.y, homeTop) // back home
})

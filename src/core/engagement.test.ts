import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PollEngine } from './engine.ts'
import { parseChatResponse } from './parse.ts'
const m=(id:string,ch:string,text:string,at=1000,avatar?:string)=>({id,channelId:ch,name:'Student '+ch,text,at,avatar})
test('globe includes only valid unique participants, not answers or IDs; no backlog',()=>{
 const e=new PollEngine();e.start(1000);e.ingest({...m('0','x','A'),backlog:true});e.ingest(m('1','a','hello'));e.ingest(m('2','b','A',2000,'https://yt3.ggpht.com/photo'));e.ingest(m('3','b','B',3000));
 assert.deepEqual(e.participants(),[{id:1,name:'Student b',avatar:'https://yt3.ggpht.com/photo'}]);assert.equal(e.total(),1);assert.equal(e.history('b'),null);assert.equal(e.respondents('',0).rows.length,0);assert.deepEqual(e.participants(0),[])
})
test('first answer scoring preserved while distinct changes are tracked, duplicates ignored',()=>{
 const e=new PollEngine();e.start(1000);for(const [i,a] of ['B','A','A','D','hello','B'].entries())e.ingest(m(String(i),'x',a,2000+i*1000));e.stop();
 assert.deepEqual(e.history('x')?.entries.map(a=>a.answer),['B','A','D','B']);assert.equal(e.history('x')?.changes,3);assert.equal(e.correctCount('B'),1);assert.equal(e.correctCount('D'),0);assert.equal(e.leaderboard('B')[0].secs,1);assert.equal(e.groups('B')[1].rows[0].channelId,'x');e.start();assert.equal(e.total(),0);e.stop();assert.equal(e.history('x'),null)
})
test('bounded live projection and paginated lookup still cover all respondents',()=>{
 const e=new PollEngine();e.start(1000);for(let i=0;i<101;i++)e.ingest(m(String(i),String(i),'C'));assert.equal(e.participants().length,18);assert.equal(e.participants()[17].id,101);e.stop();assert.equal(e.respondents('',0).rows.length,25);assert.equal(e.respondents('',100).rows.length,1);assert.equal(e.respondents('Student 100',0).rows[0].key,'100');assert.equal(e.respondents('',100).more,false)
})
test('history retention cap keeps first, latest, and exact change count',()=>{
 const e=new PollEngine();e.start(1000);for(let i=0;i<80;i++)e.ingest(m(String(i),'x',i%2?'B':'A',i*1000));e.stop();const h=e.history('x')!;assert.equal(h.changes,79);assert.equal(h.entries.length,50);assert.equal(h.omitted,30);assert.equal(h.entries[0].answer,'A');assert.equal(h.entries.at(-1)?.answer,'B')
})
test('profile photo accepted only from known HTTPS CDN hosts',()=>{
 const reply=(url:string)=>({continuationContents:{liveChatContinuation:{actions:[{addChatItemAction:{item:{liveChatTextMessageRenderer:{id:'1',authorPhoto:{thumbnails:[{url}]},message:{runs:[{text:'A'}]}}}}}]}}});assert.equal(parseChatResponse(reply('https://yt3.ggpht.com/abc')).messages[0].avatar,'https://yt3.ggpht.com/abc');assert.equal(parseChatResponse(reply('https://yt3.ggpht.com.evil.test/x')).messages[0].avatar,undefined)
})
test('answer history works for multiple, true false and integer modes',()=>{
 for(const [mode,first,next] of [['multi','AC','BD'],['tf','true','false'],['int','7','-2']] as const){const e=new PollEngine();e.start(1000,mode);e.ingest(m('1','x',first));e.ingest(m('2','x',next));e.stop();assert.equal(e.history('x')?.changes,1);assert.equal(e.total(),1)}
})

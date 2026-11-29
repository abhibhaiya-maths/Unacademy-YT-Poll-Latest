/** Local, aggregate-only analytics. YouTube statistics are manual observations, not scraped. */
export const METRICS = ['watching','likes','peak','views','participants','polls','answers','accuracy','average','duration'] as const
export type Metric = typeof METRICS[number]
export type PublicMetric = 'watching'|'likes'|'views'
export type Sample = { at: number; watching: number|null; likes: number|null; views: number|null }
export type Report = { id:string; group:string; video:string; started:number; ended:number; values:Record<Metric,number|null>; samples:Sample[]; status:'active'|'ended' }
export class AnalyticsTracker {
  private count = 0
  private votes = new Map<number,{keys:string[]; right:number|null}>()
  private samples:Sample[] = []
  readonly id:string; readonly group:string; readonly video:string; readonly started:number
  constructor(id:string,group:string,video:string,started:number) { this.id=id;this.group=group;this.video=video;this.started=started }
  startPoll() { return ++this.count }
  record(n:number, results:{key:string;option:string}[], correct:string|null) {
    if (n<1 || n>this.count) return
    this.votes.set(n,{keys:[...new Set(results.map(r=>r.key))],right:correct===null?null:results.filter(r=>r.option===correct).length})
  }
  sample(input:unknown, at:number) {
    if (!input || typeof input!=='object') return false
    const row=input as Record<string,unknown>
    const s:Sample={at,watching:null,likes:null,views:null}
    for(const k of ['watching','likes','views'] as const) {
      const v=row[k]; if(v===undefined||v===null||v==='') continue
      if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0||v>1e12) return false
      s[k]=v
    }
    if(s.watching===null&&s.likes===null&&s.views===null) return false
    this.samples.push(s); return true
  }
  report(now:number,status:Report['status']='active'):Report {
    const rows=[...this.votes.values()]; const scored=rows.filter(r=>r.right!==null)
    const den=scored.reduce((a,r)=>a+r.keys.length,0)
    const nums=(k:PublicMetric)=>this.samples.flatMap(s=>s[k]===null?[]:[s[k] as number])
    const w=nums('watching');const last=(k:PublicMetric)=>nums(k).at(-1)??null
    return {id:this.id,group:this.group,video:this.video,started:this.started,ended:now,status,samples:this.samples.map(s=>({...s})),values:{watching:last('watching'),likes:last('likes'),views:last('views'),peak:w.length?Math.max(...w):null,average:w.length?Math.round(w.reduce((a,b)=>a+b,0)/w.length):null,participants:new Set(rows.flatMap(r=>r.keys)).size,polls:this.count,answers:rows.reduce((a,r)=>a+r.keys.length,0),accuracy:den?Math.round(1000*scored.reduce((a,r)=>a+(r.right??0),0)/den)/10:null,duration:Math.max(0,Math.floor((now-this.started)/1000))}}
  }
}
/** Unselected numbers never leave the main process for the shared screen. */
export function selectValues(report:Report, keys:unknown) {
  const selected=Array.isArray(keys)?keys.filter((k):k is Metric=>METRICS.includes(k as Metric)):[]
  return Object.fromEntries(METRICS.filter(k=>selected.includes(k)).map(k=>[k,report.values[k]]))
}

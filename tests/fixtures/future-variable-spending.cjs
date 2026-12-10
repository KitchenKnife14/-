'use strict';
// Research only. No database/API. Dates are normalized Moscow calendar days.
// Coverage and historical snapshots must be independently verified upstream.
// Comparable windows have the same number of days as the forecast interval.
// Scenario quantiles are descriptive, not confidence intervals.
const date = x => typeof x==='string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(x) &&
  Number.isFinite(Date.parse(x+'T00:00:00Z')) && new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const day = x => Date.parse(x+'T00:00:00Z')/86400000;
const id = x => typeof x==='string' && x.length>0 && x.length<=128 && x.trim()===x;
const stop=(status,reason)=>({status,reason});
const unavailable=r=>stop('unavailable',r), incomplete=r=>stop('incomplete',r);
function estimateVariableSpending(input){
  if(!input||!id(input.familyId)||!date(input.asOfDate)||!Number.isInteger(input.horizonDays)||
     input.horizonDays<1||input.horizonDays>366) return unavailable('invalid_input');
  if(input.snapshotVerified!==true) return incomplete('unverified_snapshot');
  if(!Array.isArray(input.windows)||input.windows.length>120||!Array.isArray(input.rows)||input.rows.length>20000)
    return unavailable('invalid_inventory');
  const cutoff=day(input.asOfDate);
  const windows=[];
  for(const w of input.windows){
    if(!w||!id(w.id)||!date(w.start)||!date(w.end)||day(w.end)-day(w.start)+1!==input.horizonDays)
      return unavailable('invalid_window');
    if(day(w.end)>=cutoff) return unavailable('lookahead_window');
    if(w.complete!==true||w.comparable!==true) return incomplete('incomplete_or_incomparable_window');
    windows.push({...w,startDay:day(w.start),endDay:day(w.end)});
  }
  windows.sort((a,b)=>a.startDay-b.startDay);
  if(new Set(windows.map(w=>w.id)).size!==windows.length||
     windows.some((w,i)=>i>0&&w.startDay<=windows[i-1].endDay)) return unavailable('overlapping_or_duplicate_windows');
  // Three windows is a prototype minimum, not a validated accuracy threshold.
  if(windows.length<3) return incomplete('insufficient_history');
  const totals=new Map(windows.map(w=>[w.id,0]));
  const seen=new Set();
  for(const r of input.rows){
    if(!r||r.familyId!==input.familyId||!id(r.id)||!date(r.operationDate)||!date(r.knownAtDate)||
       !['income','expense','transfer'].includes(r.type)||typeof r.planned!=='boolean'||
       !Number.isSafeInteger(r.amountKopecks)||r.amountKopecks<=0) return unavailable('invalid_row');
    if(seen.has(r.id)) return unavailable('duplicate_row');
    seen.add(r.id);
    // Reject supplied post-cutoff information rather than quietly leaking it into backtests.
    if(day(r.knownAtDate)>=cutoff||day(r.operationDate)>=cutoff) return unavailable('lookahead_row');
    const w=windows.find(w=>day(r.operationDate)>=w.startDay&&day(r.operationDate)<=w.endDay);
    if(!w||r.planned||r.type!=='expense') continue;
    if(r.spendingClass==='obligation') continue;
    if(r.spendingClass!=='variable') return incomplete('unclassified_expense');
    const sum=totals.get(w.id)+r.amountKopecks;
    if(!Number.isSafeInteger(sum)) return unavailable('arithmetic_overflow');
    totals.set(w.id,sum);
  }
  const values=[...totals.values()].sort((a,b)=>a-b);
  const quantile=p=>values[Math.max(0,Math.ceil(p*values.length)-1)];
  const mid=Math.floor(values.length/2);
  // Round an even-sample median to nearest kopeck, ties upward, without overflow.
  const median=values.length%2?values[mid]:Number((BigInt(values[mid-1])+BigInt(values[mid])+1n)/2n);
  return {status:'estimated',variable:{low:quantile(.25),base:median,high:quantile(.75)},
    sampleSize:values.length,horizonDays:input.horizonDays,method:'historical_quartiles_median',
    windowTotals:windows.map(w=>({id:w.id,amountKopecks:totals.get(w.id)}))};
}
module.exports={estimateVariableSpending};

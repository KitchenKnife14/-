'use strict';
// Research fixture only, no API or model calls. The trusted context must be
// constructed by a real authenticated server; these inputs do not authenticate.
// Only structured period cash-flow metrics. Balance deliberately stays with H-08.
const id=x=>typeof x==='string'&&x.length>0&&x.length<=128&&x.trim()===x;
const date=x=>typeof x==='string'&&/^[1-9]\d{3}-\d{2}-\d{2}$/.test(x)&&
  Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const fail=(status,reason)=>({status,reason});
const unavailable=r=>fail('unavailable',r), clarify=r=>fail('clarification_required',r);
function answerVerifiedMetric(context, request, snapshot){
  if(!context||context.authorized!==true||!id(context.familyId))
    return unavailable('unauthorized_context');
  if(!request||typeof request!=='object'||Array.isArray(request)||
     Object.keys(request).some(k=>!['metric','from','to','categoryId'].includes(k)))
    return clarify('unsupported_request');
  if(!['income','expense','net'].includes(request.metric))return clarify('unsupported_metric');
  if(!date(request.from)||!date(request.to)||request.from>request.to||
     (Date.parse(request.to)-Date.parse(request.from))/86400000>366)
    return clarify('invalid_period');
  if(!snapshot||snapshot.familyId!==context.familyId||snapshot.complete!==true||
     !date(snapshot.asOf)||!date(snapshot.coverageFrom)||!date(snapshot.coverageTo)||
     snapshot.coverageFrom>request.from||snapshot.coverageTo<request.to||
     snapshot.coverageTo>snapshot.asOf||snapshot.asOf<request.to||
     !Array.isArray(snapshot.rows)||snapshot.rows.length>20000||
     !Array.isArray(snapshot.categories)||snapshot.categories.length>2000)
    return unavailable('unverified_or_incomplete_snapshot');
  const categories=new Map();
  for(const c of snapshot.categories){
    if(!c||c.familyId!==context.familyId||!id(c.id)||categories.has(c.id)||
       !['income','expense','transfer'].includes(c.kind))
      return unavailable('invalid_category_inventory');
    categories.set(c.id,c);
  }
  const filter=request.categoryId;
  if(filter!==undefined){
    const c=categories.get(filter);
    if(!id(filter)||!c||request.metric==='net'||c.kind!==request.metric)
      return clarify('invalid_category_filter');
  }
  const seen=new Set();let income=0n,expense=0n;
  for(const r of snapshot.rows){
    if(!r||r.familyId!==context.familyId||!id(r.id)||seen.has(r.id)||
       !date(r.operationDate)||r.operationDate<snapshot.coverageFrom||
       r.operationDate>snapshot.coverageTo||typeof r.planned!=='boolean'||
       !['income','expense','transfer'].includes(r.type)||
       !Number.isSafeInteger(r.amountKopecks)||r.amountKopecks<=0)
      return unavailable('invalid_ledger_row');
    seen.add(r.id);
    if(r.operationDate<request.from||r.operationDate>request.to||r.planned||r.type==='transfer')continue;
    if(filter!==undefined){
      if(r.type!==request.metric)continue;
      if(r.categoryId!==filter)continue;
    }
    if(r.type==='income')income+=BigInt(r.amountKopecks);
    else expense+=BigInt(r.amountKopecks);
  }
  const amount=request.metric==='income'?income:request.metric==='expense'?expense:income-expense;
  const max=BigInt(Number.MAX_SAFE_INTEGER);
  if(income>max||expense>max||amount>max||amount< -max)return unavailable('arithmetic_overflow');
  // No raw descriptions, account IDs, model text, family identifiers or secrets.
  // Caller renders the verified value directly; model cannot replace it.
  return {status:'ok',metric:request.metric,amountKopecks:Number(amount),
    from:request.from,to:request.to,asOf:snapshot.asOf,
    filter:filter===undefined?'all_categories':'exact_category'};
}
module.exports={answerVerifiedMetric};

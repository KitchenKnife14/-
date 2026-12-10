'use strict';

// FUTURE-03 research fixture. No application import, API, database or writes.
// Input is an already authorized, normalized synthetic snapshot in Europe/Moscow.
// balanceKopecks is the actual available balance at the snapshot, NOT monthly net.
// Occurrence IDs must be mapped upstream from recurring/payment/purchase/plan
// sources; do not infer a link from equal amounts or text. All supplied settlements
// must be verified actual operations already reflected in the snapshot.
// Variable estimates are independently supplied residual spending estimates,
// excluding obligations already listed here. No historical estimation in this fixture.
const validId = x => typeof x === 'string' && x.length > 0 && x.length <= 128 && x.trim() === x;
const money = x => Number.isSafeInteger(x);
const positive = x => money(x) && x > 0;
const validDate = x => typeof x === 'string' &&
  /^[1-9]\d{3}-\d{2}-\d{2}$/.test(x) &&
  Number.isFinite(Date.parse(x + 'T00:00:00Z')) &&
  new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
const unavailable = reason => ({status:'unavailable', reason});
const incomplete = reason => ({status:'incomplete', reason});

function forecastFutureBalance(input) {
  if (!input || !validId(input.familyId) || !validDate(input.asOfDate)) return unavailable('invalid_snapshot');
  if (input.balanceVerified !== true || !money(input.balanceKopecks)) return unavailable('unverified_balance');
  if (input.horizonDate == null) return incomplete('unknown_horizon');
  if (!validDate(input.horizonDate) || input.horizonDate < input.asOfDate) return unavailable('invalid_horizon');
  if (input.scheduleComplete !== true) return incomplete('incomplete_schedule');
  if (input.settlementsComplete !== true) return incomplete('incomplete_settlements');
  if (![input.events,input.settlements].every(x=>Array.isArray(x)&&x.length<=5000)) return unavailable('invalid_inventory');
  const v=input.variable;
  if (v == null) return incomplete('unknown_variable_spending');
  if (!['low','base','high'].every(k=>money(v[k])&&v[k]>=0) ||
      v.low>v.base || v.base>v.high) return unavailable('invalid_variable_estimates');
  if (input.variableExcludesObligations !== true) return incomplete('unreconciled_variable_spending');

  const events=new Map();
  for (const e of input.events) {
    if (!e || e.familyId !== input.familyId) return unavailable('invalid_event_scope');
    if (!validId(e.id) || !['income','expense'].includes(e.kind) || !positive(e.amountKopecks)) return unavailable('invalid_event');
    if (e.dueDate == null) return incomplete('unknown_due_date');
    if (!validDate(e.dueDate)) return unavailable('invalid_due_date');
    if (e.confirmed !== true) return incomplete('unconfirmed_schedule');
    const canonical={id:e.id,kind:e.kind,amountKopecks:e.amountKopecks,dueDate:e.dueDate};
    if (events.has(e.id) && JSON.stringify(events.get(e.id))!==JSON.stringify(canonical)) return unavailable('conflicting_occurrence');
    events.set(e.id,canonical);
  }
  const settled=new Set(), actualIds=new Set();
  for (const s of input.settlements) {
    if (!s || s.familyId!==input.familyId) return unavailable('invalid_settlement_scope');
    if (!validId(s.actualId)||!validId(s.eventId)||!validDate(s.date)||s.date>input.asOfDate||
        s.verified!==true||s.planned!==false||!positive(s.amountKopecks)) return unavailable('unverified_settlement');
    const e=events.get(s.eventId);
    if (!e || s.kind!==e.kind || s.amountKopecks!==e.amountKopecks) return incomplete('unreconciled_settlement');
    if (actualIds.has(s.actualId)||settled.has(s.eventId)) return unavailable('duplicate_settlement');
    actualIds.add(s.actualId);settled.add(s.eventId);
  }
  let income=0, obligations=0, overdue=0, pending=0;
  // Horizon is inclusive; asOf is the snapshot date. Pending events due on
  // asOf or earlier remain pending. A past-due income is not guaranteed:
  // do not include it without a newly confirmed date.
  for (const e of events.values()) {
    if (settled.has(e.id)||e.dueDate>input.horizonDate) continue;
    if (e.kind==='income' && e.dueDate<input.asOfDate) return incomplete('overdue_income');
    if (e.kind==='income') income+=e.amountKopecks;
    else obligations+=e.amountKopecks;
    if (!money(income)||!money(obligations)) return unavailable('arithmetic_overflow');
    if (e.dueDate<input.asOfDate) overdue++;
    pending++;
  }
  const available=input.balanceKopecks+income;
  const beforeVariable=available-obligations;
  if (!money(available)||!money(beforeVariable)) return unavailable('arithmetic_overflow');
  const lowSpending=beforeVariable-v.low, base=beforeVariable-v.base, highSpending=beforeVariable-v.high;
  if (![lowSpending,base,highSpending].every(money)) return unavailable('arithmetic_overflow');
  return {
    status:'forecast', asOfDate:input.asOfDate,horizonDate:input.horizonDate,
    balanceKopecks:input.balanceKopecks,expectedIncomeKopecks:income,obligationsKopecks:obligations,
    variableKopecks:{low:v.low,base:v.base,high:v.high},
    scenariosKopecks:{lowSpending,base,highSpending},
    pendingOccurrences:pending,overdueOccurrences:overdue,
    risk:highSpending<0?'negative_possible':'no_negative_end_scenario'
  };
}
module.exports={forecastFutureBalance};

const test = require('node:test')
const assert = require('node:assert/strict')

// H-08 acceptance fixtures only; not an implementation of the Dashboard.
// Use the existing ledger calculation and the active-account policy from AccountsPage.
// The inputs must be the full, authenticated family ledger, not the selected month.
const account = (id, opening, archived = false) => ({
  id, family_id: 'synthetic', starting_balance_kopecks: opening, archived
})
const tx = (id, type, amount, from, date, extra = {}) => ({
  id, family_id: 'synthetic', type, amount_kopecks: amount,
  account_id: from, operation_date: date, planned: false, ...extra
})
async function total(accounts, ledger) {
  const { calculateAccountBalances } = await import('../src/lib/accountBalances.js')
  const balances = calculateAccountBalances(accounts, ledger)
  let sum = 0
  for (const a of accounts.filter(a => !a.archived)) {
    if (balances.invalidAccountIds.has(a.id) || !balances.has(a.id)) return null
    const next = sum + balances.get(a.id)
    if (!Number.isSafeInteger(next)) return null
    sum = next
  }
  return sum
}
const novIncome = tx('nov','income',3000000,'cash','2026-11-30')
const decExpense = tx('dec','expense',854000,'cash','2026-12-01')
test('H-08: December negative flow does not erase November cash', async () => {
  const accounts = [account('cash',0)]
  const ledger = [novIncome,decExpense]
  assert.equal(await total(accounts,[novIncome]),3000000)
  assert.equal(await total(accounts,ledger),2146000)
  // The monthly-only ledger would give the wrong current account total.
  assert.equal(await total(accounts,ledger.filter(t=>t.operation_date.startsWith('2026-12'))),-854000)
})
test('H-08: opening balance survives a month with no transactions', async () => {
  assert.equal(await total([account('cash',123456)],[]),123456)
})
test('H-08: January carries forward December without a synthetic carry-over row', async () => {
  const accounts=[account('cash',10000)]
  const ledger=[tx('d','income',50000,'cash','2026-12-31'),tx('j','expense',10001,'cash','2027-01-01')]
  assert.equal(await total(accounts,ledger),49999)
})
test('H-08: active-to-active transfer does not change aggregate', async () => {
  const accounts=[account('cash',10000),account('bank',20000)]
  const ledger=[tx('t','transfer',5555,'cash','2026-12-01',{to_account_id:'bank'})]
  assert.equal(await total(accounts,ledger),30000)
})
test('H-08: archived accounts excluded after full-ledger transfer calculation', async () => {
  const accounts=[account('cash',10000),account('archive',5000,true)]
  assert.equal(await total(accounts,[tx('t','transfer',2000,'cash','2026-12-01',{to_account_id:'archive'})]),8000)
  assert.equal(await total(accounts,[tx('t','transfer',2000,'archive','2026-12-01',{to_account_id:'cash'})]),12000)
})
test('H-08: planned income, expense and transfer do not affect cash', async () => {
  const accounts=[account('cash',10000),account('bank',20000)]
  const ledger=['income','expense','transfer'].map((type,i)=>tx('p'+i,type,9000,'cash','2026-12-02',{planned:true,to_account_id:'bank'}))
  assert.equal(await total(accounts,ledger),30000)
})
test('H-08: unassigned expense does not debit an arbitrary account', async () => {
  assert.equal(await total([account('cash',10000)],[tx('u','expense',9000,null,'2026-12-02')]),10000)
})
test('H-08: edit and delete recalculate all-time cash from ledger', async () => {
  const accounts=[account('cash',0)]
  assert.equal(await total(accounts,[novIncome,{...decExpense,amount_kopecks:100000}]),2900000)
  assert.equal(await total(accounts,[novIncome]),3000000)
})
test('H-08: true negative account balances and exact kopecks remain visible', async () => {
  assert.equal(await total([account('cash',100),account('bank',-101)],[]),-1)
})
test('H-08: malformed active account or transaction yields unavailable, not zero', async () => {
  assert.equal(await total([account('cash','100')],[]),null)
  assert.equal(await total([account('cash',100)],[tx('bad','expense',1.5,'cash','2026-12-01')]),null)
})
test('H-08: invalid transfer to an unknown account yields unavailable', async () => {
  assert.equal(await total([account('cash',100)],[tx('bad','transfer',1,'cash','2026-12-01',{to_account_id:'missing'})]),null)
})
test('H-08: total exceeding safe integer is unavailable', async () => {
  assert.equal(await total([account('cash',Number.MAX_SAFE_INTEGER),account('bank',1)],[]),null)
})
test('H-08: no active accounts is a legitimate zero with a complete ledger', async () => {
  assert.equal(await total([],[]),0)
  assert.equal(await total([account('archive',100,true)],[]),0)
})

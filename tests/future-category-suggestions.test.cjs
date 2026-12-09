'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { suggestFutureCategory: suggest } = require('./fixtures/future-category-suggestions.cjs');

const category = (id, name, extra = {}) => ({
  id, name, family_id: 'synthetic-a', kind: 'expense', archived: false, parent_id: null, ...extra
});
const categories = [
  category('food', 'Продукты и питание'),
  category('energy', 'Энергетики', { parent_id: 'food' }),
  category('snack', 'Кофе и перекусы на работе', { parent_id: 'food' }),
  category('taxi', 'Такси'),
  category('income', 'Подработки', { kind: 'income' }),
  category('fallback', 'Неопределённая категория'),
  category('foreign-energy', 'Энергетики', { family_id: 'synthetic-b' })
];
const rule = (category_id, phrases, extra = {}) => ({
  family_id: 'synthetic-a', kind: 'expense', category_id, phrases, ...extra
});
const rules = [
  rule('energy', ['энергетик', 'энергетики', 'энергетика', 'энергетиков', 'энергетиком']),
  rule('snack', ['перекус на работе', 'перекус']),
  rule('taxi', ['такси']),
  rule('income', ['подработка'], {kind:'income'}),
  rule('foreign-energy', ['энергетик'], {family_id:'synthetic-b'})
];
const historyRow = (description, category_id, extra = {}) => ({
  family_id:'synthetic-a', kind:'expense', description, category_id, confirmed:true, ...extra
});
const run = (description, extra = {}) => suggest({
  familyId:'synthetic-a', kind:'expense', description, categories, rules, history:[], ...extra
});
const expected = (r, id, origins=['family_rule']) => {
  assert.equal(r.status, 'suggested');
  assert.equal(r.reason, 'confirmation_required');
  assert.deepEqual(r.candidates,[{categoryId:id,origins}]);
};
const abstains = (r, reason, status='needs_selection') => {
  assert.equal(r.status,status);
  assert.equal(r.reason,reason);
  assert.deepEqual(r.candidates,[]);
};
test('energy drink selects only existing scoped synthetic subcategory', () => expected(run('энергетик'), 'energy'));
test('Russian case, punctuation, and explicit inflections', () => {
  for (const text of ['ЭНЕРГЕТИК!', 'банка энергетика', 'Энергетики', 'с энергетиком']) expected(run(text),'energy');
});
test('snack at work selects existing work-snack category', () => expected(run('Перекус на работе'), 'snack'));
test('whole token matching avoids unrelated word prefixes', () => {
  abstains(run('энергетический'), 'no_match'); abstains(run('таксист'), 'no_match');
});
test('unknown descriptions never use undefined fallback', () => abstains(run('какая-то покупка'), 'no_match'));
test('no custom energy category means manual choice, not creation', () => {
  abstains(run('энергетик',{categories:categories.filter(x=>x.id!=='energy')}),'matched_category_unavailable');
});
test('archived category or archived parent cannot be suggested', () => {
  for (const id of ['food','energy']) abstains(run('энергетик',{categories:categories.map(x=>x.id===id?{...x,archived:true}:x)}),'matched_category_unavailable');
});
test('missing parent, foreign parent, and ancestor cycle are rejected', () => {
  for (const parent_id of ['missing','foreign-energy','energy']) {
    abstains(run('энергетик',{categories:categories.map(x=>x.id==='energy'?{...x,parent_id}:x)}),'matched_category_unavailable');
  }
});
test('foreign family rule and history cannot influence current family', () => {
  abstains(run('чужое слово',{rules:[rule('foreign-energy',['чужое слово'],{family_id:'synthetic-b'})],history:[historyRow('чужое слово','foreign-energy',{family_id:'synthetic-b'})]}),'no_match');
});
test('scoped rule targeting foreign ID cannot nominate it', () => abstains(run('чужое слово',{rules:[rule('foreign-energy',['чужое слово'])]}),'matched_category_unavailable'));
test('income/expense kinds isolated and wrong-kind target rejected', () => {
  expected(run('подработка',{kind:'income'}),'income');
  abstains(run('подработка'),'no_match');
  abstains(run('подработка',{rules:[rule('income',['подработка'])]}),'matched_category_unavailable');
});
test('two matching categories require choice; ordering deterministic', () => {
  const r=run('такси и энергетик');
  assert.equal(r.status,'needs_selection');assert.equal(r.reason,'conflicting_matches');
  assert.deepEqual(r.candidates.map(x=>x.categoryId),['energy','taxi']);
  assert.deepEqual(run('такси и энергетик',{rules:[...rules].reverse()}),r);
});
test('confirmed history can suggest exact description only', () => {
  const history=[historyRow('  Напиток! ','energy')];
  expected(run('напиток',{history}),'energy',['confirmed_history']);
  abstains(run('другой напиток',{history}),'no_match');
});
test('unconfirmed and other-kind history ignored', () => {
  abstains(run('напиток',{history:[historyRow('напиток','energy',{confirmed:false}),historyRow('напиток','income',{kind:'income'})]}),'no_match');
});
test('history and rule agreement deduplicated; conflict requires choice', () => {
  expected(run('энергетик',{history:[historyRow('энергетик','energy')]}),'energy',['confirmed_history','family_rule']);
  const r=run('энергетик',{history:[historyRow('энергетик','snack')]});
  assert.equal(r.status,'needs_selection'); assert.equal(r.reason,'conflicting_matches');
  assert.deepEqual(r.candidates.map(x=>x.categoryId),['energy','snack']);
});
test('conflicting confirmed history never silently chooses latest', () => {
  const r=run('напиток',{history:[historyRow('напиток','energy'),historyRow('напиток','snack')]});
  assert.equal(r.status,'needs_selection'); assert.equal(r.reason,'conflicting_matches');
  assert.deepEqual(r.candidates.map(x=>x.categoryId),['energy','snack']);
});
test('invalid duplicate IDs and malformed rules fail closed', () => {
  abstains(run('энергетик',{categories:[...categories,categories[1]]}),'invalid_category_inventory','blocked');
  abstains(run('энергетик',{rules:[rule('energy',['!'])]}),'invalid_family_rule','blocked');
  abstains(run('энергетик',{history:[historyRow('', 'energy')]}),'invalid_confirmed_history','blocked');
});
test('explicit undefined-category rule cannot bypass manual choice', () => abstains(run('прочее',{rules:[rule('fallback',['прочее'])]}),'matched_category_unavailable'));
test('negation and contrast lead to abstention', () => {
  for(const text of ['не энергетик','перекус без кофе','такси вместо энергетика']) abstains(run(text),'ambiguous_description');
});
test('blank, overlong, and transfer inputs are not treated as expenses', () => {
  abstains(run('  ... '),'empty_description');
  abstains(run('a'.repeat(501)),'invalid_input','blocked');
  abstains(run('перевод',{kind:'transfer'}),'use_existing_transfer_flow','not_supported');
});
test('fixture does not mutate input and never returns financial write fields', () => {
  const input={familyId:'synthetic-a',kind:'expense',description:'энергетик 200 ₽',categories,rules,history:[]};
  const before=JSON.stringify(input);const r=suggest(input);expected(r,'energy');
  assert.equal(JSON.stringify(input),before);
  assert.deepEqual(Object.keys(r).sort(),['candidates','reason','status']);
  assert.deepEqual(Object.keys(r.candidates[0]).sort(),['categoryId','origins']);
});

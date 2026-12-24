import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestStoreReceiptLoad, suggestTripLoad } from '../src/domain/purchaseByWeight.mjs';

const units = [
  {id:'25', name:'25 KG Bag', kgPerUnit:'25', active:true, unit_kind:'BAG'},
  {id:'50', name:'50 KG Bag', kgPerUnit:'50', active:true, unit_kind:'BAG'},
  {id:'kg', name:'KG', kgPerUnit:'1', active:true, unit_kind:'KG'},
];
const bags = (qty='10', unit='25 KG Bag', kgPerUnit='25') => ({ entryUnit:unit, kgPerUnit, entryQty:qty, inputWeightKg:null });
const weight = (kg='250', unit='25 KG Bag', kgPerUnit='25') => ({ entryUnit:unit, kgPerUnit, inputWeightKg:kg });

test('bags mode: 10 × 25 KG -> Step 03 10 × 25 KG Bag; no change to purchase', () => {
  assert.deepEqual(suggestStoreReceiptLoad([bags()], units), {unitId:'25',quantity:'10',weightKg:'250'});
});
test('weight mode: 250 KG in 25 KG bags -> Step 03 10 bags', () => {
  assert.deepEqual(suggestStoreReceiptLoad([weight()], units), {unitId:'25',quantity:'10',weightKg:'250'});
});
test('same-unit bag and weight lines combine accurately', () => {
  assert.deepEqual(suggestStoreReceiptLoad([bags('10'),weight('250')], units), {unitId:'25',quantity:'20',weightKg:'500'});
});
test('mixed unit lines fall back to summed KG', () => {
  assert.deepEqual(suggestStoreReceiptLoad([bags('10'),bags('3','50 KG Bag','50')], units), {unitId:'kg',quantity:'400',weightKg:'400'});
});
test('fractional units preserve six decimal places on registered load', () => {
  assert.deepEqual(suggestStoreReceiptLoad([weight('250')], [{id:'70', name:'70 KG Bag',kgPerUnit:'70',active:true}]), null);
  assert.deepEqual(suggestStoreReceiptLoad([weight('250','70 KG Bag','70')], [{id:'70',name:'70 KG Bag',kgPerUnit:'70',active:true}]), {unitId:'70',quantity:'3.571429',weightKg:'250'});
});
test('incomplete, stale, missing mixed fallback, duplicate master, and overflow block auto receipt', () => {
  assert.equal(suggestStoreReceiptLoad([bags('')], units), null);
  assert.equal(suggestStoreReceiptLoad([bags('10','25 KG Bag','26')], units), null);
  assert.equal(suggestStoreReceiptLoad([bags('10')], units.filter(u => u.id !== '25')), null);
  assert.equal(suggestStoreReceiptLoad([bags('10'), bags('1','50 KG Bag','50')], units.filter(u => u.id !== 'kg')), null);
  assert.equal(suggestStoreReceiptLoad([bags('10')], [...units,{...units[0],id:'25-duplicate'}]), null);
  assert.equal(suggestStoreReceiptLoad([bags('999999999999','25 KG Bag','25')],units), null);
});
test('old Direct Dispatch suggester stays unchanged', () => {
  assert.equal(suggestTripLoad([bags()],units), null);
  assert.deepEqual(suggestTripLoad([weight()],units),{unitId:'25',quantity:'10'});
});

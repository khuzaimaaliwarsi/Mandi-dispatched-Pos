import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveWeightPreview,hasWeightInput} from '../src/domain/purchaseByWeight.mjs';
import {resolveTripPurchaseInput} from '../../backend/src/services/tripPurchaseInput.mjs';
import {buildTripCreatePayload} from '../src/services/api/tripCreatePayload.js';
const line = (w='12000',f='70',r='100',b='2')=>({inputWeightKg:w,kgPerUnit:f,entryRate:r,brokerageRatePerKg:b,entryUnit:'Jali',commodity:'Potato',supplierId:'supplier',paidAmount:'0',brokerPaidAmount:'0'});
for(const [w,f,r,expected] of [['12000','60','1000','200000.00'],['12000','70','100','17142.86'],['12000','1','20','240000.00'],['1','3','100000','33333.33'],['1','8','0.04','0.01'],['1','60','0','0.00']]) {
  test(`${w} KG / ${f} × ${r} matches backend`,()=>{
    const g=line(w,f,r);const result=resolveWeightPreview(g);
    assert.equal(result.purchaseAmount,expected);
    assert.equal(result.purchaseAmount,resolveTripPurchaseInput({inputWeightKg:w,entryRate:r},f).expectedAmount);
  });
}
test('brokerage uses actual KG',()=>assert.equal(resolveWeightPreview(line()).brokerageAmount,'24000.00'));
test('invalid drafts cannot be submitted',()=>{for(const w of ['', '0','-1','1e3','0.0000001']) assert.throws(()=>resolveWeightPreview(line(w)),RangeError);assert.throws(()=>resolveWeightPreview(line('12000','70','')),RangeError);});
const draft = g=>({position:'At Store',goods:[g],expenses:[],bardanaItems:[],loadUnitId:'load',loadQuantity:'50'});
const units=[{id:'unit',name:'Jali',kgPerUnit:'70'}];
test('weight payload excludes entryQty and keeps operational load separate',()=>{const p=buildTripCreatePayload(draft({...line(),entryQty:'171.428571'}),units,[],'key');assert.equal(p.goods[0].inputWeightKg,'12000');assert.equal('entryQty' in p.goods[0],false);assert.deepEqual(p.tripLoad,{unitId:'load',quantity:'50'});});
test('legacy payload unchanged',()=>{const g={...line(),inputWeightKg:null,entryQty:'200'};assert.equal(hasWeightInput(g),false);const p=buildTripCreatePayload(draft(g),units,[],'key');assert.equal(p.goods[0].entryQty,'200');assert.equal('inputWeightKg' in p.goods[0],false);});

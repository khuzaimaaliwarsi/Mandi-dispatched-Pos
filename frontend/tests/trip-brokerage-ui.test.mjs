import test from 'node:test';
import assert from 'node:assert/strict';
import { brokerageModePatch, brokeragePayloadFields, isManualBrokerage, previewBrokerageAmount, resolveBrokeragePreview } from '../src/domain/tripBrokerage.mjs';
import { buildTripCreatePayload } from '../src/services/api/tripCreatePayload.js';
import { resolveTripBrokerageInput } from '../../backend/src/services/tripBrokerageInput.mjs';
const manual = { ...brokerageModePatch('MANUAL'), brokerageManualAmount: '3500', brokerId: 'broker-1' };
const perKg = { brokerageRatePerKg: '2', brokerId: 'broker-1' };
const draft = (brokerage, paid = '0.00') => ({position:'At Store', goods:[{ commodity:'Potato', entryUnit:'60 KG Bag', inputWeightKg:'12000', entryRate:'1000', paidAmount:'0.00', ...brokerage, brokerPaidAmount:paid, brokerPaymentAccount:'Cash' }], expenses:[], bardanaItems:[]});
const units = [{id:'unit-1',name:'60 KG Bag',kgPerUnit:'60'}];
const accounts = [{id:'cash-1',label:'Cash'}];
const payload = (b, paid) => buildTripCreatePayload(draft(b, paid), units, accounts, 'test-key').goods[0];

test('manual amount is independent of weight', () => {
  for (const weight of ['12000','10000','12500']) assert.equal(resolveBrokeragePreview(manual, weight),'3500.00');
});
test('existing per KG and no brokerage unchanged', () => {
  assert.equal(resolveBrokeragePreview(perKg,'12000'),'24000.00');
  assert.equal(resolveBrokeragePreview({},'12000'),'0.00');
});
test('manual currency exact and minimum supported', () => {
  for (const [input, output] of [['416.67','416.67'],['.01','0.01'],['00003500.5','3500.50']]) assert.equal(resolveBrokeragePreview({...manual,brokerageManualAmount:input},'1'),output);
});
test('manual invalid drafts stay renderable but validation rejects', () => {
  for (const amount of ['','0','-1','1.001','1e3','10000000000000000']) {
    const line={...manual,brokerageManualAmount:amount};
    assert.throws(()=>resolveBrokeragePreview(line,'12000'),RangeError);
    assert.equal(previewBrokerageAmount(line,'12000'),'0.00');
  }
});
test('conflicting inputs and rounded zero positive rates rejected', () => {
  assert.throws(()=>resolveBrokeragePreview({...manual,brokerageRatePerKg:'2'},'12000'),RangeError);
  assert.throws(()=>resolveBrokeragePreview({brokerageRatePerKg:'0.000001'},'1'),RangeError);
});
test('switching method clears inactive value', () => {
  const next={...manual,...brokerageModePatch('PER_KG')};
  assert.equal(isManualBrokerage(next),false);
  assert.deepEqual(brokeragePayloadFields(next),{brokerageRatePerKg:'0',brokerageManualAmount:null});
  const switched={...perKg,...brokerageModePatch('MANUAL')};
  assert.equal(switched.brokerageRatePerKg,'0');
  assert.equal(isManualBrokerage(switched),true);
  assert.throws(()=>brokeragePayloadFields(switched),RangeError);
});
test('posted manual snapshot selects correct display mode', () => {
  assert.equal(isManualBrokerage({brokerageManualAmount:'3500.00',brokerageRatePerKg:'0.000000'}),true);
  assert.equal(isManualBrokerage({brokerageManualAmount:null,brokerageMethod:'PER_KG'}),false);
});
test('manual payload keeps commission exact and purchase weight unchanged', () => {
  const g=payload(manual);
  assert.equal(g.brokerageManualAmount,'3500.00');
  assert.equal(g.brokerageRatePerKg,'0');
  assert.equal(g.inputWeightKg,'12000');
  assert.equal(g.entryRate,'1000');
  assert.equal(g.brokerCashBankAccountId,null);
});
test('partial and full broker payment account mapping preserved', () => {
  for (const paid of ['1000.00','3500.00']) {
    const g=payload(manual,paid);
    assert.equal(g.brokerPaidAmount,paid);
    assert.equal(g.brokerCashBankAccountId,'cash-1');
  }
});
test('legacy API payload still sends per KG rate', () => {
  const g=payload(perKg);
  assert.equal(g.brokerageManualAmount,null);
  assert.equal(g.brokerageRatePerKg,'2');
});
test('payload rejects missing broker and invalid manual amount', () => {
  assert.throws(()=>payload({...manual,brokerId:''}),/Select a broker/);
  assert.throws(()=>payload({...manual,brokerageManualAmount:'1.001'}),RangeError);
});
test('frontend preview and backend resolver parity', () => {
  for (const [g,weight] of [[manual,'12000'],[manual,'10000'],[{...manual,brokerageManualAmount:'416.67'},'12500'],[perKg,'12000'],[{...perKg,brokerageRatePerKg:'0.005'},'10'],[{},'100']]) {
    assert.equal(resolveBrokeragePreview(g,weight),resolveTripBrokerageInput(g,weight)?.expectedAmount ?? '0.00');
  }
});

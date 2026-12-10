import test from 'node:test';
import assert from 'node:assert/strict';
import { planIssuePortion, inspectIssueHistory } from '../src/services/tripReturnLots.js';
const lot=(id,quantity,cost,unit='100.000000',expiry=null)=>({id,lot_id:`lot-${id}`,quantity,allocated_cost:cost,unit_cost_snapshot:unit,expiry});
test('80 issued, 20 consumed, 15 returned, then 15 consumed and 30 returned',()=>{
    const lots=[lot('a',80,'8000.00')];
    assert.equal(planIssuePortion(lots,0,20).cost,'2000.00');
    assert.deepEqual(planIssuePortion(lots,20,15).parts,[{lotId:'lot-a',originId:'a',quantity:15,unitCost:'100.000000',allocatedCost:'1500.00'}]);
    assert.equal(planIssuePortion(lots,35,15).cost,'1500.00');
    assert.equal(planIssuePortion(lots,50,30).cost,'3000.00');
    assert.throws(()=>planIssuePortion(lots,80,1),/exceeds/);
});
test('mixed lots retain actual source rate and rounding remainder',()=>{
    const lots=[lot('a',3,'1.00','0.333333'),lot('b',2,'4.00','2.000000')];
    assert.equal(planIssuePortion(lots,0,1).cost,'0.33');
    assert.equal(planIssuePortion(lots,1,1).cost,'0.34');
    assert.equal(planIssuePortion(lots,2,3).cost,'4.33');
});
test('missing historical return is detected and already linked return is not duplicated',async()=>{
    const lots=[lot('a',80,'8000.00')];
    const r={document_id:'r1',used_qty:20,returned_qty:15,used_cost:'2000.00',returned_cost:'1500.00',return_movement_id:'m1'};
    let links=[];
    const client={query:async sql=>({rows:sql.includes('trip_stock_reconciliations')?[r]:links})};
    const issue={document_id:'i1'};
    assert.equal((await inspectIssueHistory(client,issue,lots)).missing.length,1);
    links=[{lot_id:'lot-a',originating_allocation_id:'a',quantity:15,allocated_cost:'1500.00'}];
    assert.equal((await inspectIssueHistory(client,issue,lots)).missing.length,0);
    links=[];
    await assert.rejects(()=>inspectIssueHistory(client,issue,[lot('a',40,'4000.00','100.000000','2027-01-01'),lot('b',40,'4000.00','100.000000','2027-02-01')]),/ambiguous/);
});

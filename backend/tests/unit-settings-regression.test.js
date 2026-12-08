import test from 'node:test';
import assert from 'node:assert/strict';
import { createUnit, updateUnit } from '../src/services/settingsService.js';
const ctx = {actorUserId: 'actor', requestId: 'request'};
function fake({error, system=false}={}) {
    const calls=[];
    return {calls, async query(sql,params) {
        calls.push({sql,params});
        if (sql.includes('FOR UPDATE')) return {rows:[{id:'existing',system}]};
        if (/INSERT INTO public.units|UPDATE public.units/.test(sql)) {
            if (error) throw error;
            return {rows:[{id:'new-id',code:params[0],name:params[1]}]};
        }
        return {rows:[]};
    }};
}
test('new 25 kg unit does not reuse legacy inactive code; same weight gets independent codes', async()=>{
    const a=fake(),b=fake();
    await createUnit(a,{...ctx,name:'25 KG Bag',kgPerUnit:25});
    await createUnit(b,{...ctx,name:'25 KG Other Bag',kgPerUnit:25});
    const code=a.calls[0].params[0];
    assert.match(code,/^UNIT-BAG-[0-9a-f-]{36}$/);
    assert.notEqual(code,'UNIT-BAG-25');
    assert.notEqual(code,b.calls[0].params[0]);
    assert.equal(a.calls[0].params[2],25);
    assert.match(a.calls[1].sql,/audit_events/);
});
test('decimal weights no longer collide through digit stripping',async()=>{
    const a=fake(),b=fake();
    await createUnit(a,{...ctx,name:'2.5 KG',kgPerUnit:2.5});
    await createUnit(b,{...ctx,name:'25 KG',kgPerUnit:25});
    assert.notEqual(a.calls[0].params[0],b.calls[0].params[0]);
});
test('duplicate name on create returns 409 and does not audit success',async()=>{
    const c=fake({error:{code:'23505',constraint:'units_name_unique'}});
    await assert.rejects(()=>createUnit(c,{...ctx,name:'Existing',kgPerUnit:25}),{statusCode:409,code:'DUPLICATE_UNIT_NAME'});
    assert.equal(c.calls.length,1);
});
test('duplicate name on update returns 409',async()=>{
    const c=fake({error:{code:'23505',constraint:'units_name_unique'}});
    await assert.rejects(()=>updateUnit(c,{...ctx,id:'existing',name:'Existing'}),{statusCode:409,code:'DUPLICATE_UNIT_NAME'});
    assert.equal(c.calls.length,2);
});
test('other uniqueness conflict returns 409; non-unique errors propagate',async()=>{
    const c=fake({error:{code:'23505',constraint:'units_code_key'}});
    await assert.rejects(()=>createUnit(c,{...ctx,name:'New',kgPerUnit:25}),{statusCode:409,code:'DUPLICATE_UNIT'});
    const error=new Error('connection error');
    await assert.rejects(()=>createUnit(fake({error}),{...ctx,name:'New',kgPerUnit:25}),e=>e===error);
});
test('system unit protections and immutable existing codes retained',async()=>{
    const c=fake({system:true});
    await assert.rejects(()=>updateUnit(c,{...ctx,id:'existing',active:false}),{statusCode:400});
    assert.equal(c.calls.length,1);
    const d=fake();
    await updateUnit(d,{...ctx,id:'existing',kgPerUnit:30});
    assert.doesNotMatch(d.calls[1].sql,/SET\s+code|,\s*code\s*=/i);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { getWorkspaceStatus } from '../src/services/workspaceStatus.js';
const sample = { trips:2, parties:7, items:3, docs:19, businessExpenses:1, bankAccounts:2 };
test('returns real persisted counts and no destructive browser capabilities', async () => {
    let calls=0;
    const status=await getWorkspaceStatus({query: async sql=>{calls++; assert.match(sql,/^SELECT/); assert.match(sql,/public\.business_documents/);return {rows:[sample]};}});
    assert.equal(calls,1); assert.deepEqual(status.counts,sample); assert.equal(status.isEmpty,false);
    assert.deepEqual(status.capabilities,{browserBackup:false,browserRestore:false,browserReset:false});
});
test('empty database counts are explicitly zero',async()=>{
    const counts=Object.fromEntries(Object.keys(sample).map(k=>[k,0]));
    assert.equal((await getWorkspaceStatus({query:async()=>({rows:[counts]})})).isEmpty,true);
});
test('missing counts fail instead of displaying misleading zero',async()=>{
    await assert.rejects(getWorkspaceStatus({query:async()=>({rows:[{}]})}),/Invalid workspace counts/);
});
test('database failures propagate',async()=>{
    await assert.rejects(getWorkspaceStatus({query:async()=>{throw Error('offline');}}),/offline/);
});

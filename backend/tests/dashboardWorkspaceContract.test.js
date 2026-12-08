import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL(p,import.meta.url),'utf8');
test('Dashboard shows display reference while retaining UUID navigation',()=>{
 const s=read('../../frontend/src/features/dashboard/DashboardPage.jsx');
 assert.match(s,/row\.original\.displayRef/); assert.match(s,/navigate\(`\/trips\/\$\{row\.original\.id\}`\)/);
});
test('Dashboard chart cutoff is carried from server, recognized chart SQL retains date cutoff',()=>{
 const s=read('../src/services/readModels.js'); assert.match(s,/metrics:\{asOfDate:asOf,kpis:/);assert.match(s,/e\.effective_date<=\$1::date AND e\.effective_date>=date_trunc/);
 const f=read('../../frontend/src/features/dashboard/DashboardPage.jsx');assert.match(f,/metrics\.asOfDate/);assert.match(f,/trend6Months\.at\(-1\)\.income/);
});
test('Settings status uses server endpoint and does not present destructive browser actions',()=>{
 const s=read('../../frontend/src/features/settings/SettingsPage.jsx');assert.doesNotMatch(s,/resetMutation|restoreMutation|handleDownloadBackup/);assert.match(s,/Database status unavailable/);
 assert.match(read('../../frontend/src/services/api/erpApi.js'),/settings\/workspace-status/);
});

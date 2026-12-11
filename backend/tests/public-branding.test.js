import test from 'node:test';
import assert from 'node:assert/strict';
import { getPublicBranding } from '../src/services/settingsService.js';

test('public branding exposes only the current logo and not the company name or private settings', async () => {
    const profile = { name: 'Zahid And Sons', logo: 'data:image/png;base64,AAAA', phone: '03001234567', email: 'private@example.com', address: 'private', logo_attachment_id: 'private' };
    const db = { query: async (sql) => { assert.match(sql, /p\.logo_attachment_id/); assert.doesNotMatch(sql, /p\.name|p\.phone|p\.email/); return { rows: [profile] }; } };
    assert.deepEqual(await getPublicBranding(db), { logo: profile.logo });
    profile.name = 'Updated Name';
    profile.logo = 'data:image/webp;base64,BBBB';
    assert.deepEqual(await getPublicBranding(db), { logo: profile.logo });
    profile.logo = '';
    assert.deepEqual(await getPublicBranding(db), { logo: '' });
});
test('public branding has safe defaults for a missing company profile', async () => {
    assert.deepEqual(await getPublicBranding({ query: async () => ({ rows: [] }) }), { logo: '' });
});

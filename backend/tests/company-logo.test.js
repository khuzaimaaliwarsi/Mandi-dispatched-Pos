import test from 'node:test';
import assert from 'node:assert/strict';
import { getCompanyProfile, updateCompanyProfile } from '../src/services/settingsService.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==';
const actorUserId = '00000000-0000-4000-8000-000000000001';

// Service-level fake: emulate the existing attachment/profile tables and inspect
// the actual SQL parameter contract. Real PostgreSQL and browser QA are separate.
function fakeDb() {
    const attachments = new Map();
    const profile = { name: 'Test', logo_attachment_id: null, cutover_date: '2026-01-01' };
    let auditCount = 0;
    return { attachments, profile, get auditCount() { return auditCount; }, async query(sql, args = []) {
        if (sql.includes('INSERT INTO public.attachments')) {
            const [file_name, mime_type, byte_size, , content, uploaded_by] = args;
            assert.equal(uploaded_by, actorUserId);
            const id = `attachment-${attachments.size + 1}`;
            const row = { id, file_name, mime_type, byte_size, content };
            attachments.set(id, row);
            return { rows: [row] };
        }
        if (sql.includes('UPDATE public.company_profile')) {
            assert.match(sql, /CASE WHEN \$7::boolean THEN \$5::uuid ELSE logo_attachment_id END/);
            assert.match(sql, /CASE WHEN \$8::boolean THEN \$6::date ELSE cutover_date END/);
            const [name, address, phone, email, id, date, changeLogo, changeDate] = args;
            Object.assign(profile, { name, address, phone, email });
            if (changeLogo) profile.logo_attachment_id = id;
            if (changeDate) profile.cutover_date = date;
            return { rows: [] };
        }
        if (sql.includes('INSERT INTO public.audit_events')) {
            auditCount++;
            return { rows: [{}] };
        }
        if (sql.includes('FROM public.company_profile')) {
            assert.match(sql, /LEFT JOIN public.attachments/);
            assert.match(sql, /encode\(a.content, 'base64'\)/);
            const a = attachments.get(profile.logo_attachment_id);
            return { rows: [{ ...profile, logo: a ? `data:${a.mime_type};base64,${a.content.toString('base64')}` : '' }] };
        }
        throw new Error(`Unexpected query: ${sql}`);
    } };
}

test('company logo upload, read, preserve, replace and explicit removal', async () => {
    const db = fakeDb();
    const save = payload => updateCompanyProfile(db, { name: 'Test', actorUserId, ...payload });
    assert.equal((await save({ logo: PNG })).logo, PNG);
    assert.equal((await getCompanyProfile(db)).logo, PNG);
    const first = db.profile.logo_attachment_id;
    assert.equal((await save({ name: 'Renamed' })).logo, PNG);
    assert.equal(db.profile.logo_attachment_id, first);
    assert.equal(db.profile.cutover_date, '2026-01-01');
    assert.equal(db.attachments.size, 1);
    assert.equal((await save({ logo: JPG })).logo, JPG);
    assert.notEqual(db.profile.logo_attachment_id, first);
    assert.equal((await save({ logo: '' })).logo, '');
    assert.equal(db.profile.logo_attachment_id, null);
    assert.equal(db.attachments.size, 2); // No destructive attachment deletion.
    assert.equal(db.auditCount, 4);
});

test('reject unsafe, spoofed and oversized logos without saving or clearing existing logo', async () => {
    const db = fakeDb();
    const save = logo => updateCompanyProfile(db, { name: 'Test', actorUserId, logo });
    await save(PNG);
    const tooLarge = Buffer.alloc(512 * 1024 + 1);
    Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(tooLarge);
    for (const logo of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,AAAA', 'data:image/png;base64,!!!!', `data:image/png;base64,${tooLarge.toString('base64')}`]) {
        await assert.rejects(save(logo), { name: 'ValidationError' });
    }
    assert.equal((await getCompanyProfile(db)).logo, PNG);
    assert.equal(db.attachments.size, 1);
    assert.equal(db.auditCount, 1);
});

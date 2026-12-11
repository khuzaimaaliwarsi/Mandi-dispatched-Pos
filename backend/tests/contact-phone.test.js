import test from 'node:test';
import assert from 'node:assert/strict';
import { validContactPhone } from '../src/utils/contactPhone.js';
import { limitPhoneDigits, validContactPhone as validFrontendPhone } from '../../frontend/src/lib/phone.js';

test('contact validation permits optional and local formatted phones, rejects excess digits and letters', () => {
    for (const value of ['', '03001234567', '0300-1234567', '021 12345678', '123']) {
        assert.equal(validContactPhone(value), true, value);
        assert.equal(validFrontendPhone(value), true, value);
    }
    for (const value of ['030012345678', '0300-12345678', 'abc', '+923001234567', '---', ' ']) {
        assert.equal(validContactPhone(value), false, value);
        assert.equal(validFrontendPhone(value), false, value);
    }
});
test('phone entry preserves leading zero and limits typed or pasted content to 11 digits', () => {
    assert.equal(limitPhoneDigits('0300123456789'), '03001234567');
    assert.equal(limitPhoneDigits('0300-1234567'), '03001234567');
    assert.equal(limitPhoneDigits('abc0300 1234567'), '03001234567');
    assert.equal(limitPhoneDigits(''), '');
});

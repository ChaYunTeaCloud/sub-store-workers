import { expect } from 'chai';
import { describe, it } from 'mocha';

import {
    resolveShareExpirationUnit,
    isExpired,
} from '@/utils/share-expiration';

describe('resolveShareExpirationUnit', function () {
    it('maps lifetime to a lifetime result', function () {
        expect(resolveShareExpirationUnit('lifetime', undefined)).to.deep.equal(
            { kind: 'lifetime' },
        );
    });

    it('maps known units with a positive value to milliseconds', function () {
        expect(resolveShareExpirationUnit('day', 2)).to.deep.equal({
            kind: 'duration',
            ms: 2 * 24 * 60 * 60 * 1000,
        });
        expect(resolveShareExpirationUnit('year', 1)).to.deep.equal({
            kind: 'duration',
            ms: 365 * 24 * 60 * 60 * 1000,
        });
    });

    it('rejects unknown units (fail-closed, never lifetime)', function () {
        const r = resolveShareExpirationUnit('week', 2);
        expect(r.kind).to.equal('error');
        expect(r.code).to.equal('INVALID_EXPIRES_UNIT');
    });

    it('rejects non-positive / non-finite values', function () {
        expect(resolveShareExpirationUnit('day', 0).code).to.equal(
            'INVALID_EXPIRES_VALUE',
        );
        expect(resolveShareExpirationUnit('day', -1).code).to.equal(
            'INVALID_EXPIRES_VALUE',
        );
        expect(resolveShareExpirationUnit('day', 'abc').code).to.equal(
            'INVALID_EXPIRES_VALUE',
        );
        expect(resolveShareExpirationUnit('day', undefined).code).to.equal(
            'INVALID_EXPIRES_VALUE',
        );
    });
});

describe('isExpired', function () {
    const now = 1700000000000;

    it('treats an empty exp as not expired', function () {
        expect(isExpired(null, now)).to.equal(false);
        expect(isExpired(undefined, now)).to.equal(false);
    });

    it('treats a past exp as expired', function () {
        expect(isExpired(now - 1, now)).to.equal(true);
    });

    it('treats a future exp as not expired', function () {
        expect(isExpired(now + 1, now)).to.equal(false);
    });

    it('treats a malformed exp (NaN / non-numeric) as expired (fail-closed)', function () {
        expect(isExpired(NaN, now)).to.equal(true);
        expect(isExpired('abc', now)).to.equal(true);
    });
});

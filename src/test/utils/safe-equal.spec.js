import { expect } from 'chai';
import { describe, it } from 'mocha';

import { safeEqual } from '@/utils/safe-equal';

describe('safeEqual', function () {
    it('returns true for identical strings', function () {
        expect(safeEqual('abc123XYZ', 'abc123XYZ')).to.equal(true);
    });

    it('returns false for different strings of equal length', function () {
        expect(safeEqual('abc123XYZ', 'abc124XYZ')).to.equal(false);
    });

    it('returns false for different lengths', function () {
        expect(safeEqual('abc', 'abcd')).to.equal(false);
    });

    it('returns false for non-strings', function () {
        expect(safeEqual('abc', null)).to.equal(false);
        expect(safeEqual(undefined, 'abc')).to.equal(false);
        expect(safeEqual(123, 123)).to.equal(false);
    });
});

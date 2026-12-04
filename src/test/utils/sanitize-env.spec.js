import { expect } from 'chai';
import { describe, it } from 'mocha';

import {
    collectExposedEnv,
    SECRET_ENV_KEYS,
} from '@/utils/sanitize-env';

describe('collectExposedEnv', function () {
    it('excludes the backend-path secret', function () {
        expect(SECRET_ENV_KEYS).to.include(
            'SUB_STORE_FRONTEND_BACKEND_PATH',
        );
        const out = collectExposedEnv({
            SUB_STORE_FRONTEND_BACKEND_PATH: '/the-secret',
            SUB_STORE_BACKEND_CUSTOM_NAME: 'Workers',
        });
        expect(out).to.deep.equal({ SUB_STORE_BACKEND_CUSTOM_NAME: 'Workers' });
        expect(out.SUB_STORE_FRONTEND_BACKEND_PATH).to.equal(undefined);
    });

    it('keeps only SUB_STORE_* string values', function () {
        const out = collectExposedEnv({
            SUB_STORE_A: 'x',
            OTHER: 'y',
            SUB_STORE_NUM: 5,
            SUB_STORE_OBJ: {},
        });
        expect(out).to.deep.equal({ SUB_STORE_A: 'x' });
    });

    it('tolerates a missing env', function () {
        expect(collectExposedEnv(undefined)).to.deep.equal({});
    });
});

import { version as substoreVersion } from '../../../Sub-Store/backend/package.json';
import { ENV } from '@/vendor/open-api';
import { collectExposedEnv } from '@/utils/sanitize-env';

const {
    isNode,
    isQX,
    isLoon,
    isSurge,
    isStash,
    isShadowRocket,
    isLanceX,
    isEgern,
    isGUIforCores,
    isWorker,
} = ENV();

let backend = 'Workers';

let meta = {
    worker: {
        runtime: 'Cloudflare Workers',
    },
};
let feature = {};

const envObj = {
    backend,
    version: substoreVersion,
    feature,
    meta,
    isNode,
    isQX,
    isLoon,
    isSurge,
    isStash,
    isShadowRocket,
    isLanceX,
    isEgern,
    isGUIforCores,
    isWorker,
};

// 注入 SUB_STORE_* 环境变量到 meta.worker.env，供前端读取自定义名称和图标
Object.defineProperty(meta, 'worker', {
    get() {
        // ⚠️ 过滤掉秘密（SUB_STORE_FRONTEND_BACKEND_PATH）——绝不回显给客户端
        return {
            runtime: 'Cloudflare Workers',
            env: collectExposedEnv(globalThis.__workerEnv),
        };
    },
    enumerable: true,
    configurable: true,
});

export default envObj;

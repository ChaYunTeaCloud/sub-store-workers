/**
 * 收集可安全回显给客户端的 `SUB_STORE_*` 环境变量。
 *
 * ⚠️ **秘密不得回显**：`SUB_STORE_FRONTEND_BACKEND_PATH`（管理路径"密码"）曾被
 * `getEnv`（`meta.worker.env` / 环境 body）原样返回给客户端，等于把长期 bearer 秘密
 * 暴露在一次已授权响应里。这里集中过滤，避免两处实现漂移。
 */

/** 明确不得对外回显的键。 */
export const SECRET_ENV_KEYS = Object.freeze([
    'SUB_STORE_FRONTEND_BACKEND_PATH',
]);

/**
 * @param {object} [workerEnv] - 原始环境（来自 `globalThis.__workerEnv`）
 * @returns {Record<string,string>} 过滤后的 `SUB_STORE_*` 字符串变量
 */
export function collectExposedEnv(workerEnv) {
    const out = {};
    for (const key of Object.keys(workerEnv || {})) {
        if (
            typeof workerEnv[key] === 'string' &&
            /^SUB_STORE_/.test(key) &&
            !SECRET_ENV_KEYS.includes(key)
        ) {
            out[key] = workerEnv[key];
        }
    }
    return out;
}

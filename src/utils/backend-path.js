/**
 * 后端路径前缀（SUB_STORE_FRONTEND_BACKEND_PATH）处理。
 *
 * 抽成独立纯函数模块的原因：`src/index.js` 在模块加载时就注册全部路由（有副作用），
 * 测试无法只引入它的路径逻辑；这里保持零依赖、零副作用，可被单测直接引入。
 *
 * 与上游的关系：上游 2.38.x 起 `SUB_STORE_FRONTEND_BACKEND_PATH` 允许设为 `/`，并
 * 导出了 `matchesBackendPath` / `stripBackendPath`（见 `backend/src/restful/index.js`）。
 * 本模块沿用上游对 `/` 的**语义**，但不复用其实现——上游在前缀非 `/` 时用
 * `path.startsWith(backendPath)`，会让 `/secretFOO/...` 通过 `/secret` 的校验并被剥离成
 * `FOO/...`；Workers 侧要求前缀后必须紧跟 `/`（或完全相等），鉴权边界更严，故保留。
 */

/**
 * 归一化前缀配置，把「等价于不设前缀」的几种写法统一成空串。
 *
 * 归一化为 '' 后，调用方的 `if (backendPath)` 分支自然按「未设置」处理：
 * 不要求前缀、管理 API 公开，并照常发出安全告警。
 *
 * 处理以下会导致部署被锁死的配置（归一化前，管理 API 全部返回 401 且无任何入口）：
 *   - `/`        上游语义为「后端挂根路径、不要求前缀」
 *   - `/secret/` 结尾多余斜杠导致 `startsWith('/secret/' + '/')` 永不匹配
 *   - `secret`   缺少前导斜杠，与 pathname 永不相等
 *
 * @param {unknown} raw - 环境变量原始值
 * @returns {string} 归一化后的前缀，`''` 表示不要求前缀
 */
export function normalizeBackendPath(raw) {
    if (typeof raw !== 'string') return '';

    const trimmed = raw.trim();
    if (!trimmed) return '';

    // 去掉结尾斜杠；纯 '/' 或 '///' 会在此变成空串
    const withoutTrailing = trimmed.replace(/\/+$/, '');
    if (!withoutTrailing) return '';

    // 补上前导斜杠，避免 'secret' 这类写法与 pathname 永不相等
    return withoutTrailing.startsWith('/')
        ? withoutTrailing
        : `/${withoutTrailing}`;
}

/**
 * 判断 pathname 是否带了正确的前缀。
 *
 * 严格匹配：必须完全相等，或前缀后紧跟 `/`。
 *
 * @param {string} pathname
 * @param {string} backendPath - 已归一化的前缀
 * @returns {boolean}
 */
export function matchesBackendPath(pathname, backendPath) {
    if (!backendPath) return false;
    return (
        pathname === backendPath || pathname.startsWith(`${backendPath}/`)
    );
}

/**
 * 剥离前缀，返回交给路由的 pathname。
 *
 * @param {string} pathname
 * @param {string} backendPath - 已归一化的前缀
 * @returns {string} 剥离后的 pathname，始终以 `/` 开头
 */
export function stripBackendPath(pathname, backendPath) {
    if (!matchesBackendPath(pathname, backendPath)) return pathname;
    return pathname.slice(backendPath.length) || '/';
}

/**
 * 后端"非页面"路由前缀（来自上游 backend/src/restful/*.js 的注册表）。
 * 以此为前缀的请求走 express 路由；其余一律视为页面/静态资源，交给静态资源(SPA)。
 * ⚠️ 上游若新增非 '/api/' 前缀（例如新的 /xxx/），必须同步追加，否则该路由会被当成页面。
 */
export const BACKEND_PREFIXES = Object.freeze(['/api/', '/share/', '/download/']);

/**
 * 保留根（无尾斜杠）：这些路径天然属于后端，**不能**用作密码前缀。
 * 用作密码前缀会与后端路由边界冲突（见 isReservedBackendPath）。
 */
export const RESERVED_BACKEND_ROOTS = Object.freeze([
    '/api',
    '/share',
    '/download',
]);

/** @param {string} pathname @returns {boolean} */
export function isBackendPath(pathname) {
    return (
        BACKEND_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
        RESERVED_BACKEND_ROOTS.some((root) => pathname === root)
    );
}

/**
 * 密码前缀是否与保留根冲突（等于某个根，或以 `根 + '/'` 开头）。
 * 命中时后端仍可用（前缀分支已重排），但语义混乱、且易被猜中，应改随机密码。
 *
 * @param {string} backendPath - 已归一化的前缀
 * @returns {boolean}
 */
export function isReservedBackendPath(backendPath) {
    if (!backendPath) return false;
    return RESERVED_BACKEND_ROOTS.some(
        (root) =>
            backendPath === root || backendPath.startsWith(`${root}/`),
    );
}

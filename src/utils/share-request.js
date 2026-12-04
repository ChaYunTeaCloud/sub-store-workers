/**
 * 网关（src/index.js）与 express 垫片（src/vendor/express.js）之间传递
 * "本次请求**已消费**的分享 token"。
 *
 * 背景：`/share/*` 网关先校验并**消费** token（计数型会 usedCount+1）；
 * 上游处理链若再调 `consumeShareTokenForRequest`，会**重复消费**（配额减半）。
 * 用 WeakMap<Request, token> 把已消费的 token 交给垫片，回填到 `req.subStoreShareToken`，
 * 使上游去重分支命中 → 只消费一次。上游若不调用，则**无任何副作用**。
 *
 * ⚠️ 键必须是**最终传给 `$app.handleRequest` 的那个 `Request`**（含被网关改写后的）。
 */
const _consumed = new WeakMap();

/**
 * @param {Request} request
 * @param {object} token - 已消费的分享 token 记录
 */
export function rememberShareToken(request, token) {
    if (request && token) {
        _consumed.set(request, token);
    }
}

/**
 * @param {Request} request
 * @returns {object|undefined}
 */
export function recallShareToken(request) {
    return _consumed.get(request);
}

/**
 * 常量时间字符串比较。
 *
 * 用于比对分享 token，避免"按字节提前返回"带来的时序侧信道
 * （实践中跨 Workers 边缘几乎不可利用，但成本极低，作为纵深防御）。
 */

/**
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function safeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

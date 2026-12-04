/**
 * 分享过期语义的**纯函数**（零依赖、可单测）。
 *
 * 背景：新版前端用 `expiresUnit` + `expiresValue` 表达时长（旧后端只认 `expiresIn`）；
 * Workers 覆盖层需要把它换算回来。这里刻意做成"返回判别式结果、由调用方抛错"，
 * 以便：(1) 纯函数可单测；(2) 不依赖上游 `@/restful/errors`。
 */

const UNIT_MS = {
    day: 24 * 60 * 60 * 1000,
    month: 30 * 24 * 60 * 60 * 1000,
    season: 90 * 24 * 60 * 60 * 1000,
    year: 365 * 24 * 60 * 60 * 1000,
};

/**
 * 把 `expiresUnit`/`expiresValue` 解析为可用的过期结果。
 *
 * 关键安全性质：**绝不 fail-open 到"永不过期"**——未知单位或非法数值一律返回 `error`，
 * 由调用方抛 `RequestInvalidError`（而不是静默变成 lifetime）。
 *
 * @param {unknown} expiresUnit
 * @param {unknown} expiresValue
 * @returns {{kind:'lifetime'} | {kind:'duration', ms:number} | {kind:'error', code:string, message:string}}
 */
export function resolveShareExpirationUnit(expiresUnit, expiresValue) {
    const unit = String(expiresUnit ?? '').trim();
    if (unit === 'lifetime') {
        return { kind: 'lifetime' };
    }
    const per = UNIT_MS[unit];
    if (!per) {
        return {
            kind: 'error',
            code: 'INVALID_EXPIRES_UNIT',
            message: `Unsupported expiresUnit: ${expiresUnit}`,
        };
    }
    const value = Number(expiresValue);
    if (!Number.isFinite(value) || value <= 0) {
        return {
            kind: 'error',
            code: 'INVALID_EXPIRES_VALUE',
            message: `Invalid expiresValue: ${expiresValue}`,
        };
    }
    return { kind: 'duration', ms: value * per };
}

/**
 * `exp` 是否已过期（或不可用）。
 *
 * 语义：`exp == null`（未设置）= 不会过期；否则必须是一个**有限**数字且大于 `now`，
 * 畸形值（`NaN`/非数字）一律视为**已过期**（fail-closed，避免"坏数据=永不过期"）。
 *
 * @param {unknown} exp
 * @param {number} [now]
 * @returns {boolean}
 */
export function isExpired(exp, now = Date.now()) {
    if (exp == null) return false;
    const value = Number(exp);
    if (!Number.isFinite(value)) return true;
    return value <= now;
}

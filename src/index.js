/** Sub-Store Workers 入口 */

import { version as workersVersion } from '../package.json';
import { version as substoreVersion } from '../../Sub-Store/backend/package.json';
const version = `${substoreVersion}(w${workersVersion})`;
import $ from '@/core/app';
import express from '@/vendor/express';
import migrate from '@/utils/migration';

import registerSubscriptionRoutes from '@/restful/subscriptions';
import registerCollectionRoutes from '@/restful/collections';
import registerArtifactRoutes from '@/restful/artifacts';
import registerFileRoutes from '@/restful/file';
import registerTokenRoutes from '@/restful/token';
import registerArchiveRoutes from '@/restful/archives';
import registerModuleRoutes from '@/restful/module';
import registerSyncRoutes from '@/restful/sync';
import registerDownloadRoutes from '@/restful/download';
import registerSettingRoutes from '@/restful/settings';
import registerPreviewRoutes from '@/restful/preview';
import registerSortingRoutes from '@/restful/sort';
import registerMiscRoutes from '@/restful/miscs';
import registerNodeInfoRoutes from '@/restful/node-info';
import registerParserRoutes from '@/restful/parser';
import registerLogRoutes from '@/restful/logs';
import registerAgeRoutes from '@/restful/age';

import { produceArtifact } from '@/restful/sync';
import { syncToGist } from '@/restful/artifacts';
import { gistBackupAction } from '@/restful/miscs';
import { consumeShareToken } from '@/restful/token';
import { SETTINGS_KEY, ARTIFACTS_KEY, SUBS_KEY, COLLECTIONS_KEY } from '@/constants';
import { findByName } from '@/utils/database';
import {
    normalizeBackendPath,
    matchesBackendPath,
    stripBackendPath,
    isBackendPath,
    isReservedBackendPath,
} from '@/utils/backend-path';
import { rememberShareToken } from '@/utils/share-request';

// CORS 响应头。集中在一处，便于后续从 '*' 收紧为白名单时单点修改
// （上游 2.38.x 起默认已不再是 '*'，见 ../Sub-Store/backend/src/utils/cors.js）
const CORS_HEADERS = { 'Access-Control-Allow-Origin': '*' };

/** 读取请求 Cookie 中的某个键（供"种子注入"门控用）。 */
function getCookieValue(request, name) {
    const header = request.headers.get('Cookie') || '';
    const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
    return match ? decodeURIComponent(match[1]) : null;
}

/**
 * 统一构造 `{ status: 'failed', message }` 形态的 JSON 失败响应。
 *
 * @param {number} status - HTTP 状态码
 * @param {string} message - 失败原因
 * @returns {Response}
 */
function jsonFailure(status, message) {
    return new Response(JSON.stringify({ status: 'failed', message }), {
        status,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
    });
}

/**
 * 回写 KV 并确保推送完成。正常返回与异常兜底两条路径都要执行。
 *
 * @param {ExecutionContext} ctx
 */
function flushPending(ctx) {
    ctx.waitUntil(
        Promise.all([$.persistCache(), ...($.pendingPushes || [])]),
    );
    $.pendingPushes = [];
}

// 初始化应用及路由
const $app = express({ substore: $ });

registerCollectionRoutes($app);
registerSubscriptionRoutes($app);
registerDownloadRoutes($app);
registerPreviewRoutes($app);
registerSortingRoutes($app);
registerSettingRoutes($app);
registerArtifactRoutes($app);
registerFileRoutes($app);
registerTokenRoutes($app);
registerArchiveRoutes($app);
registerModuleRoutes($app);
registerSyncRoutes($app);
registerNodeInfoRoutes($app);
registerMiscRoutes($app);
registerParserRoutes($app);
registerLogRoutes($app);
registerAgeRoutes($app);

export default {
    // 定时同步
    async scheduled(event, env, ctx) {
        const kvError = validateKVBinding(env);
        if (kvError) {
            console.error(`[Cron] ${kvError.message}`);
            return;
        }
        ctx.waitUntil(cronSyncArtifacts(env));
    },

    async fetch(request, env, ctx) {
        try {
            // CORS 预检
            if (request.method === 'OPTIONS') {
                return new Response(null, {
                    headers: {
                        ...CORS_HEADERS,
                        'Access-Control-Allow-Methods': '*',
                        'Access-Control-Allow-Headers': '*',
                        'Access-Control-Max-Age': '86400',
                    },
                });
            }

            const url = new URL(request.url);
            let pathname = url.pathname;

            // 路径前缀鉴权（可选）
            // 配置 SUB_STORE_FRONTEND_BACKEND_PATH = "/你的密码" 后
            // 前端后端地址填: https://xxx.pages.dev/你的密码
            // 管理 API 需要带前缀才能访问，分享链接（download/preview）不受影响
            //
            // 归一化处理 '/'、'/密码/'、'密码' 这几种会锁死部署的写法（详见
            // @/utils/backend-path）：归一化后为空串时按「未设置」处理，管理 API
            // 公开并发出安全告警，而不是全部返回 401 且无任何入口。
            const backendPath = normalizeBackendPath(
                env.SUB_STORE_FRONTEND_BACKEND_PATH,
            );
            // 解码后的路径：鉴权与"公共路径"判定都用它，避免 /%61pi、%2F 等编码绕过前缀鉴权
            // （express 垫片在路由时也会 decode，二者必须一致）
            let decodedPathname;
            try {
                decodedPathname = decodeURIComponent(pathname);
            } catch (e) {
                decodedPathname = pathname;
            }
            const isManagementPath = (p) =>
                p === '/api' || p.startsWith('/api/');
            const isPublicPath = /^\/(?:api\/download|api\/preview|api\/sub\/flow)(?:\/|$)/.test(
                decodedPathname,
            );
            const isManagementApi =
                !isPublicPath && isManagementPath(decodedPathname);
            const isAuthDisabledManagementApi = !backendPath && isManagementApi;
            if (isAuthDisabledManagementApi) {
                console.warn(`[Security] SUB_STORE_FRONTEND_BACKEND_PATH is not configured; management API is publicly accessible: ${pathname}`);
            }
            // 密码前缀与"保留根"（/api、/share、/download）冲突时给出告警：
            // 前缀分支已重排，功能可用，但语义混乱、且易被猜中，务必改用随机密码。
            if (backendPath && isReservedBackendPath(backendPath)) {
                console.warn(`[Security] SUB_STORE_FRONTEND_BACKEND_PATH "${backendPath}" collides with a reserved backend root; choose a different secret.`);
            }
            if (backendPath) {
                if (pathname === backendPath || pathname === backendPath + '/') {
                    // 打开 /<密码> → 只跳到根路径（不带任何参数）。
                    // 同时下发一个 2 分钟有效的 HttpOnly cookie，作为"允许把后端注入页面"的凭据；
                    // 只有带了它的请求才会被注入 → 未授权主机/匿名请求拿不到密码。
                    return new Response(null, {
                        status: 302,
                        headers: {
                            'Location': new URL('/', request.url).toString(),
                            'Set-Cookie': `sub_backend_seed=${encodeURIComponent(
                                backendPath,
                            )}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=120`,
                            'Cache-Control': 'no-store, no-cache, must-revalidate',
                            Vary: 'Cookie',
                            ...CORS_HEADERS,
                        },
                    });
                }
                // 先判"带前缀"再判"裸管理 API"：顺序很关键——密码前缀本身若以 /api/…
                // 开头（保留根），放在前面会让请求先撞 401 → 永远走不到剥离 → 锁死。
                if (matchesBackendPath(pathname, backendPath)) {
                    // 带了前缀，剥离后交给路由
                    pathname = stripBackendPath(pathname, backendPath);
                    const newUrl = new URL(request.url);
                    newUrl.pathname = pathname;
                    // 通过密码前缀访问才注入 share 标记（与上游 be_merge 行为一致）
                    if (pathname.startsWith('/api/')) {
                        newUrl.searchParams.set('share', 'true');
                    }
                    request = new Request(newUrl.toString(), request);
                } else if (!isPublicPath && isManagementPath(decodedPathname)) {
                    // 直接访问 /api（含无尾斜杠 / 编码变体）没带前缀，拒绝
                    return jsonFailure(401, 'Unauthorized');
                }
            }

            // 非后端路径（页面/静态资源）→ 交给静态资源：命中文件返回文件，未命中返回 index.html（SPA 回退）。
            // 避免走后面对 express 的兜底（它会 302 到官方前端）。见 _analysis/specs/2026-12-04-spa-routing-and-sw-design.md
            if (!isBackendPath(pathname)) {
                if (env.ASSETS) {
                    const assetResponse = await env.ASSETS.fetch(request);
                    const contentType = assetResponse.headers.get('content-type') || '';
                    // 仅对 HTML 页面注入；且仅在“本地还没配后端”时生效（尊重用户已有配置）。
                    // 注入内容来自 env（运行时），仓库里没有任何域名/密码字面量。
                    const seedCookie = getCookieValue(request, 'sub_backend_seed');
                    if (
                        backendPath &&
                        contentType.includes('text/html') &&
                        seedCookie === backendPath
                    ) {
                        const seed = `<script>(function(){try{var k='hostAPI';var raw=localStorage.getItem(k);var p={};if(raw){try{p=JSON.parse(raw)||{};}catch(e){}}if(p&&p.current&&p.apis&&p.apis.length)return;var u=location.origin+${JSON.stringify(
                            backendPath,
                        ).replace(/</g, '\\u003c')};var apis=[];try{apis=(p.apis||[]).filter(function(a){return a&&a.url!==u;});}catch(e){}apis.unshift({name:'\u81ea\u6258\u7ba1',url:u});localStorage.setItem(k,JSON.stringify({current:'\u81ea\u6258\u7ba1',apis:apis}));}catch(e){}})();<\/script>`;
                        const transformed = new HTMLRewriter()
                            .on('head', {
                                element(element) {
                                    element.prepend(seed, { html: true });
                                },
                            })
                            .transform(assetResponse);
                        const headers = new Headers(transformed.headers);
                        headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
                        headers.delete('Content-Length');
                        return new Response(transformed.body, {
                            status: transformed.status,
                            statusText: transformed.statusText,
                            headers,
                        });
                    }
                    return assetResponse;
                }
                // 本地/手动部署若未配 [assets] binding（见 wrangler.toml.example），
                // 不再抛 TypeError 造成整站 500；退化为继续走下面的路由（最终 JSON 404）。
                console.warn(
                    '[Security] ASSETS binding missing; page path not served, falling through',
                );
            }

            // KV 校验后移：只有真正要进 express 路由（后端路径）时才要求 KV。
            // 这样缺 KV 时，页面/静态资源、/<密码> 302 仍正常，不再整站 500。
            const kvError = validateKVBinding(env);
            if (kvError) return kvError.response;

            // 注入环境变量
            globalThis.__workerEnv = env;

            // 从 KV 加载数据
            await $.initFromKV(env.SUB_STORE_DATA);
            $.workerEnv = env;

            // 数据迁移
            migrate();

            console.log(`Sub-Store Workers v${version} handling: ${request.method} ${pathname}`);

            // /share/ 路由的 token 验证（与上游 Node.js 版 be_merge 行为一致）
            // 所有 /share/ 请求都必须携带有效 token，未分享的订阅/文件不可直接访问
            if (pathname.startsWith('/share/')) {
                if (request.method.toUpperCase() !== 'GET') {
                    return jsonFailure(405, 'Method not allowed');
                }
                const tokenValue = url.searchParams.get('token');
                if (!tokenValue) {
                    // 未提供 token，拒绝访问
                    return jsonFailure(403, 'Share token is required');
                }
                let decodedPathname;
                try {
                    decodedPathname = decodeURIComponent(pathname);
                } catch (e) {
                    return jsonFailure(400, 'Bad Request: malformed path encoding');
                }
                const shareToken = consumeShareToken({
                    token: tokenValue,
                    pathname: decodedPathname,
                });
                if (!shareToken) {
                    // token 无效
                    const settings = $.read(SETTINGS_KEY);
                    if (settings?.appearanceSetting?.invalidShareFakeNode) {
                        // 返回假节点
                        const fakeUrl = new URL(request.url);
                        fakeUrl.pathname = pathname.replace(/\/share\/.*?\//, '/share/sub/');
                        fakeUrl.searchParams.set('_fakeNode', 'true');
                        request = new Request(fakeUrl.toString(), request);
                    } else {
                        return jsonFailure(404, 'Invalid or expired share token');
                    }
                } else {
                    // 记录"已消费的 token" → 供 express 垫片回填到 req.subStoreShareToken，
                    // 使上游 consumeShareTokenForRequest 去重，避免重复消费（计数分享配额减半）。
                    rememberShareToken(request, shareToken);
                }
                // token 有效，继续正常路由
            }

            // 路由分发
            const response = await $app.handleRequest(request);

            // 禁止 Cloudflare CDN/边缘节点缓存动态 API 响应
            // 未设置此头时，不同 URL 路径（如 /share/ 和 /download/）的响应可能被独立缓存，
            // 导致同一订阅在不同接口返回不一致（陈旧）的数据
            response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
            response.headers.set('CDN-Cache-Control', 'no-store');

            if (isAuthDisabledManagementApi) {
                response.headers.set('X-Sub-Store-Security-Warning', 'SUB_STORE_FRONTEND_BACKEND_PATH is not configured; management API is public');
            }

            // 回写 KV + 确保推送完成
            flushPending(ctx);

            return response;
        } catch (e) {
            console.error(`Unhandled error: ${e.message}\n${e.stack}`);
            // 出错也尝试回写
            flushPending(ctx);
            return jsonFailure(500, 'Internal Server Error');
        }
    },
};

function validateKVBinding(env) {
    if (env?.SUB_STORE_DATA?.get && env?.SUB_STORE_DATA?.put) return null;
    return {
        message: 'Missing KV binding: SUB_STORE_DATA',
        response: jsonFailure(
            500,
            'Missing KV binding: SUB_STORE_DATA. Please bind a Cloudflare KV namespace named SUB_STORE_DATA before running Sub-Store Workers.',
        ),
    };
}

/** 定时同步 artifacts 到 Gist */
async function cronSyncArtifacts(env) {
    try {
        globalThis.__workerEnv = env;
        await $.initFromKV(env.SUB_STORE_DATA);
        $.workerEnv = env;

        console.log(`[Cron] Sub-Store Workers v${version} 开始同步...`);

        const settings = $.read(SETTINGS_KEY);
        if (!settings?.githubUser || !settings?.gistToken) {
            console.log('[Cron] 未配置 GitHub Token，跳过同步');
            return;
        }

        const allArtifacts = $.read(ARTIFACTS_KEY);
        if (!allArtifacts || allArtifacts.length === 0) {
            console.log('[Cron] 无 artifacts，跳过同步');
            return;
        }

        const shouldSync = allArtifacts.some((a) => a.sync);
        if (!shouldSync) {
            console.log('[Cron] 无需同步的配置');
            return;
        }

        // 收集需要同步的订阅名
        const allSubs = $.read(SUBS_KEY);
        const allCols = $.read(COLLECTIONS_KEY);
        const subNames = [];
        let enabledCount = 0;

        for (const artifact of allArtifacts) {
            if (artifact.sync && artifact.source) {
                enabledCount++;
                if (artifact.type === 'subscription') {
                    const sub = findByName(allSubs, artifact.source);
                    if (sub?.url && !subNames.includes(artifact.source)) {
                        subNames.push(artifact.source);
                    }
                } else if (artifact.type === 'collection') {
                    const col = findByName(allCols, artifact.source);
                    if (col?.subscriptions) {
                        for (const sn of col.subscriptions) {
                            const sub = findByName(allSubs, sn);
                            if (sub?.url && !subNames.includes(sn)) {
                                subNames.push(sn);
                            }
                        }
                    }
                }
            }
        }

        if (enabledCount === 0) {
            console.log('[Cron] 无启用同步的配置');
            return;
        }

        // 预生成订阅缓存
        if (subNames.length > 0) {
            await Promise.all(
                subNames.map(async (name) => {
                    try {
                        await produceArtifact({ type: 'subscription', name, awaitCustomCache: true });
                    } catch (e) { /* 忽略 */ }
                }),
            );
        }

        // 生成所有 artifacts
        const files = {};
        const valid = [];
        const invalid = [];

        await Promise.all(
            allArtifacts.map(async (artifact) => {
                try {
                    if (!artifact.sync || !artifact.source) return;
                    console.log(`[Cron] 正在同步：${artifact.name}...`);

                    const output = await produceArtifact({
                        type: artifact.type,
                        name: artifact.source,
                        platform: artifact.platform,
                        produceOpts: {
                            'include-unsupported-proxy': artifact.includeUnsupportedProxy,
                            useMihomoExternal: artifact.platform === 'SurgeMac',
                            prettyYaml: artifact.prettyYaml,
                        },
                    });

                    files[encodeURIComponent(artifact.name)] = { content: output };
                    valid.push(artifact.name);
                } catch (e) {
                    console.error(`[Cron] 生成 ${artifact.name} 失败: ${e.message ?? e}`);
                    invalid.push(artifact.name);
                }
            }),
        );

        console.log(`[Cron] 成功 ${valid.length} 个，失败 ${invalid.length} 个`);

        if (valid.length === 0) {
            console.error('[Cron] 全部失败，跳过上传');
            return;
        }

        // 上传到 Gist
        const resp = await syncToGist(files);
        const body = JSON.parse(resp.body);

        // 更新 artifact URL
        for (const artifact of allArtifacts) {
            if (artifact.sync && artifact.source && valid.includes(artifact.name)) {
                artifact.updated = new Date().getTime();
                let gistFiles = body.files;
                let isGitLab;
                if (Array.isArray(gistFiles)) {
                    isGitLab = true;
                    gistFiles = Object.fromEntries(gistFiles.map((item) => [item.path, item]));
                }
                const raw_url = gistFiles[encodeURIComponent(artifact.name)]?.raw_url;
                artifact.url = isGitLab ? raw_url : raw_url?.replace(/\/raw\/[^/]*\/(.*)/, '/raw/$1');
            }
        }

        $.write(allArtifacts, ARTIFACTS_KEY);

        // Gist 备份上传
        try {
            console.log('[Cron] 上传 Gist 备份...');
            await gistBackupAction('upload');
            console.log('[Cron] Gist 备份完成');
        } catch (e) {
            console.error(`[Cron] Gist 备份失败: ${e.message ?? e}`);
        }

        await $.persistCache();
        console.log('[Cron] 同步完成');
    } catch (e) {
        console.error(`[Cron] 同步失败: ${e.message ?? e}`);
        // 尝试回写
        try { await $.persistCache(); } catch (_) {}
    }
}

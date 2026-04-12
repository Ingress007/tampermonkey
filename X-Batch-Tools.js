// ==UserScript==
// @name         X批量工具 - 点赞/收藏/转帖/获取链接/解析下载
// @namespace    http://tampermonkey.net/
// @version      1.5.0
// @description  批量点赞、收藏、转帖X帖子，获取分享链接，解析下载媒体（支持预览与批量选择）
// @author       团子
// @match        https://x.com/*
// @match        https://twitter.com/*
// @icon         https://x.com/favicon.ico
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @license      MIT
// ==/UserScript==

(function() {
    'use strict';

    // ==================== Aria2 配置 ====================
    const DEFAULT_CONFIG = {
        rpcUrl: 'http://10.0.0.1:6800/jsonrpc',
        rpcSecret: '',
        downloadPath: '/mnt/sda1/download/X'
    };

    // 获取配置
    function getConfig() {
        return {
            rpcUrl: GM_getValue('aria2_rpcUrl', DEFAULT_CONFIG.rpcUrl),
            rpcSecret: GM_getValue('aria2_rpcSecret', DEFAULT_CONFIG.rpcSecret),
            downloadPath: GM_getValue('aria2_downloadPath', DEFAULT_CONFIG.downloadPath)
        };
    }

    // 保存配置
    function saveConfig(config) {
        GM_setValue('aria2_rpcUrl', config.rpcUrl);
        GM_setValue('aria2_rpcSecret', config.rpcSecret);
        GM_setValue('aria2_downloadPath', config.downloadPath);
    }

    // Aria2 RPC 调用
    async function callAria2Rpc(method, params = []) {
        const config = getConfig();
        const payload = {
            jsonrpc: '2.0',
            method: method,
            id: Date.now().toString(),
            params: config.rpcSecret ? [`token:${config.rpcSecret}`, ...params] : params
        };

        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                url: config.rpcUrl,
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                data: JSON.stringify(payload),
                timeout: 5000,
                ontimeout: () => reject(new Error('连接超时')),
                onabort: () => reject(new Error('请求中断')),
                onload: (res) => {
                    if (res.status === 200) {
                        try {
                            const result = JSON.parse(res.response);
                            if (result.error) {
                                reject(new Error(result.error.message));
                            } else {
                                resolve(result.result);
                            }
                        } catch (e) {
                            reject(new Error('解析响应失败'));
                        }
                    } else {
                        reject(new Error(`HTTP ${res.status}`));
                    }
                },
                onerror: (err) => reject(new Error(`请求失败: ${err.error || err.statusText || '网络错误'}`))
            });
        });
    }

    // 测试Aria2连接
    async function testAria2Connection() {
        try {
            const version = await callAria2Rpc('aria2.getVersion');
            return { success: true, version: version.version };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    // 添加下载任务到 Aria2
    async function addToAria2(url, filename, userId) {
        const config = getConfig();

        const options = {
            out: filename,
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'max-connection-per-server': '16',
            'split': '16'
        };

        // Add download directory with userId subdirectory for categorization
        if (config.downloadPath) {
            options.dir = userId ? `${config.downloadPath}/${userId}` : config.downloadPath;
        }

        try {
            const gid = await callAria2Rpc('aria2.addUri', [[url], options]);
            return gid;
        } catch (error) {
            console.error('Aria2下载失败:', error);
            return null;
        }
    }

    // 获取媒体信息
    function getMediaInfo(url) {
        if (url.includes('pbs.twimg.com/media/')) {
            const extMatch = url.match(/format=([a-zA-Z0-9]+)/);
            const ext = extMatch ? extMatch[1] : 'jpg';
            return { ext: ext, typeLabel: 'img' };
        } else if (url.includes('video.twimg.com/')) {
            let ext = 'mp4';
            const pathMatch = url.split('?')[0].match(/\.([a-zA-Z0-9]+)$/);
            if (pathMatch) ext = pathMatch[1];
            const typeLabel = url.includes('tweet_video') ? 'gif' : 'video';
            return { ext: ext, typeLabel: typeLabel };
        }
        return { ext: 'jpg', typeLabel: 'img' };
    }

    // 生成文件名
    function generateFilename(filenameElements, mediaTypeLabel, index, ext) {
        const { userId, postId } = filenameElements;
        const safeUserId = userId || 'unknown';
        const safePostId = postId || 'unknown';
        return `${safeUserId}-${safePostId}-${mediaTypeLabel}${index}.${ext}`;
    }

    // ==================== Twitter API ====================
    function getCookie(name) {
        const cookies = Object.fromEntries(document.cookie.split(';').filter(n => n.includes('=')).map(n => n.split('=').map(decodeURIComponent).map(s => s.trim())));
        return name ? cookies[name] : cookies;
    }

    function createApiHeaders() {
        const GUEST_AUTHORIZATION = "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
        const headers = {
            'authorization': GUEST_AUTHORIZATION,
            'x-csrf-token': getCookie('ct0'),
            'content-type': 'application/json'
        };
        const guestToken = getCookie('gt');
        if (guestToken) headers['x-guest-token'] = guestToken;
        return headers;
    }

    function extractPostIdFromUrl(url) {
        if (!url) return '';
        const match = url.match(/\/status\/(\d+)/);
        return match ? match[1] : '';
    }

    function buttonAriaLabel(btn) {
        return (btn.getAttribute('aria-label') || '').toLowerCase();
    }

    function isPressedButton(btn) {
        return btn.getAttribute('aria-pressed') === 'true';
    }

    function hasAnyLabel(label, keywords) {
        return keywords.some(keyword => label.includes(keyword));
    }

    // ==================== 全局存储 ====================
    let collectedLinks = new Set();
    let allLinksData = [];

    // ==================== 配置页面 ====================
    function createConfigModal() {
        if (document.getElementById('batch-tool-config-modal')) return;

        const config = getConfig();

        const modal = document.createElement('div');
        modal.id = 'batch-tool-config-modal';
        modal.innerHTML = `
            <style>
                #batch-tool-config-modal {
                    position: fixed;
                    top: 0;
                    left: 0;
                    width: 100%;
                    height: 100%;
                    background: rgba(0,0,0,0.7);
                    z-index: 999999;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                }
                #batch-tool-config-modal .modal-content {
                    background: #fff;
                    border-radius: 12px;
                    padding: 24px;
                    width: 400px;
                    max-width: 90%;
                }
                #batch-tool-config-modal h2 {
                    margin: 0 0 20px 0;
                    font-size: 18px;
                    color: #333;
                }
                #batch-tool-config-modal .form-group {
                    margin-bottom: 16px;
                    position: relative;
                }
                #batch-tool-config-modal label {
                    display: block;
                    margin-bottom: 6px;
                    font-size: 13px;
                    color: #666;
                }
                #batch-tool-config-modal .input-wrapper {
                    position: relative;
                    display: flex;
                    align-items: center;
                }
                #batch-tool-config-modal input {
                    width: 100%;
                    padding: 10px 40px 10px 12px;
                    border: 1px solid #ddd;
                    border-radius: 6px;
                    font-size: 14px;
                    box-sizing: border-box;
                }
                #batch-tool-config-modal input:focus {
                    outline: none;
                    border-color: #1d9bf0;
                }
                #batch-tool-config-modal .toggle-password {
                    position: absolute;
                    right: 10px;
                    background: none;
                    border: none;
                    cursor: pointer;
                    font-size: 18px;
                    color: #666;
                    padding: 4px;
                    line-height: 1;
                }
                #batch-tool-config-modal .toggle-password:hover {
                    color: #333;
                }
                #batch-tool-config-modal .btn-row {
                    display: flex;
                    gap: 10px;
                    margin-top: 20px;
                }
                #batch-tool-config-modal .btn-row button {
                    flex: 1;
                    padding: 12px 16px;
                    border: none;
                    border-radius: 6px;
                    cursor: pointer;
                    font-size: 14px;
                    transition: opacity 0.2s;
                }
                #batch-tool-config-modal button:hover {
                    opacity: 0.9;
                }
                #batch-tool-config-modal .close-modal {
                    position: absolute;
                    top: 15px;
                    right: 15px;
                    background: none;
                    border: none;
                    font-size: 24px;
                    cursor: pointer;
                    color: #666;
                    width: auto;
                    margin: 0;
                    line-height: 1;
                }
                #batch-tool-config-modal .close-modal:hover {
                    color: #333;
                }
                #batch-tool-config-modal .btn-save, #batch-tool-config-modal .btn-test {
                    background: #1d9bf0;
                    color: #fff;
                }
                #batch-tool-config-modal .status {
                    margin-top: 12px;
                    padding: 10px;
                    border-radius: 6px;
                    font-size: 13px;
                    display: none;
                }
                #batch-tool-config-modal .status.success {
                    display: block;
                    background: #d4edda;
                    color: #155724;
                }
                #batch-tool-config-modal .status.error {
                    display: block;
                    background: #f8d7da;
                    color: #721c24;
                }
                #batch-tool-config-modal .close-modal {
                    position: absolute;
                    top: 15px;
                    right: 15px;
                    background: none;
                    border: none;
                    font-size: 20px;
                    cursor: pointer;
                    color: #666;
                }
            </style>
            <div class="modal-content" style="position: relative;">
                <button class="close-modal" id="config-cancel">×</button>
                <h2>⚙️ Aria2 配置</h2>
                <div class="form-group">
                    <label>RPC 地址</label>
                    <input type="text" id="aria2-rpc-url" value="${config.rpcUrl}" placeholder="http://10.0.0.1:6800/jsonrpc">
                </div>
                <div class="form-group">
                    <label>RPC 密钥</label>
                    <div class="input-wrapper">
                        <input type="password" id="aria2-rpc-secret" value="${config.rpcSecret}" placeholder="输入密钥">
                        <button type="button" class="toggle-password" id="toggle-secret">🙈</button>
                    </div>
                </div>
                <div class="form-group">
                    <label>下载目录</label>
                    <input type="text" id="aria2-download-path" value="${config.downloadPath}" placeholder="/mnt/sda1/download/X">
                </div>
                <div class="btn-row">
                    <button class="btn-test" id="config-test">🔌 测试连接</button>
                    <button class="btn-save" id="config-save">💾 保存</button>
                </div>
                <div class="status" id="config-status"></div>
            </div>
        `;

        document.body.appendChild(modal);

        // 测试连接
        document.getElementById('config-test').addEventListener('click', async () => {
            const statusEl = document.getElementById('config-status');
            const rpcUrl = document.getElementById('aria2-rpc-url').value;
            const rpcSecret = document.getElementById('aria2-rpc-secret').value;

            // 临时保存用于测试
            GM_setValue('aria2_rpcUrl', rpcUrl);
            GM_setValue('aria2_rpcSecret', rpcSecret);

            statusEl.textContent = '🔄 正在测试连接...';
            statusEl.className = 'status';

            const result = await testAria2Connection();

            if (result.success) {
                statusEl.textContent = `✅ 连接成功！Aria2版本: ${result.version}`;
                statusEl.className = 'status success';
            } else {
                statusEl.textContent = `❌ 连接失败: ${result.error}`;
                statusEl.className = 'status error';
            }
        });

        // 保存配置
        document.getElementById('config-save').addEventListener('click', () => {
            const config = {
                rpcUrl: document.getElementById('aria2-rpc-url').value,
                rpcSecret: document.getElementById('aria2-rpc-secret').value,
                downloadPath: document.getElementById('aria2-download-path').value
            };
            saveConfig(config);
            document.getElementById('batch-tool-config-modal').remove();
            showResult('✅ 配置已保存！');
        });

        // 取消
        document.getElementById('config-cancel').addEventListener('click', () => {
            document.getElementById('batch-tool-config-modal').remove();
        });

        // 切换密码显示/隐藏
        document.getElementById('toggle-secret').addEventListener('click', () => {
            const input = document.getElementById('aria2-rpc-secret');
            const btn = document.getElementById('toggle-secret');
            if (input.type === 'password') {
                // 当前隐藏密码，点击后显示
                input.type = 'text';
                btn.textContent = '👁️';
            } else {
                // 当前显示密码，点击后隐藏
                input.type = 'password';
                btn.textContent = '🙈';
            }
        });
    }

    // ==================== 控制面板 ====================
    function createControlPanel() {
        if (document.getElementById('batch-tool-panel')) return;

        const panel = document.createElement('div');
        panel.id = 'batch-tool-panel';
        panel.innerHTML = `
            <style>
                #batch-tool-panel {
                    position: fixed;
                    top: 100px;
                    right: 20px;
                    z-index: 99998;
                    background: #fff;
                    border: 1px solid #ccc;
                    border-radius: 8px;
                    padding: 12px;
                    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                    min-width: 280px;
                }
                #batch-tool-panel h3 {
                    margin: 0 0 12px 0;
                    font-size: 14px;
                    color: #333;
                    border-bottom: 1px solid #eee;
                    padding-bottom: 8px;
                }
                #batch-tool-panel button {
                    display: block;
                    width: 100%;
                    margin-bottom: 8px;
                    padding: 8px 12px;
                    border: none;
                    border-radius: 4px;
                    cursor: pointer;
                    font-size: 13px;
                    transition: background 0.2s;
                }
                #batch-tool-panel button:hover {
                    opacity: 0.9;
                }
                .btn-like { background: #e0245e; color: #fff; }
                .btn-bookmark { background: #1d9bf0; color: #fff; }
                .btn-retweet { background: #00ba7c; color: #fff; }
                .btn-links { background: #657786; color: #fff; }
                .btn-download { background: #8b5cf6; color: #fff; }
                .btn-copy { background: #1d9bf0; color: #fff; }
                .btn-scroll { background: #ffad1f; color: #000; }
                .btn-clear { background: #657786; color: #fff; }
                .btn-config { background: #333; color: #fff; }
                #batch-tool-panel .result {
                    margin-top: 10px;
                    padding: 8px;
                    background: #000;
                    border-radius: 4px;
                    font-size: 12px;
                    max-height: 200px;
                    overflow-y: auto;
                    word-break: break-all;
                    white-space: pre-wrap;
                    color: #fff;
                }
                #batch-tool-panel .result a {
                    color: #1d9bf0;
                    text-decoration: none;
                }
                #batch-tool-panel .result a:hover {
                    text-decoration: underline;
                }
                #batch-tool-panel .close-btn {
                    position: absolute;
                    top: 8px;
                    right: 8px;
                    background: none;
                    border: none;
                    font-size: 18px;
                    cursor: pointer;
                    color: #657786;
                    width: auto;
                    margin: 0;
                    z-index: 100000;
                    padding: 4px 8px;
                    pointer-events: auto;
                }
                #batch-tool-panel .close-btn:hover {
                    color: #333;
                    background: #eee;
                    border-radius: 4px;
                }
                #batch-tool-panel h3 {
                    padding-right: 30px;
                }
                .btn-row {
                    display: flex;
                    gap: 5px;
                }
                .btn-row button {
                    flex: 1;
                    margin-bottom: 5px;
                }
            </style>
            <button class="close-btn" id="panel-close-btn">×</button>
            <h3>X 批量工具</h3>
            <button class="btn-like" id="batch-like">❤️ 批量点赞</button>
            <button class="btn-bookmark" id="batch-bookmark">🔖 批量收藏</button>
            <button class="btn-retweet" id="batch-retweet">🔄 批量转帖</button>
            <button class="btn-scroll" id="batch-scroll">⬇️ 滚动加载更多</button>
            <div style="display: flex; gap: 5px; margin-bottom: 8px;">
                <button class="btn-links" id="batch-links" style="margin-bottom: 0; flex: 1;">🔗 获取分享链接</button>
                <input type="number" id="batch-limit" value="20" min="1" title="最大获取数量" style="width: 50px; text-align: center; border: 1px solid #ccc; border-radius: 4px;">
            </div>
            <button class="btn-download" id="batch-download">⬇️ 解析下载媒体</button>
            <button class="btn-config" id="batch-config">⚙️ Aria2 配置</button>
            <div class="btn-row">
                <button class="btn-copy" id="batch-copy">📋 复制链接</button>
                <button class="btn-clear" id="batch-clear">🗑️ 清空数据</button>
            </div>


            <div class="result" id="batch-result">点击按钮执行操作...</div>
        `;

        document.body.appendChild(panel);

        // 绑定关闭按钮事件
        document.getElementById('panel-close-btn').addEventListener('click', () => {
            panel.remove();
        });

        // 绑定事件
        document.getElementById('batch-like').addEventListener('click', batchLike);
        document.getElementById('batch-bookmark').addEventListener('click', batchBookmark);
        document.getElementById('batch-retweet').addEventListener('click', batchRetweet);
        document.getElementById('batch-links').addEventListener('click', batchGetLinks);
        document.getElementById('batch-download').addEventListener('click', batchDownload);
        document.getElementById('batch-copy').addEventListener('click', copyLinks);
        document.getElementById('batch-clear').addEventListener('click', clearLinks);
        document.getElementById('batch-scroll').addEventListener('click', scrollDown);
        document.getElementById('batch-config').addEventListener('click', createConfigModal);
    }

    // 批量点赞
    function batchLike() {
        const buttons = document.querySelectorAll('[data-testid="like"]');
        let count = 0;
        buttons.forEach(btn => {
            const ariaLabel = buttonAriaLabel(btn);
            const liked = isPressedButton(btn) || hasAnyLabel(ariaLabel, ['喜欢了', 'liked', 'unlike', '取消喜欢']);
            if (!liked) {
                btn.click();
                count++;
            }
        });
        showResult(`❤️ 点赞完成，已处理 ${count} 个帖子`);
    }

    // 批量收藏
    function batchBookmark() {
        const buttons = document.querySelectorAll('[data-testid="bookmark"]');
        let count = 0;
        buttons.forEach(btn => {
            const ariaLabel = buttonAriaLabel(btn);
            const bookmarked = isPressedButton(btn) || hasAnyLabel(ariaLabel, ['已加入书签', 'bookmarked', 'remove bookmark', '移除书签']);
            if (!bookmarked) {
                btn.click();
                count++;
            }
        });
        showResult(`🔖 收藏完成，已处理 ${count} 个帖子`);
    }

    // 批量转帖
    function batchRetweet() {
        const buttons = document.querySelectorAll('[data-testid="retweet"], [data-testid="unretweet"]');
        let count = 0;
        buttons.forEach(btn => {
            const dataTestId = btn.getAttribute('data-testid') || '';
            const ariaLabel = buttonAriaLabel(btn);
            const reposted = dataTestId === 'unretweet' || isPressedButton(btn) || hasAnyLabel(ariaLabel, ['已转推', 'retweeted', 'reposted', 'undo repost', '取消转帖']);
            if (!reposted) {
                btn.click();
                count++;
                setTimeout(() => {
                    const retweetOption = document.querySelector('[data-testid="retweetConfirm"]') ||
                                          Array.from(document.querySelectorAll('[role="menuitem"]')).find(el =>
                                              el.textContent.includes('转推') ||
                                              el.textContent.includes('Retweet')
                                          );
                    if (retweetOption) retweetOption.click();
                }, 300);
            }
        });
        setTimeout(() => showResult(`🔄 转帖完成，已处理 ${count} 个帖子`), 800);
    }

    // 获取分享链接
    async function batchGetLinks() {
        let totalAdded = 0;
        let scrollCount = 0;
        const limitInput = document.getElementById('batch-limit');
        const targetLimit = limitInput ? parseInt(limitInput.value, 10) : 20;
         const maxScrolls = 200; // Safety limit

        async function scrollAndGet() {
            const articles = document.querySelectorAll('article[data-testid="tweet"]');

            articles.forEach((article) => {
                const timeLink = article.querySelector('a[href*="/status/"]');
                if (!timeLink) return;

                const href = timeLink.getAttribute('href');
                const fullUrl = new URL(href, location.origin).toString();
                const postId = extractPostIdFromUrl(fullUrl);
                if (!postId) return;

                if (collectedLinks.has(fullUrl)) return;
                collectedLinks.add(fullUrl);

                let username = '';
                let displayName = '';

                // 获取用户信息区域
                const userElement = article.querySelector('[data-testid="User-Name"]');
                if (userElement) {
                    // 获取显示名称 (第一行文本)
                    const firstLine = userElement.firstChild;
                    if (firstLine) {
                        displayName = firstLine.textContent.trim();
                    }

                    // 获取 Handle (包含 @ 的文本)
                    const handleElement = userElement.textContent.match(/@([a-zA-Z0-9_]+)/);
                    if (handleElement && handleElement[1]) {
                        username = handleElement[1];
                    }
                }

                // 如果没找到 Handle，尝试从链接获取
                if (!username) {
                    // 尝试从时间链接的上级元素获取原创用户
                    if (timeLink && timeLink.parentElement && timeLink.parentElement.parentElement) {
                        // 尝试获取用户名链接
                        const userLink = timeLink.parentElement.parentElement.querySelector('a[href^="/"]');
                        if (userLink) {
                            const href = userLink.getAttribute('href') || '';
                            if (href.match(/^\/[a-zA-Z0-9_]+$/) && !href.includes('status') && !href.includes('photo') && !href.includes('video')) {
                                username = href.substring(1); // 去掉 /
                            }
                        }
                    }
                }

                if (!username || username.length === 0) username = 'unknown';
                if (!displayName) displayName = username; // 如果没有显示名称，使用 Handle 替代

                let content = '';
                const textElements = article.querySelectorAll('[lang]');
                for (const el of textElements) {
                    content = el.textContent.trim();
                    if (content) break;
                }
                if (!content) content = article.textContent.trim();
                content = content.replace(/\s+/g, '');
                content = content.substring(0, 10);

                allLinksData.push({
                    index: allLinksData.length + 1,
                    username: username,
                    displayName: displayName,
                    content: content,
                    postId: postId,
                    url: fullUrl,
                    article: article
                });
                totalAdded++;
            });
        }

        await scrollAndGet();

        const autoScroll = async () => {
            if (allLinksData.length >= targetLimit || scrollCount >= maxScrolls) {
                displayLinks();
                return;
            }

            window.scrollBy(0, 1500);
            scrollCount++;

            showResult(`🔗 正在滚动获取... (已获取 ${allLinksData.length} / ${targetLimit} 个)`);

            await new Promise(resolve => setTimeout(resolve, 1500));
            await scrollAndGet();

            showResult(`🔗 正在滚动获取... (已获取 ${allLinksData.length} / ${targetLimit} 个)`);

            if (allLinksData.length < targetLimit && scrollCount < maxScrolls) {
                autoScroll();
            } else {
                displayLinks();
            }
        };

        showResult(`🔗 正在滚动获取... (已获取 ${allLinksData.length} / ${targetLimit} 个)`);
        autoScroll();
    }

    // 显示链接数据
    function displayLinks() {
        if (allLinksData.length === 0) {
            showResult('❌ 未找到分享链接');
            return;
        }

        const formatText = allLinksData.map(item =>
            `${item.index}|${item.username}|${item.content}|${item.url}`
        ).join('\n');

        const totalCount = allLinksData.length;
        const displayText = formatText.length > 500
            ? formatText.substring(0, 500) + '\n...'
            : formatText;

        showResult(`🔗 共获取 ${totalCount} 条分享链接:\n\n${displayText}\n\n点击"复制链接"一键复制全部`);
    }

    // 解析下载媒体
    // 使用 fxtwitter/vxtwitter API 获取媒体（更可靠）
    async function fetchMediaFromAPI(postId) {
        if (!postId) {
            throw new Error('帖子ID为空');
        }

        // 先尝试 fxtwitter
        let url = `https://api.fxtwitter.com/status/${postId}`;

        const requestOnce = async (apiUrl, timeoutMs = 8000) => {
            return new Promise((resolve) => {
                GM_xmlhttpRequest({
                    url: apiUrl,
                    method: 'GET',
                    timeout: timeoutMs,
                    ontimeout: () => resolve({ success: false, error: '请求超时' }),
                    onabort: () => resolve({ success: false, error: '请求中断' }),
                    onload: (res) => {
                        if (res.status >= 200 && res.status < 300) {
                            try {
                                const data = JSON.parse(res.response);
                                resolve({ success: true, data: data, api: 'fxtwitter' });
                            } catch(e) {
                                resolve({ success: false, error: '解析失败: ' + e.message });
                            }
                        } else {
                            resolve({ success: false, error: `HTTP ${res.status}` });
                        }
                    },
                    onerror: (err) => resolve({ success: false, error: `请求失败: ${err.error || err.statusText || '网络错误'}` })
                });
            });
        };

        const tryFetch = async (apiUrl, retries = 2) => {
            let lastError = '请求失败';
            for (let i = 0; i <= retries; i++) {
                const result = await requestOnce(apiUrl);
                if (result.success) return result;
                lastError = result.error || lastError;
                if (i < retries) {
                    await new Promise(resolve => setTimeout(resolve, 500 * (i + 1)));
                }
            }
            return { success: false, error: lastError };
        };

        let result = await tryFetch(url);

        // 如果 fxtwitter 失败，尝试 vxtwitter
        if (!result.success) {
            url = `https://api.vxtwitter.com/Twitter/status/${postId}`;
            result = await tryFetch(url);
        }

        if (!result.success) {
            throw new Error(result.error);
        }

        const data = result.data;

        // 解析 fxtwitter 格式
        let mediaURLs = [];
        let userName = '';
        let screenName = '';

        const tweet = data.tweet || data;

        if (tweet) {
            // fxtwitter 格式
            const author = tweet.author || {};
            userName = author.name || '';
            screenName = author.screen_name || '';

            const media = tweet.media || {};
            const mediaAll = media.all || [];
            const videos = media.videos || [];

            // 统一处理
            // fxtwitter 的 media.all 包含了所有媒体的元数据（包括视频缩略图）
            // 如果是视频，需要在 media.videos 中找对应的 mp4 链接

            // 1. 遍历 media.all，保留顺序
            // 2. 如果是 photo，直接用
            // 3. 如果是 video，从 videos 数组中取（按视频出现的顺序）

            let videoIndex = 0;
            for (const m of mediaAll) {
                if (m.type === 'photo') {
                    mediaURLs.push({
                        type: 'photo',
                        url: m.url,
                        width: m.width,
                        height: m.height
                    });
                } else if (m.type === 'video' || m.type === 'animated_gif') {
                     let videoUrl = '';
                     if (videos[videoIndex]) {
                         const variants = videos[videoIndex].variants || [];
                         const mp4s = variants.filter(v => v.content_type === 'video/mp4');
                         if (mp4s.length > 0) {
                             // 按码率降序
                             mp4s.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
                             videoUrl = mp4s[0].url;
                         } else {
                             // 可能是 gif，直接取 url
                             videoUrl = videos[videoIndex].url;
                         }
                         videoIndex++;
                     }

                     if (videoUrl) {
                         mediaURLs.push({
                             type: 'video',
                             url: videoUrl,
                            thumb: m.preview_image_url || m.cover || m.url, // 缩略图
                            width: m.width,
                             height: m.height,
                             duration: m.duration
                         });
                     }
                }
            }

            // 如果 mediaURLs 为空，但 videos 不为空（异常情况），兜底
            if (mediaURLs.length === 0 && videos.length > 0) {
                 const variants = videos[0].variants || [];
                 const mp4s = variants.filter(v => v.content_type === 'video/mp4');
                 if (mp4s.length > 0) {
                     mp4s.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
                     mediaURLs.push({ type: 'video', url: mp4s[0].url });
                 }
            }

        } else {
            // vxtwitter 格式 fallback
            const mediaExtended = data.media_extended || [];
            userName = data.user_name || '';
            screenName = data.user_screen_name || '';

            for (const m of mediaExtended) {
                if (m.type === 'photo' && m.url) {
                    mediaURLs.push({
                        type: 'photo',
                        url: m.url,
                        width: m.width,
                        height: m.height
                    });
                } else if ((m.type === 'video' || m.type === 'gif') && m.url) {
                    mediaURLs.push({
                        type: 'video',
                        url: m.url,
                        thumb: m.thumbnail_url || m.image_url,
                        width: m.width,
                        height: m.height,
                        duration: m.duration
                    });
                }
            }
        }

        const username = screenName || userName || 'unknown';

        return { mediaURLs, username };
    }

    // 从页面直接获取媒体URL
    function getMediaFromPageElement(article) {
        const mediaURLs = [];

        // 获取图片
        const images = article.querySelectorAll('img[src*="pbs.twimg.com/media/"]');
        images.forEach(img => {
            let src = img.src;
            // 获取原始尺寸
            // 页面上的 img 可能是缩略图，我们尝试获取原始尺寸信息
            // 页面 DOM 中通常没有直接的原始宽高信息，除非解析 style
            // 但我们可以获取当前显示的宽高作为参考? 不，没意义
            // 我们可以尝试解析 url 中的 name=xxx

            // 获取高清图
            if (src.includes('?format=')) {
                src = src.split('?')[0] + '?format=jpg&name=large'; // 使用 large 而不是 orig 以避免过大? 不，用户通常想要原图
                // 这里的 name=4096x4096 是之前代码用的，可以保留
                src = src.split('?')[0] + '?format=jpg&name=orig';
            } else if (src.includes('name=')) {
                src = src.replace(/name=\w+/, 'name=orig');
            }

            if (!mediaURLs.find(m => m.url === src)) {
                // 页面解析无法准确获取原始分辨率，设为 null
                mediaURLs.push({ type: 'photo', url: src, width: null, height: null });
            }
        });

        // 尝试获取视频（页面通常只有 poster，很难直接拿到 mp4 链接，除非拦截网络请求）
        // 这里的 getMediaFromPageElement 主要作为图片兜底

        return mediaURLs;
    }

    // 解析单个帖子
    async function parseSinglePost(item) {
        const postId = item.postId || extractPostIdFromUrl(item.url);
        if (!postId) return { success: false, error: '无效的ID' };

        let mediaURLs = [];
        let finalUsername = item.username;

        try {
            // 1. API 解析
            const apiResult = await fetchMediaFromAPI(postId);
            if (apiResult.mediaURLs && apiResult.mediaURLs.length > 0) {
                mediaURLs = apiResult.mediaURLs;
                finalUsername = apiResult.username || item.username;
            }
        } catch (e) {
            // console.warn('API解析失败', e);
        }

        // 2. 页面元素兜底
        if (mediaURLs.length === 0 && item.article) {
             const pageMedia = getMediaFromPageElement(item.article);
             if (pageMedia.length > 0) {
                 mediaURLs = pageMedia;
             }
        }

        if (mediaURLs.length > 0) {
            return { success: true, media: mediaURLs, username: finalUsername };
        } else {
            return { success: false, error: '未找到媒体' };
        }
    }

    // 预览结果存储
    let parsedResults = [];

    // 创建预览窗口
    function createPreviewModal() {
        if (document.getElementById('batch-preview-modal')) return;

        parsedResults = new Array(allLinksData.length).fill(null);

        const modal = document.createElement('div');
        modal.id = 'batch-preview-modal';
        modal.innerHTML = `
            <style>
                #batch-preview-modal {
                    position: fixed;
                    top: 0;
                    left: 0;
                    width: 100%;
                    height: 100%;
                    background: rgba(0,0,0,0.6);
                    z-index: 999999;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                    backdrop-filter: blur(2px);
                }
                .preview-content {
                    background: #fff;
                    width: 900px;
                    max-width: 95%;
                    height: 85%;
                    border-radius: 16px;
                    display: flex;
                    flex-direction: column;
                    overflow: hidden;
                    box-shadow: 0 20px 40px rgba(0,0,0,0.2);
                    animation: modalFadeIn 0.3s ease;
                }
                @keyframes modalFadeIn {
                    from { opacity: 0; transform: translateY(20px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                .preview-header {
                    padding: 16px 24px;
                    border-bottom: 1px solid #eff3f4;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    background: #fff;
                }
                .preview-header h3 {
                    font-size: 18px;
                    font-weight: 700;
                    color: #0f1419;
                    display: flex;
                    align-items: center;
                }
                .preview-body {
                    flex: 1;
                    overflow-y: auto;
                    padding: 0;
                    background: #fff;
                }
                .preview-footer {
                    padding: 16px 24px;
                    border-top: 1px solid #eff3f4;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    background: #fff;
                }
                .preview-table {
                    width: 100%;
                    border-collapse: collapse;
                    font-size: 14px;
                }
                .preview-table th, .preview-table td {
                    padding: 12px 16px;
                    border-bottom: 1px solid #eff3f4;
                    text-align: left;
                    vertical-align: middle;
                    color: #0f1419;
                }
                .preview-table th {
                    background: #f7f9f9;
                    position: sticky;
                    top: 0;
                    z-index: 10;
                    font-weight: 600;
                    color: #536471;
                    font-size: 13px;
                }
                .preview-table tr:hover {
                    background-color: #f7f9f9;
                }
                .media-preview {
                    display: flex;
                    gap: 12px;
                    flex-wrap: wrap;
                }
                .media-item {
                    display: flex;
                    flex-direction: column;
                    gap: 4px;
                    width: 80px;
                }
                .thumb-wrapper {
                    position: relative;
                    width: 80px;
                    height: 80px;
                    border-radius: 8px;
                    overflow: hidden;
                    border: 1px solid #cfd9de;
                    cursor: pointer;
                }
                .media-thumb {
                    width: 100%;
                    height: 100%;
                    object-fit: cover;
                    transition: transform 0.2s;
                }
                .thumb-wrapper:hover .media-thumb {
                    transform: scale(1.05);
                }
                .play-overlay {
                    position: absolute;
                    top: 0;
                    left: 0;
                    width: 100%;
                    height: 100%;
                    background: rgba(0,0,0,0.3);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    color: white;
                    font-size: 24px;
                    pointer-events: none;
                }
                .media-info {
                    font-size: 10px;
                    color: #536471;
                    text-align: center;
                    word-break: break-all;
                    line-height: 1.2;
                    font-family: monospace;
                    margin-top: 2px;
                }
                .stats-container {
                    display: flex;
                    flex-direction: column;
                    gap: 6px;
                    justify-content: center;
                }
                .stat-item {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    font-size: 14px;
                    font-weight: 600;
                    color: #536471;
                }
                .stat-icon {
                    font-size: 24px;
                    width: 32px;
                    text-align: center;
                }
                .stat-num {
                    font-size: 18px;
                    color: #0f1419;
                    font-weight: 700;
                }
                .btn-action {
                    padding: 6px 12px;
                    border-radius: 9999px;
                    border: 1px solid #cfd9de;
                    cursor: pointer;
                    font-size: 12px;
                    font-weight: 600;
                    background: #fff;
                    color: #0f1419;
                    transition: all 0.2s;
                    display: inline-flex;
                    align-items: center;
                    gap: 4px;
                    margin-right: 4px;
                    text-decoration: none;
                    margin-bottom: 4px;
                }
                .btn-action:hover { background: #eff3f4; }
                .btn-retry { color: #536471; }
                .btn-open { color: #1d9bf0; border-color: #1d9bf0; }
                .btn-open:hover { background: #e8f5fd; }

                .btn-download-start {
                    background: #1d9bf0;
                    color: white;
                    padding: 10px 24px;
                    font-size: 15px;
                    border: none;
                    border-radius: 9999px;
                    cursor: pointer;
                    font-weight: 700;
                    transition: background 0.2s;
                    box-shadow: 0 4px 12px rgba(29, 155, 240, 0.2);
                }
                .btn-download-start:hover { background: #1a8cd8; }
                .btn-download-start:disabled { opacity: 0.6; cursor: not-allowed; box-shadow: none; }

                .status-badge {
                    padding: 4px 8px;
                    border-radius: 4px;
                    font-size: 12px;
                    font-weight: 500;
                }
                .status-success { background: #d4edda; color: #155724; }
                .status-fail { background: #f8d7da; color: #721c24; }
                .status-pending { background: #fff3cd; color: #856404; }

                .user-cell {
                    display: flex;
                    flex-direction: column;
                }
                .user-name {
                    font-weight: 700;
                    color: #0f1419;
                    margin-bottom: 2px;
                }
                .user-handle {
                    color: #536471;
                    font-size: 13px;
                }
            </style>
            <div class="preview-content">
                <div class="preview-header">
                    <h3>📦 媒体解析预览 <span id="preview-progress" style="font-size:14px; color:#536471; margin-left:12px; font-weight:normal">等待开始...</span></h3>
                    <button id="close-preview" style="background:none;border:none;font-size:24px;cursor:pointer;color:#536471;padding:4px;border-radius:50%;width:36px;height:36px;display:flex;align-items:center;justify-content:center;transition:background 0.2s">×</button>
                </div>
                <div class="preview-body">
                    <table class="preview-table">
                        <thead>
                            <tr>
                                <th width="40"><input type="checkbox" id="select-all-preview" style="cursor:pointer"></th>
                                <th width="50">#</th>
                                <th width="160">发布者</th>
                                <th width="80">状态</th>
                                <th width="90">统计</th>
                                <th>预览 (分辨率)</th>
                                <th width="120">操作</th>
                            </tr>
                        </thead>
                        <tbody id="preview-list">
                            <!-- Rows -->
                        </tbody>
                    </table>
                </div>
                <div class="preview-footer">
                    <div style="color:#536471;font-size:14px">已选: <span id="selected-count" style="font-weight:700;color:#1d9bf0;font-size:16px">0</span> 项</div>
                    <div>
                        <button class="btn-download-start" id="start-download-btn">⬇️ 下载选中项</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        // Close button hover effect
        document.getElementById('close-preview').onmouseenter = (e) => e.target.style.background = '#eff3f4';
        document.getElementById('close-preview').onmouseleave = (e) => e.target.style.background = 'none';

        const list = document.getElementById('preview-list');

        // Render initial rows
        allLinksData.forEach((item, index) => {
            const tr = document.createElement('tr');
            tr.id = `preview-row-${index}`;
            tr.innerHTML = `
                <td><input type="checkbox" class="item-checkbox" data-index="${index}" disabled style="cursor:pointer"></td>
                <td style="color:#536471">${index + 1}</td>
                <td>
                    <div class="user-cell">
                        <div class="user-name" title="${item.displayName}">${item.displayName || item.username}</div>
                        <div class="user-handle">@${item.username}</div>
                    </div>
                </td>
                <td class="status-cell">
                    <span class="status-badge status-pending">等待...</span>
                </td>
                <td class="stats-cell"></td>
                <td class="preview-cell"></td>
                <td>
                    <a href="${item.url}" target="_blank" class="btn-action btn-open" title="在新窗口打开帖子">↗️ 打开</a>
                    <button class="btn-action btn-retry" data-index="${index}" title="重新解析">🔄 重试</button>
                </td>
            `;
            list.appendChild(tr);
        });

        // Event Listeners
        document.getElementById('close-preview').onclick = () => modal.remove();

        const updateSelectedCount = () => {
            const checked = document.querySelectorAll('.item-checkbox:checked').length;
            document.getElementById('selected-count').textContent = checked;
        };

        document.getElementById('select-all-preview').onchange = (e) => {
            const checked = e.target.checked;
            document.querySelectorAll('.item-checkbox:not(:disabled)').forEach(cb => {
                cb.checked = checked;
            });
            updateSelectedCount();
        };

        list.addEventListener('change', (e) => {
            if (e.target.classList.contains('item-checkbox')) updateSelectedCount();
        });

        list.addEventListener('click', async (e) => {
            // 处理重试按钮
            if (e.target.classList.contains('btn-retry')) {
                const index = e.target.getAttribute('data-index');
                await parseRow(index, true);
            }
            // 处理图片预览点击（如果需要自定义预览逻辑，否则默认 a 标签打开）
        });

        document.getElementById('start-download-btn').onclick = async () => {
            const checkedBoxes = document.querySelectorAll('.item-checkbox:checked');
            if (checkedBoxes.length === 0) {
                alert('请先选择要下载的帖子');
                return;
            }

            // Test connection first
            const btn = document.getElementById('start-download-btn');
            const originalText = btn.textContent;
            btn.textContent = '测试连接...';
            btn.disabled = true;

            const testResult = await testAria2Connection();
            if (!testResult.success) {
                alert(`Aria2连接失败: ${testResult.error}`);
                btn.textContent = originalText;
                btn.disabled = false;
                return;
            }

            let count = 0;
            btn.textContent = '正在发送...';

            for (const cb of checkedBoxes) {
                const index = cb.getAttribute('data-index');
                const result = parsedResults[index];
                if (result && result.success) {
                     const filenameElements = { userId: result.username, postId: allLinksData[index].postId };
                     for (let j = 0; j < result.media.length; j++) {
                        const media = result.media[j];
                        const mediaInfo = getMediaInfo(media.url);
                        const filename = generateFilename(filenameElements, mediaInfo.typeLabel, j + 1, mediaInfo.ext);
                        await addToAria2(media.url, filename, filenameElements.userId);
                     }
                     count++;
                }
            }

            alert(`已发送 ${count} 个帖子的下载任务到 Aria2`);
            modal.remove();
            showResult(`✅ 已发送 ${count} 个任务到 Aria2`);
        };

        // Start Auto Parsing
        startBatchParsing();
    }

    // 获取文件大小
    function getFileSize(url) {
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                url: url,
                method: 'HEAD',
                timeout: 5000,
                onload: (res) => {
                    if (res.status >= 200 && res.status < 300) {
                        const size = res.responseHeaders.match(/content-length:\s*(\d+)/i);
                        if (size && size[1]) {
                            const sizeNum = parseInt(size[1], 10);
                            // Always convert to MB as requested
                            const sizeMB = (sizeNum / (1024 * 1024)).toFixed(2);
                            resolve(sizeMB + ' MB');
                        } else {
                            resolve('');
                        }
                    } else {
                        resolve('');
                    }
                },
                onerror: () => resolve(''),
                ontimeout: () => resolve('')
            });
        });
    }
// 统一媒体预览模态框（支持图片和视频）
    function createMediaModal() {
        if (document.getElementById('media-preview-modal')) return;

        const modal = document.createElement('div');
        modal.id = 'media-preview-modal';
        modal.style.cssText = `
            display: none;
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.95);
            z-index: 2147483647;
            align-items: center;
            justify-content: center;
            backdrop-filter: blur(5px);
        `;

        // 容器
        const container = document.createElement('div');
        container.style.cssText = `
            position: relative;
            max-width: 95vw;
            max-height: 95vh;
            display: flex;
            align-items: center;
            justify-content: center;
        `;

        // 关闭按钮
        const closeBtn = document.createElement('button');
        closeBtn.innerHTML = '✕';
        closeBtn.style.cssText = `
            position: absolute;
            top: 20px;
            right: 20px;
            z-index: 20;
            background: rgba(255,255,255,0.2);
            color: white;
            border: none;
            border-radius: 50%;
            width: 40px;
            height: 40px;
            cursor: pointer;
            font-size: 20px;
            display: flex;
            align-items: center;
            justify-content: center;
            transition: background 0.2s;
        `;
        closeBtn.onmouseover = () => closeBtn.style.background = 'rgba(255,255,255,0.4)';
        closeBtn.onmouseout = () => closeBtn.style.background = 'rgba(255,255,255,0.2)';

        // 媒体容器
        const mediaContainer = document.createElement('div');
        mediaContainer.id = 'preview-media-container';
        mediaContainer.style.cssText = `
            width: 100%;
            height: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
        `;

        // 点击背景关闭
        modal.onclick = (e) => {
            if (e.target === modal || e.target === container) {
                closeMediaModal();
            }
        };

        closeBtn.onclick = closeMediaModal;

        modal.appendChild(closeBtn);
        modal.appendChild(container);
        container.appendChild(mediaContainer);
        document.body.appendChild(modal);
    }

    function openMediaModal(type, url) {
        createMediaModal();
        const modal = document.getElementById('media-preview-modal');
        const container = document.getElementById('preview-media-container');

        if (modal && container) {
            container.innerHTML = ''; // 清空之前的内容

            if (type === 'video') {
                const video = document.createElement('video');
                video.controls = true;
                video.autoplay = true;
                video.src = url;
                video.style.cssText = `
                    max-width: 90vw;
                    max-height: 90vh;
                    box-shadow: 0 0 30px rgba(0,0,0,0.5);
                `;
                container.appendChild(video);
                // 尝试自动播放
                video.play().catch(e => console.warn('Autoplay prevented:', e));
            } else {
                const img = document.createElement('img');
                img.src = url;
                img.style.cssText = `
                    max-width: 90vw;
                    max-height: 90vh;
                    object-fit: contain;
                    box-shadow: 0 0 30px rgba(0,0,0,0.5);
                `;
                container.appendChild(img);
            }

            modal.style.display = 'flex';
        }
    }

    function closeMediaModal() {
        const modal = document.getElementById('media-preview-modal');
        const container = document.getElementById('preview-media-container');
        if (modal && container) {
            container.innerHTML = ''; // 清空内容以停止播放
            modal.style.display = 'none';
        }
    }

    // 解析单行数据
    async function parseRow(index, isRetry = false) {
        const item = allLinksData[index];
        const row = document.getElementById(`preview-row-${index}`);
        if (!row) return false;

        const statusCell = row.querySelector('.status-cell');
        const previewCell = row.querySelector('.preview-cell');
        const statsCell = row.querySelector('.stats-cell');
        const checkbox = row.querySelector('.item-checkbox');

        if (isRetry) statusCell.innerHTML = '<span class="status-badge status-pending">解析中...</span>';

        const result = await parseSinglePost(item);
        parsedResults[index] = result;

        if (result.success) {
            const imgCount = result.media.filter(m => m.type === 'photo').length;
            const vidCount = result.media.filter(m => m.type === 'video').length;

            statusCell.innerHTML = `<span class="status-badge status-success">成功</span>`;

            // 渲染统计
            statsCell.innerHTML = `
                <div class="stats-container">
                    <div class="stat-item" title="图片数量">
                        <span class="stat-icon">📷</span>
                        <span class="stat-num">${imgCount}</span>
                    </div>
                    <div class="stat-item" title="视频数量">
                        <span class="stat-icon">🎬</span>
                        <span class="stat-num">${vidCount}</span>
                    </div>
                </div>
            `;

            const mediaPromises = result.media.map(async (m) => {
                const width = m.width || '?';
                const height = m.height || '?';
                let resolution = (m.width && m.height) ? `${width}x${height}` : '';

                // Get size
                let sizeStr = '';
                if (m.url) {
                    sizeStr = await getFileSize(m.url);
                }
                if (sizeStr) {
                    resolution += (resolution ? `<br>${sizeStr}` : sizeStr);
                }

                if (m.type === 'photo') {
                    return `
                    <div class="media-item">
                        <div class="thumb-wrapper image-preview-btn" data-url="${m.url}" title="点击查看原图" style="cursor:pointer">
                            <img src="${m.url}" class="media-thumb">
                        </div>
                        <div class="media-info">${resolution}</div>
                    </div>`;
                } else {
                    // Video
                    let thumbUrl = m.thumb || '';
                    if (thumbUrl.endsWith('.mp4')) thumbUrl = '';

                    const placeholder = `<div style="width:100%;height:100%;background:#000;display:flex;align-items:center;justify-content:center;position:absolute;top:0;left:0;color:#fff;font-size:24px;">🎬</div>`;

                    const imgTag = thumbUrl
                        ? `<img src="${thumbUrl}" class="media-thumb" style="position:relative;z-index:2;">`
                        : '';

                    return `
                    <div class="media-item">
                        <div class="thumb-wrapper video-preview-btn" data-url="${m.url}" title="点击播放视频" style="position:relative;">
                            ${placeholder}
                            ${imgTag}
                            <div class="play-overlay" style="z-index:3;">▶</div>
                        </div>
                        <div class="media-info">${resolution}</div>
                    </div>`;
                }
            });

            const mediaHtmls = await Promise.all(mediaPromises);
            const thumbs = mediaHtmls.join('');
            previewCell.innerHTML = `<div class="media-preview">${thumbs}</div>`;

            // 处理图片加载错误
            previewCell.querySelectorAll('.video-preview-btn img.media-thumb').forEach(img => {
                img.onerror = () => {
                    img.style.display = 'none';
                };
            });

            // 绑定视频点击事件
            previewCell.querySelectorAll('.video-preview-btn').forEach(btn => {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    openMediaModal('video', btn.dataset.url);
                };
            });

            // 绑定图片点击事件
            previewCell.querySelectorAll('.image-preview-btn').forEach(btn => {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    openMediaModal('photo', btn.dataset.url);
                };
            });

            checkbox.disabled = false;
            if (!isRetry) {
                checkbox.checked = true;
            }
        } else {
            statusCell.innerHTML = `<span class="status-badge status-fail">失败</span><div style="font-size:10px;color:red;margin-top:2px">${result.error}</div>`;
            statsCell.innerHTML = '';
            previewCell.innerHTML = '';
            checkbox.disabled = true;
            checkbox.checked = false;
        }

        // Update counts
        const checked = document.querySelectorAll('.item-checkbox:checked').length;
        const countEl = document.getElementById('selected-count');
        if (countEl) countEl.textContent = checked;

        return result.success;
    }

    async function startBatchParsing() {
        let successCount = 0;
        const progressEl = document.getElementById('preview-progress');

        for (let i = 0; i < allLinksData.length; i++) {
            // Check if modal is still open
            if (!document.getElementById('batch-preview-modal')) break;

            if (progressEl) progressEl.textContent = `正在解析 ${i+1}/${allLinksData.length}...`;

            const success = await parseRow(i);
            if (success) successCount++;

            // Rate limit
            await new Promise(r => setTimeout(r, 300));
        }

        if (document.getElementById('batch-preview-modal') && progressEl) {
             progressEl.textContent = `完成！成功解析 ${successCount} 个`;
        }
    }

    async function batchDownload() {
        if (allLinksData.length === 0) {
            showResult('❌ 请先点击"获取分享链接"获取帖子数据');
            return;
        }
        createPreviewModal();
    }

    // 复制链接
    function copyLinks() {
        if (allLinksData.length === 0) {
            showResult('❌ 没有可复制的链接，请先获取链接');
            return;
        }

        const formatText = allLinksData.map(item =>
            `${item.index}|${item.username}|${item.content}|${item.url}`
        ).join('\n');

        navigator.clipboard.writeText(formatText).then(() => {
            showResult(`✅ 已复制 ${allLinksData.length} 条链接到剪贴板！`);
        }).catch(() => {
            const textarea = document.createElement('textarea');
            textarea.value = formatText;
            document.body.appendChild(textarea);
            textarea.select();
            document.execCommand('copy');
            document.body.removeChild(textarea);
            showResult(`✅ 已复制 ${allLinksData.length} 条链接到剪贴板！`);
        });
    }

    // 清空数据
    function clearLinks() {
        collectedLinks = new Set();
        allLinksData = [];
        showResult('🗑️ 已清空所有数据');
    }

    // 滚动加载更多
    function scrollDown() {
        window.scrollBy(0, 2000);
        showResult('⬇️ 已向下滚动，正在加载更多帖子...');
        setTimeout(() => {
            const articles = document.querySelectorAll('article[data-testid="tweet"]');
            showResult(`⬇️ 已加载，当前页面共有 ${articles.length} 个帖子`);
        }, 1500);
    }

    // 显示结果
    function showResult(text) {
        const resultDiv = document.getElementById('batch-result');
        if (resultDiv) {
            resultDiv.innerHTML = text;
        }
    }

    // 初始化
    function init() {
        // 创建悬浮唤起按钮
        function createFloatingButton() {
            if (document.getElementById('batch-tool-float-btn')) return;

            const btn = document.createElement('div');
            btn.id = 'batch-tool-float-btn';
            btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="white"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>';
            btn.title = 'X批量工具 - 点击唤起菜单';
            btn.style.cssText = `
                position: fixed;
                top: 200px;
                right: 0;
                width: 36px;
                height: 36px;
                background: #1d9bf0;
                border-radius: 8px 0 0 8px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                z-index: 99997;
                box-shadow: -2px 0 8px rgba(0,0,0,0.3);
                transition: all 0.3s ease;
            `;

            // 贴边功能 - 默认隐藏
            btn.style.right = '-28px';

            // 鼠标悬停时显示
            btn.onmouseenter = () => {
                btn.style.right = '0';
            };

            btn.onclick = () => {
                // 先移除旧面板
                const oldPanel = document.getElementById('batch-tool-panel');
                if (oldPanel) oldPanel.remove();
                createControlPanel();
            };

            document.body.appendChild(btn);
        }

        // 页面加载后显示悬浮按钮
        createFloatingButton();

        let lastUrl = location.href;
        new MutationObserver(() => {
            const url = location.href;
            if (url !== lastUrl) {
                lastUrl = url;
                // 页面切换时移除面板，保留悬浮按钮
                const panel = document.getElementById('batch-tool-panel');
                if (panel) panel.remove();
            }
        }).observe(document.body, { childList: true, subtree: true });
    }

    init();
})();

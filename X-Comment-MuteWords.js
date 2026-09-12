// ==UserScript==
// @name         X/Twitter 评论加入屏蔽词
// @version      1.0.0
// @description  在 X 帖子评论区一键提取评论关键词并加入 X 屏蔽词。支持：单条评论按钮、批量处理最近 10 条评论、噪音容忍拼接（加。微。信 → 加微信）、长串分词 + 组合、已屏蔽词去重、自动跳过翻译评论。
// @description:en  Extract keywords from X post replies and add them to your muted words. Features: per-reply button, one-click batch over the latest 10 replies, noise-tolerant joining, segmentation + combinations, dedupe against existing muted words, and automatic skipping of machine-translated replies.
// @description:zh-CN  在 X 帖子评论区一键提取评论关键词并加入 X 屏蔽词。支持：单条评论按钮、批量处理最近 10 条评论、噪音容忍拼接（加。微。信 → 加微信）、长串分词 + 组合、已屏蔽词去重、自动跳过翻译评论。
// @description:zh-TW  在 X 貼文評論區一鍵提取評論關鍵詞並加入 X 靜音字詞。支援：單條評論按鈕、批次處理最近 10 條評論、噪音容忍拼接（加。微。信 → 加微信）、長串分詞 + 組合、已屏蔽詞去重、自動跳過翻譯評論。
// @namespace    https://github.com/Ingress007/tampermonkey
// @author       ingress007
// @license      MIT
// @match        https://x.com/*
// @match        https://twitter.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=x.com
// @downloadURL  https://raw.githubusercontent.com/Ingress007/tampermonkey/main/X-Comment-MuteWords.js
// @updateURL    https://raw.githubusercontent.com/Ingress007/tampermonkey/main/X-Comment-MuteWords.js
// @grant        GM_xmlhttpRequest
// @connect      x.com
// @connect      twitter.com
// @connect      abs.twimg.com
// @run-at       document-idle
// ==/UserScript==

(function () {
    "use strict";

    // ==== shared helpers (self-contained copy) ============================
    const gmFetch = (infoOrUrl, options = {}) =>
        new Promise((resolve, reject) => {
            const info = typeof infoOrUrl === 'string' ? { url: infoOrUrl } : { ...infoOrUrl };
            info.method = options.method || info.method || 'GET';
            info.headers = options.headers || info.headers || {};
            if (options.body) info.data = options.body;
            info.responseType = options.responseType;
            info.onload = (res) => resolve({
                ok: res.status >= 200 && res.status < 300,
                status: res.status,
                response: res.response,
                json: () => Promise.resolve(res.response),
                text: () => Promise.resolve(
                    typeof res.response === 'string' ? res.response : JSON.stringify(res.response)
                ),
            });
            info.onerror = (error) => reject(new Error(`GM_xmlhttpRequest failed: status=${error.status}`));
            info.onabort = () => reject(new Error('GM_xmlhttpRequest aborted'));
            info.ontimeout = () => reject(new Error('GM_xmlhttpRequest timed out'));
            GM_xmlhttpRequest(info);
        });

    const getCookie = (name) => {
        const cookies = Object.fromEntries(
            document.cookie.split(';').filter((n) => n.includes('='))
                .map((n) => n.split('=').map(decodeURIComponent).map((v) => v.trim()))
        );
        return name ? cookies[name] : cookies;
    };

    const getCurrentLanguage = () => document.documentElement.lang || 'en';

    const createApiHeaders = () => {
        const GUEST_AUTHORIZATION = 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
        const headers = {
            'authorization': GUEST_AUTHORIZATION,
            'x-csrf-token': getCookie('ct0'),
            'x-twitter-client-language': 'en',
            'x-twitter-active-user': 'yes',
            'content-type': 'application/json',
        };
        const guestToken = getCookie('gt');
        if (guestToken) headers['x-guest-token'] = guestToken;
        else headers['x-twitter-auth-type'] = 'OAuth2Session';
        return headers;
    };

    // ==================== Comment Muted-Word Helper ====================
    /**
     * Adds a small button to the top-right corner of every comment (reply) on a
     * post detail page. Clicking it extracts keywords from the comment text
     * (word segmentation + regex cleanup) and lets the user add them to their
     * X muted-words list through the internal API.
     */
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // --- Feature settings -------------------------------------------------
    // X muted words do NOT support regular expressions. Both the tweet and the
    // keyword are tokenized, and a keyword only matches when it equals a token;
    // for CJK the match is whole-token only (muting "京都" does NOT hide
    // "東京都に行く"). See xai-org/x-algorithm:
    //   home-mixer/filters/viewer_muted_keyword_filter.rs
    //   (tests: test_cjk_keyword_whole_token_only, test_punctuation_handling)
    // So the extracted contiguous Chinese runs are added as literal keywords.
    // Letters / digits / emoji / links / @handles are separate tokens and do not
    // stop the match. 'regex' is kept for experimentation only.
    const mutePatternMode = 'literal'; // 'literal' | 'regex'
    // Also pre-check the single words produced by 分词. Default false: a single
    // word rarely matches a CJK token on its own, so it is only offered.
    // 完整句 / 组合句 and dictionary terms are always pre-checked.
    const autoSelectSingleWords = false;
    // How many recent comments are collected for the one-click batch action.
    const batchCommentLimit = 10;
    // Open the batch panel automatically as soon as comments are detected.
    const autoOpenBatchPanel = false;
    // Fallback position used when a reply has NO Grok icon:
    //   'caret' = left of the "···" menu (default), 'start' = leftmost in the row.
    // When a Grok icon exists the button is always placed immediately left of it.
    const muteButtonPosition = 'caret';

    const muteWordCss = `
    .xcm-muteword-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        align-self: center;
        width: 34px;
        height: 34px;
        min-width: 34px;
        border-radius: 9999px;
        color: rgb(83, 100, 113);
        cursor: pointer;
        flex: 0 0 auto;
        transition: background-color 0.2s ease, color 0.2s ease;
    }
    .xcm-muteword-btn:hover { background-color: rgba(29, 155, 240, 0.1); color: rgb(29, 155, 240); }
    .xcm-muteword-btn:active { background-color: rgba(29, 155, 240, 0.2); }
    .xcm-muteword-btn:focus-visible { outline: 2px solid rgb(29, 155, 240); outline-offset: -2px; }
    :root[style*="color-scheme: dark"] .xcm-muteword-btn { color: rgb(113, 118, 123); }

    .xcm-mw-panel {
        position: fixed;
        z-index: 2147483000;
        width: 340px;
        max-width: calc(100vw - 24px);
        max-height: min(70vh, 520px);
        display: flex;
        flex-direction: column;
        background: #fff;
        color: #0f1419;
        border: 1px solid rgba(0, 0, 0, 0.1);
        border-radius: 16px;
        box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans SC", sans-serif;
        overflow: hidden;
    }
    .xcm-mw-head { display: flex; align-items: center; gap: 8px; padding: 12px 14px; border-bottom: 1px solid rgba(0, 0, 0, 0.08); }
    .xcm-mw-title { flex: 1; font-size: 15px; font-weight: 700; }
    .xcm-mw-close { border: none; background: transparent; color: inherit; font-size: 20px; line-height: 1; cursor: pointer; padding: 2px 6px; border-radius: 9999px; }
    .xcm-mw-close:hover { background: rgba(29, 155, 240, 0.1); }
    .xcm-mw-body { padding: 10px 14px; overflow-y: auto; }
    .xcm-mw-hint { font-size: 12px; opacity: 0.6; margin-bottom: 8px; }
    .xcm-mw-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .xcm-mw-chip { display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border: 1px solid rgba(0, 0, 0, 0.14); border-radius: 9999px; font-size: 13px; cursor: pointer; user-select: none; }
    .xcm-mw-chip input { margin: 0; accent-color: rgb(29, 155, 240); }
    .xcm-mw-chip.xcm-mw-muted { opacity: 0.5; cursor: not-allowed; text-decoration: line-through; }
    .xcm-mw-chip.xcm-mw-low { border-style: dashed; opacity: 0.85; }
    .xcm-mw-chip.xcm-mw-low.xcm-mw-muted { opacity: 0.5; }
    .xcm-mw-foot { display: flex; gap: 8px; padding: 10px 14px; border-top: 1px solid rgba(0, 0, 0, 0.08); }
    .xcm-mw-btn { flex: 1; border: none; border-radius: 9999px; padding: 9px 12px; font-size: 14px; font-weight: 600; cursor: pointer; }
    .xcm-mw-btn.primary { background: rgb(15, 20, 25); color: #fff; }
    .xcm-mw-btn.primary:disabled { opacity: 0.5; cursor: default; }
    .xcm-mw-btn.ghost { flex: 0 0 auto; background: transparent; color: inherit; border: 1px solid rgba(0, 0, 0, 0.14); }
    .xcm-mw-empty { font-size: 13px; opacity: 0.6; }

    :root[style*="color-scheme: dark"] .xcm-mw-panel { background: #000; color: #e7e9ea; border-color: rgba(255, 255, 255, 0.14); }
    :root[style*="color-scheme: dark"] .xcm-mw-head,
    :root[style*="color-scheme: dark"] .xcm-mw-foot { border-color: rgba(255, 255, 255, 0.12); }
    :root[style*="color-scheme: dark"] .xcm-mw-chip { border-color: rgba(255, 255, 255, 0.2); }
    :root[style*="color-scheme: dark"] .xcm-mw-btn.primary { background: #eff3f4; color: #0f1419; }
    :root[style*="color-scheme: dark"] .xcm-mw-btn.ghost { border-color: rgba(255, 255, 255, 0.2); }

    .xcm-mw-toast {
        position: fixed;
        left: 50%;
        bottom: 28px;
        transform: translateX(-50%);
        z-index: 2147483001;
        max-width: calc(100vw - 32px);
        background: rgba(29, 155, 240, 0.96);
        color: #fff;
        padding: 10px 16px;
        border-radius: 9999px;
        font-size: 13px;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .xcm-mw-toast.xcm-mw-toast-error { background: rgba(244, 33, 46, 0.96); }

    /* inline batch button: lives in the first comment's icon row, immediately
       left of the per-comment mute button, with its own accent colour + count */
    .xcm-mw-batch {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        align-self: center;
        height: 24px;
        padding: 0 7px 0 6px;
        margin-right: 2px;
        border-radius: 9999px;
        background: rgba(120, 86, 255, 0.14);
        color: rgb(120, 86, 255);
        cursor: pointer;
        flex: 0 0 auto;
        font-size: 12px;
        font-weight: 700;
        line-height: 1;
        transition: background-color 0.2s ease;
        user-select: none;
    }
    .xcm-mw-batch:hover { background: rgba(120, 86, 255, 0.24); }
    .xcm-mw-batch:active { background: rgba(120, 86, 255, 0.32); }
    .xcm-mw-batch:focus-visible { outline: 2px solid rgb(120, 86, 255); outline-offset: 1px; }
    .xcm-mw-batch-icon { display: inline-flex; }
    .xcm-mw-batch svg { width: 15px; height: 15px; }
    .xcm-mw-batch-count { min-width: 9px; text-align: center; }
    :root[style*="color-scheme: dark"] .xcm-mw-batch { background: rgba(138, 108, 255, 0.2); color: rgb(164, 140, 255); }
    :root[style*="color-scheme: dark"] .xcm-mw-batch:hover { background: rgba(138, 108, 255, 0.32); }
    .xcm-mw-sub { font-size: 12px; opacity: 0.6; margin-bottom: 8px; }
    `;
    const muteWordStyle = document.createElement('style');
    muteWordStyle.id = 'xcm-muteword-css';
    muteWordStyle.textContent = muteWordCss;
    (document.head || document.documentElement).appendChild(muteWordStyle);

    // --- UI strings -------------------------------------------------------
    const getMuteWordMessages = () => {
        const lang = (getCurrentLanguage() || 'en').toLowerCase();
        if (lang.startsWith('zh')) {
            return {
                buttonTitle: '提取并屏蔽该评论的关键词',
                panelTitle: '屏蔽评论关键词',
                hint: '实线为高置信度词（默认勾选），虚线为推测词：',
                analysis: (comments, words) => `已分析 ${comments} 条评论，提取 ${words} 个候选词`,
                batchLabel: '批量屏蔽评论关键词',
                add: (n) => `添加 ${n} 个屏蔽词`,
                adding: '正在添加…',
                noneSelected: '请至少选择一个词',
                noText: '未找到评论文本',
                empty: '没有提取到合适的词语',
                selectAll: '全选',
                selectNone: '全不选',
                added: (ok, fail) => fail ? `已添加 ${ok} 个，失败 ${fail} 个` : `已添加 ${ok} 个屏蔽词`,
                rateLimited: '已达 X 的频率限制（30 次/窗口），请稍后再试；已添加的词已生效',
            };
        }
        if (lang.startsWith('ja')) {
            return {
                buttonTitle: 'このコメントのキーワードをミュートに追加',
                panelTitle: 'コメントのミュートキーワード',
                hint: '実線＝高信頼（既定で選択）、破線＝推測語：',
                analysis: (comments, words) => `${comments} 件のコメントから ${words} 語を抽出`,
                batchLabel: 'コメントのキーワードを一括ミュート',
                add: (n) => `${n} 件をミュートに追加`,
                adding: '追加しています…',
                noneSelected: '少なくとも1つ選択してください',
                noText: 'コメント本文が見つかりません',
                empty: '適切なキーワードが抽出できませんでした',
                selectAll: 'すべて選択',
                selectNone: 'すべて解除',
                added: (ok, fail) => fail ? `${ok} 件追加、${fail} 件失敗` : `${ok} 件をミュートに追加しました`,
                rateLimited: 'X のレート制限（30回/窓）に達しました。しばらくしてからお試しください',
            };
        }
        return {
            buttonTitle: 'Extract and mute keywords from this reply',
            panelTitle: 'Mute reply keywords',
            hint: 'Solid = high confidence (pre-selected), dashed = guessed:',
            analysis: (comments, words) => `Analyzed ${comments} comment${comments === 1 ? '' : 's'}, ${words} candidate${words === 1 ? '' : 's'}`,
            batchLabel: 'Batch mute reply keywords',
            add: (n) => `Add ${n} muted word${n === 1 ? '' : 's'}`,
            adding: 'Adding…',
            noneSelected: 'Select at least one word',
            noText: 'No reply text found',
            empty: 'No suitable keyword was extracted',
            selectAll: 'Select all',
            selectNone: 'Select none',
            added: (ok, fail) => fail ? `Added ${ok}, failed ${fail}` : `Added ${ok} muted word${ok === 1 ? '' : 's'}`,
            rateLimited: 'Hit X\u0027s rate limit (30 per window). Try again later; the words added so far are active.',
        };
    };

    // --- Regex helpers & stop words --------------------------------------
    // Words that carry no filtering value; muting them would hide everything.
    const MUTE_WORD_STOPWORDS = new Set([
        '的', '了', '是', '在', '我', '你', '他', '她', '它', '们', '有', '和', '就', '不', '人', '都', '一', '个', '上', '也', '很', '到', '说', '要', '去', '会', '着', '看', '好', '这', '那', '与', '及', '或', '但', '而', '之', '其', '为', '以', '于', '被', '把', '让', '给', '对', '从', '向', '还', '又', '再', '太', '更', '最', '等', '吧', '呢', '吗', '啊', '呀', '哦', '嗯', '哈', '呵', '啦', '嘛', '唉', '喂', '哇', '嘻',
        '一个', '一些', '一样', '一起', '一直', '一定', '一般', '一下', '一切', '这个', '那个', '这些', '那些', '这里', '那里', '这样', '那样', '什么', '怎么', '为什么', '因为', '所以', '但是', '可是', '如果', '虽然', '然后', '而且', '以及', '还是', '就是', '不是', '只是', '已经', '曾经', '现在', '以后', '以前', '时候', '可以', '应该', '可能', '需要', '觉得', '感觉', '知道', '认为', '希望', '喜欢', '真的', '非常', '特别', '比较', '有点', '一点', '没有', '不能', '不要', '不会', '我们', '你们', '他们', '她们', '大家', '自己', '别人', '东西', '事情', '问题', '方面', '情况', '时间', '地方', '朋友', '谢谢', '感谢', '哈哈', '呵呵', '嘻嘻', '嘿嘿', '这是', '那是', '还有', '用了', '太好', '啊啊', '啊啊啊', '用了', '嗯嗯', '呜呜', '么么', '摸摸', '好像', '其实', '当然', '一直', '一下', '一起',
        'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'than', 'this', 'that', 'these', 'those', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them', 'my', 'your', 'his', 'its', 'our', 'their', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with', 'about', 'as', 'from', 'into', 'like', 'so', 'no', 'not', 'do', 'does', 'did', 'have', 'has', 'had', 'will', 'would', 'can', 'could', 'should', 'may', 'might', 'must', 'just', 'too', 'very', 'really', 'get', 'got', 'one', 'all', 'out', 'up', 'down', 'over', 'more', 'most', 'some', 'any', 'when', 'where', 'who', 'what', 'how', 'why', 'yes', 'ok', 'okay', 'lol', 'lmao', 'haha', 'hahaha', 'rt', 'via', 'amp', 'com', 'www', 'http', 'https', 'dm', 'pm', 'im', 'ur', 'pls', 'plz', 'thx', 'btw', 'fyi',
        'これ', 'それ', 'あれ', 'この', 'その', 'あの', 'です', 'ます', 'ました', 'ません', 'という', 'けど', 'でも', 'から', 'まで', 'より', 'など', 'して', 'する', 'した', 'ある', 'いる', 'なる',
    ]);

    // High-signal terms that ICU segmentation often splits (e.g. 微信 -> 微 + 信).
    const MUTE_WORD_DICTIONARY = [
        '微信', '加微', '徽信', '薇信', '威信', '扣扣', '企鹅', '电报', '飞机', '私信', '私聊', '代充', '货源',
        '刷单', '兼职', '返利', '引流', '刷粉', '解封', '博彩', '赌场', '约炮', '裸聊', '加群', '拉群', '同号',
        '扣我', '加我', '接单', '账号', '出售', '低价', '优惠券', '充值', '代购', '福利', '领取', '推广',
        'telegram', 'whatsapp', 'wechat', 'viber', 'onlyfans', 'casino', 'betting', 'crypto', 'nft', 'porn', 'adult',
    ];

    const MUTE_URL_RE = /https?:\/\/[^\s]+|www\.[^\s]+|\b[\w.+-]+@[\w-]+\.[\w.-]+\b/gi;
    const MUTE_MENTION_RE = /[@#][A-Za-z0-9_\u3400-\u4dbf\u4e00-\u9fff]+/g;
    // Pictographs, emoji, dingbats, arrows, variation selectors, ZWJ, etc.
    const MUTE_EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}\u{2190}-\u{2BFF}\u{2600}-\u{27BF}\u{2E00}-\u{2E7F}\u{FE00}-\u{FE0F}\u{20E3}\u{200D}\u{2122}\u{00A9}\u{00AE}\u{3030}\u{303D}]/gu;
    const MUTE_CJK_RE = /^[\u3400-\u4dbf\u4e00-\u9fff]+$/;

    // Full-width -> half-width, and strip zero-width / ideographic spaces.
    const normalizeMuteText = (text) => String(text)
        .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
        .replace(/[\u3000\u00A0\u2000-\u200B\uFEFF]/g, ' ');

    // Anything that is not a CJK ideograph: letters, digits, emoji, links, ...
    // Only used to build the experimental regex patterns.
    const MUTE_NOISE_CLASS = '[^\\u4e00-\\u9fff]';

    const findDictionaryTerms = (text) => {
        const lower = text.toLowerCase();
        return MUTE_WORD_DICTIONARY.filter((word) => lower.indexOf(word.toLowerCase()) !== -1);
    };

    let muteWordSegmenter;
    const getMuteWordSegmenter = () => {
        if (muteWordSegmenter !== undefined) return muteWordSegmenter;
        try {
            const lang = (getCurrentLanguage() || '').toLowerCase();
            const locale = lang.startsWith('zh') ? 'zh-Hans' : (lang.startsWith('ja') ? 'ja' : undefined);
            muteWordSegmenter = (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function')
                ? new Intl.Segmenter(locale, { granularity: 'word' })
                : null;
        } catch (e) {
            muteWordSegmenter = null;
        }
        return muteWordSegmenter;
    };

    // ICU mis-splits many Chinese compounds (微信 -> 微+信, 大放送 -> 大+放送).
    // Re-join consecutive single characters into 2-character words, and attach a
    // lone non-function character to the following word. This reproduces what a
    // dictionary segmenter (jieba) produces, without shipping a dictionary:
    //   微/信/同/号 -> 微信/同号      大/放送 -> 大放送      加/微/信 -> 加微信
    //   账/号 -> 账号                代/充 -> 代充
    // Function characters (的 / 了 / 我 / 有 / ...) are left alone.
    const mergeChineseTokens = (tokens) => {
        const merged = [];
        let i = 0;
        while (i < tokens.length) {
            const token = tokens[i];
            if (token.length !== 1 || MUTE_WORD_STOPWORDS.has(token)) {
                merged.push(token);
                i++;
                continue;
            }
            let j = i;
            while (j < tokens.length && tokens[j].length === 1 && !MUTE_WORD_STOPWORDS.has(tokens[j])) j++;
            const run = tokens.slice(i, j);
            if (run.length >= 2) {
                const pairs = [];
                for (let k = 0; k < run.length; k += 2) pairs.push(run[k] + (run[k + 1] || ''));
                // a leftover single character is attached to the previous pair
                if (pairs.length >= 2 && pairs[pairs.length - 1].length === 1) {
                    pairs[pairs.length - 2] += pairs.pop();
                }
                merged.push(...pairs);
            } else if (j < tokens.length && !(tokens[j].length === 1 && MUTE_WORD_STOPWORDS.has(tokens[j]))) {
                merged.push(run[0] + tokens[j]);
                i = j + 1;
                continue;
            } else {
                merged.push(run[0]);
            }
            i = j;
        }
        return merged;
    };

    // Tokenize a Chinese core into words ("分词") = ICU segmentation + the
    // merge pass above. `charLevel` (evasion cores) skips ICU on purpose so that
    // character combinations are produced instead.
    const tokenizeChineseCore = (core, charLevel) => {
        if (!charLevel) {
            const segmenter = getMuteWordSegmenter();
            if (segmenter) {
                const tokens = [];
                for (const part of segmenter.segment(core)) {
                    if (part.isWordLike && MUTE_CJK_RE.test(part.segment)) tokens.push(part.segment);
                }
                const merged = mergeChineseTokens(tokens);
                if (merged.some((token) => token.length >= 2)) return merged;
            }
        }
        return core.split('');
    };

    /**
     * Expand one Chinese core into muted-word candidates.
     * Priority: 1) 完整句 (the complete core), 2) 组合句 (2-3 adjacent words
     * concatenated), 3) 单个 token (rarely matches a token on its own).
     */
    const addChineseCore = (core, add, charLevel) => {
        if (core.length < 2 || MUTE_WORD_STOPWORDS.has(core)) return;

        // 1) 完整句
        if (core.length <= CORE_MAX_LEN) add(core, true);

        const tokens = tokenizeChineseCore(core, charLevel);
        if (tokens.length < 2) return;

        // 2) 组合句: adjacent words joined back together. Character-level cores
        //    only combine 2 characters (3-character guesses are usually junk).
        const maxSpan = charLevel ? 2 : 3;
        const combinations = [];
        for (let span = 2; span <= maxSpan; span++) {
            for (let i = 0; i + span <= tokens.length; i++) {
                const combination = tokens.slice(i, i + span).join('');
                if (combination.length < 2 || combination.length > CORE_MAX_LEN) continue;
                if (combination === core || MUTE_WORD_STOPWORDS.has(combination)) continue;
                // Skip combinations that swallow a function character
                // (的 / 了 / 是 / 我 / 有 / ...): they are almost always junk.
                let hasFunctionChar = false;
                for (const ch of combination) {
                    if (MUTE_WORD_STOPWORDS.has(ch)) { hasFunctionChar = true; break; }
                }
                if (hasFunctionChar) continue;
                combinations.push(combination);
            }
        }
        combinations.sort((a, b) => b.length - a.length);
        combinations.slice(0, MUTE_COMBINATION_LIMIT).forEach((combination) => add(combination, true));

        // 3) 单个 token: pre-checked only when it is a known spam term
        tokens.forEach((token) => {
            if (token.length < 2 || MUTE_WORD_STOPWORDS.has(token)) return;
            add(token, autoSelectSingleWords || MUTE_WORD_DICTIONARY.indexOf(token) !== -1);
        });
    };

    /**
     * Turn one comment into muted-word candidates.
     *
     * 1) regex-clean links / e-mail / @mentions / #hashtags,
     * 2) collect the Chinese cores:
     *      - contiguous runs (natural text),
     *      - runs joined across 1-2 punctuation / emoji characters (加。微。信),
     *      - runs joined across single spaces (免 费 领 取),
     * 3) expand every core with the priority 完整句 > 组合句 > 单个词,
     * 4) add dictionary spam terms and latin tokens.
     *
     * @returns {Array<{word: string, auto: boolean}>}
     */
    const CORE_MAX_LEN = 12;
    const MUTE_COMBINATION_LIMIT = 12;
    const extractMuteWordCandidates = (rawText) => {
        if (!rawText) return [];

        // 1) remove links / e-mail / @mentions / #hashtags. Emoji, punctuation
        //    and letters are kept for now: they act as the "noise" gaps.
        const text = normalizeMuteText(rawText)
            .replace(MUTE_URL_RE, ' ')
            .replace(MUTE_MENTION_RE, ' ');

        const candidates = new Map();
        const add = (word, auto) => {
            const lower = word.toLowerCase();
            const existing = candidates.get(lower);
            if (existing) existing.auto = existing.auto || auto;
            else candidates.set(lower, { word, auto });
        };

        // 2) Chinese cores. Value = true when the core came from noise evasion
        //    and should therefore be tokenized character by character.
        const cores = new Map();
        const addCore = (core, charLevel) => {
            if (core.length < 2 || core.length > CORE_MAX_LEN) return;
            if (MUTE_WORD_STOPWORDS.has(core)) return;
            if (!cores.has(core) || charLevel) cores.set(core, charLevel);
        };

        // 2a) contiguous runs: natural text, use the word engine.
        (text.match(/[\u3400-\u4dbf\u4e00-\u9fff]+/g) || []).forEach((run) => addCore(run, false));

        // 2b) punctuation / letter / emoji evasion: the gap is any non-Chinese,
        //     non-whitespace character (1-2 of them), e.g. 加。微。信 / 加-微-信 /
        //     加v信 / 加😀微😀信. Restrict the class here if you only want
        //     punctuation to be treated as a gap.
        (text.match(/[\u3400-\u4dbf\u4e00-\u9fff](?:[^\u3400-\u4dbf\u4e00-\u9fff\s]{1,2}[\u3400-\u4dbf\u4e00-\u9fff])+/g) || [])
            .forEach((joined) => {
                const core = joined.replace(/[^\u3400-\u4dbf\u4e00-\u9fff]/g, '');
                // Drop 2-character junk like 话第 produced by joining across
                // sentence punctuation; keep it only if it is a known term.
                if (core.length === 2 && findDictionaryTerms(core).length === 0) return;
                addCore(core, true);
            });

        // 2c) space evasion: 免 费 领 取 (single spaces between single chars).
        const spacedRe = /[\u3400-\u4dbf\u4e00-\u9fff](?:[ \t]+[\u3400-\u4dbf\u4e00-\u9fff])+/g;
        let spacedMatch;
        while ((spacedMatch = spacedRe.exec(text)) !== null) {
            const before = text[spacedMatch.index - 1];
            const after = text[spacedMatch.index + spacedMatch[0].length];
            const isCjk = (ch) => Boolean(ch) && /[\u3400-\u4dbf\u4e00-\u9fff]/.test(ch);
            if (isCjk(before) || isCjk(after)) continue; // part of a normal word
            addCore(spacedMatch[0].replace(/[^\u3400-\u4dbf\u4e00-\u9fff]/g, ''), true);
        }

        // 3) expand every core: 完整句 -> 组合句 -> 单个词
        cores.forEach((charLevel, core) => addChineseCore(core, add, charLevel));

        // 4) well-known spam terms (also searched inside the joined cores).
        const searchText = text + ' ' + Array.from(cores).join(' ');
        findDictionaryTerms(searchText).forEach((word) => add(word, true));

        // 5) latin/digit tokens (telegram, whatsapp, abc123, ...) are tokens too.
        (text.replace(MUTE_EMOJI_RE, ' ').match(/[A-Za-z][A-Za-z0-9]{2,}/g) || []).forEach((token) => {
            if (MUTE_WORD_STOPWORDS.has(token.toLowerCase())) return;
            add(token, findDictionaryTerms(token).length > 0);
        });

        // 6) optionally wrap the Chinese cores in a non-Chinese noise pattern.
        const result = Array.from(candidates.values()).map((item) => ({
            word: (mutePatternMode === 'regex' && MUTE_CJK_RE.test(item.word))
                ? `${MUTE_NOISE_CLASS}*${item.word}${MUTE_NOISE_CLASS}*`
                : item.word,
            auto: item.auto,
        }));

        result.sort((a, b) => {
            if (a.auto !== b.auto) return a.auto ? -1 : 1;
            return b.word.length - a.word.length;
        });
        return result.slice(0, 30);
    };

    /**
     * Merge the candidates of several comments (used by the batch action).
     * Duplicates are counted so words shared by many comments rank first.
     */
    const mergeMuteWordCandidates = (texts) => {
        const merged = new Map();
        (texts || []).forEach((text) => {
            extractMuteWordCandidates(text).forEach(({ word, auto }) => {
                const key = word.toLowerCase();
                const existing = merged.get(key);
                if (existing) {
                    existing.count++;
                    existing.auto = existing.auto || auto;
                } else {
                    merged.set(key, { word, auto, count: 1 });
                }
            });
        });
        return Array.from(merged.values()).sort((a, b) => {
            if (a.auto !== b.auto) return a.auto ? -1 : 1;
            if (b.count !== a.count) return b.count - a.count;
            return b.word.length - a.word.length;
        }).slice(0, 30);
    };

    // --- Muted-words API --------------------------------------------------
    const MUTE_KEYWORDS_PATH = '/i/api/1.1/mutes/keywords';
    const MUTE_SURFACES = 'notifications,home_timeline,tweet_replies';
    // '' = mute from everyone (spam is usually not from people you follow).
    // The web UI may send 'exclude_following_accounts' (people you don't follow).
    const MUTE_OPTIONS = '';
    // Always talk to x.com: on twitter.com the v1.1 API path returns 404.
    const X_API_ORIGIN = 'https://x.com';

    // Account endpoints must be sent with the logged-in session.
    // createApiHeaders() adds `x-guest-token` whenever a (often stale) `gt` cookie
    // exists, which makes X answer 404 code 34 for account endpoints, so force
    // OAuth2Session here.
    const createAccountApiHeaders = () => {
        const headers = createApiHeaders();
        delete headers['x-guest-token'];
        headers['x-twitter-auth-type'] = 'OAuth2Session';
        // Match the web client (e.g. "zh-cn") instead of the hardcoded "en".
        headers['x-twitter-client-language'] = (getCurrentLanguage() || 'en').toLowerCase();
        return headers;
    };

    // --- x-client-transaction-id ------------------------------------------
    // X rejects account API calls that lack this anti-bot header (it answers a
    // 404 with code 34, "Sorry, that page does not exist"). The value is bound
    // to the HTTP method + path and is derived from:
    //   - the <meta name="twitter-site-verification"> key,
    //   - the KEY_BYTE indices inside ondemand.s.<hash>.js,
    //   - the 4 SVG animation frames embedded in x.com's HTML shell,
    // then hashed with SHA-256. Ported from the MIT-licensed XClientTransaction
    // reverse engineering (iSarabjitDhiman/XClientTransaction, alihassantahir).
    const TRANSACTION_KEYWORD = 'obfiowerehiring';
    let transactionBase = null;
    let transactionBasePromise = null;

    const fetchTextViaPage = async (url) => {
        const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
        return res.text();
    };

    // The ondemand chunk hash is only exposed by the inline runtime of /home
    // (the bare homepage can serve a logged-out app without the chunk map).
    const TRANSACTION_HOME_URL = `${X_API_ORIGIN}/home`;
    const TRANSACTION_ON_DEMAND_RE = /(\d+):\s*["']ondemand\.s["'][\s\S]*?\}\)\[e\]\s*\|\|\s*e\)\s*\+\s*["']\.["']\s*\+\s*\(\{[\s\S]*?\b\1:\s*["']([a-zA-Z0-9_-]+)["']/s;

    const resolveOndemandUrl = (source) => {
        const match = TRANSACTION_ON_DEMAND_RE.exec(source);
        return match
            ? `https://abs.twimg.com/responsive-web/client-web/ondemand.s.${match[2]}a.js`
            : null;
    };

    const loadTransactionBase = async () => {
        // The site-verification key is a PER-RESPONSE nonce and X's own client
        // reads it from this document, so the live DOM key is the only one the
        // server is guaranteed to accept. Never prefer a freshly fetched one.
        const liveKeyEl = document.querySelector("[name='twitter-site-verification']");
        const liveFrames = Array.from(document.querySelectorAll("[id^='loading-x-anim']"));
        const liveRuntimeSources = Array.from(document.querySelectorAll('script'))
            .map((el) => el.textContent || '')
            .filter((text) => text.includes('ondemand.s'));

        let doc = null;
        const ensureDoc = async () => {
            if (!doc) {
                const html = await fetchTextViaPage(TRANSACTION_HOME_URL);
                doc = new DOMParser().parseFromString(html, 'text/html');
            }
            return doc;
        };

        let keyEl = liveKeyEl;
        if (!keyEl) keyEl = (await ensureDoc()).querySelector("[name='twitter-site-verification']");
        const key = keyEl && keyEl.getAttribute('content');
        if (!key) throw new Error('site-verification key not found');

        // Frames are build-level constants; the live DOM usually dropped them.
        let frames = liveFrames;
        if (frames.length < 4) {
            frames = Array.from((await ensureDoc()).querySelectorAll("[id^='loading-x-anim']"));
        }
        if (frames.length < 4) throw new Error(`animation frames not found (got ${frames.length})`);

        let ondemandUrl = liveRuntimeSources.map(resolveOndemandUrl).find(Boolean) || null;
        if (!ondemandUrl) {
            const fetched = await ensureDoc();
            const sources = Array.from(fetched.querySelectorAll('script'))
                .map((el) => el.textContent || '')
                .filter((text) => text.includes('ondemand.s'));
            sources.push(fetched.documentElement.outerHTML);
            for (const source of sources) {
                ondemandUrl = resolveOndemandUrl(source);
                if (ondemandUrl) break;
            }
        }
        if (!ondemandUrl) throw new Error('ondemand.s chunk map not found in the runtime');
        const js = await fetchTextViaPage(ondemandUrl);

        const indices = [];
        const indexRe = /\(\w\[(\d{1,2})\],\s*16\)/g;
        let match;
        while ((match = indexRe.exec(js)) !== null) indices.push(Number(match[1]));
        if (indices.length < 2) throw new Error(`KEY_BYTE indices not found in ${ondemandUrl}`);

        return {
            keyBytes: Array.from(atob(key), (ch) => ch.charCodeAt(0)),
            rowIndex: indices[0],
            keyByteIndices: indices.slice(1),
            frames,
        };
    };

    const getTransactionBase = () => {
        if (transactionBase) return Promise.resolve(transactionBase);
        if (!transactionBasePromise) {
            transactionBasePromise = loadTransactionBase()
                .then((base) => { transactionBase = base; return base; })
                .catch((error) => { transactionBasePromise = null; throw error; });
        }
        return transactionBasePromise;
    };

    const transactionSolve = (value, min, max, round) => {
        const result = (value * (max - min)) / 255 + min;
        return round ? Math.floor(result) : Math.round(result * 100) / 100;
    };

    const transactionFloatToHex = (value) => {
        const parts = [];
        let x = value;
        let quotient = Math.floor(x);
        let fraction = x - quotient;
        while (quotient > 0) {
            quotient = Math.floor(x / 16);
            const remainder = Math.floor(x - quotient * 16);
            parts.unshift(remainder > 9 ? String.fromCharCode(remainder + 55) : String(remainder));
            x = quotient;
        }
        if (fraction === 0) return parts.join('');
        parts.push('.');
        while (fraction > 0) {
            fraction *= 16;
            const integer = Math.floor(fraction);
            fraction -= integer;
            parts.push(integer > 9 ? String.fromCharCode(integer + 55) : String(integer));
        }
        return parts.join('');
    };

    const transactionCubic = (curves, time) => {
        const calc = (a, b, m) => 3 * a * (1 - m) * (1 - m) * m + 3 * b * (1 - m) * m * m + m * m * m;
        let startGradient = 0;
        let endGradient = 0;
        let start = 0;
        let mid = 0;
        let end = 1;
        if (time <= 0) {
            if (curves[0] > 0) startGradient = curves[1] / curves[0];
            else if (curves[1] === 0 && curves[2] > 0) startGradient = curves[3] / curves[2];
            return startGradient * time;
        }
        if (time >= 1) {
            if (curves[2] < 1) endGradient = (curves[3] - 1) / (curves[2] - 1);
            else if (curves[2] === 1 && curves[0] < 1) endGradient = (curves[1] - 1) / (curves[0] - 1);
            return 1 + endGradient * (time - 1);
        }
        while (start < end) {
            mid = (start + end) / 2;
            const xEst = calc(curves[0], curves[2], mid);
            if (Math.abs(time - xEst) < 0.00001) return calc(curves[1], curves[3], mid);
            if (xEst < time) start = mid;
            else end = mid;
        }
        return calc(curves[1], curves[3], mid);
    };

    const transactionAnimationKey = (base) => {
        const { keyBytes, rowIndex, keyByteIndices, frames } = base;
        const row = keyBytes[rowIndex] % 16;
        let frameTime = keyByteIndices.reduce((acc, index) => acc * (keyBytes[index] % 16), 1);
        frameTime = Math.round(frameTime / 10) * 10;
        const frame = frames[keyBytes[5] % 4];
        const d = frame.children[0].children[1].getAttribute('d');
        if (d === null) throw new Error('animation frame path missing');
        const rows = d.substring(9).split('C').map((item) => {
            const cleaned = item.replace(/[^\d]+/g, ' ').trim();
            return cleaned === '' ? [] : cleaned.split(/\s+/).map(Number);
        });
        const frameRow = rows[row];
        if (!frameRow) throw new Error(`animation frame row ${row} missing`);

        const fromColor = frameRow.slice(0, 3).map(Number);
        const toColor = frameRow.slice(3, 6).map(Number);
        const toRotation = [transactionSolve(frameRow[6], 60, 360, true)];
        const curves = frameRow.slice(7).map((item, index) =>
            transactionSolve(item, index % 2 !== 0 ? -1 : 0, 1, false)
        );
        const value = transactionCubic(curves, frameTime / 4096);

        const color = fromColor.map((from, i) => {
            const mixed = from * (1 - value) + toColor[i] * value;
            return mixed > 0 ? mixed : 0;
        });
        const degrees = toRotation[0] * value;
        const radians = (degrees * Math.PI) / 180;
        const matrix = [Math.cos(radians), Math.sin(radians), -Math.sin(radians), Math.cos(radians), 0, 0];

        const parts = color.map((component) => Math.round(component).toString(16));
        matrix.forEach((component) => {
            let rounded = Math.round(component * 100) / 100;
            if (rounded < 0) rounded = -rounded;
            const hex = transactionFloatToHex(rounded);
            parts.push(hex.startsWith('.') ? `0${hex}`.toLowerCase() : (hex || '0'));
        });
        return parts.join('').replace(/[.-]/g, '');
    };

    const generateTransactionId = async (method, path) => {
        if (typeof crypto === 'undefined' || !crypto.subtle) throw new Error('crypto.subtle unavailable');
        const base = await getTransactionBase();
        const animationKey = transactionAnimationKey(base);
        const timeNow = Math.floor((Date.now() - 1682924400 * 1000) / 1000);
        const timeBytes = [timeNow & 0xff, (timeNow >> 8) & 0xff, (timeNow >> 16) & 0xff, (timeNow >> 24) & 0xff];
        const input = `${method}!${path}!${timeNow}${TRANSACTION_KEYWORD}${animationKey}`;
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)));
        const random = Math.floor(Math.random() * 256);
        const payload = [...base.keyBytes, ...timeBytes, ...digest.slice(0, 16), 3];
        const out = new Uint8Array(payload.length + 1);
        out[0] = random;
        payload.forEach((byte, index) => { out[index + 1] = byte ^ random; });
        let binary = '';
        out.forEach((byte) => { binary += String.fromCharCode(byte); });
        return btoa(binary).replace(/=+$/, '');
    };

    let transactionIdWarned = false;
    const withTransactionId = async (method, path, headers) => {
        try {
            headers['x-client-transaction-id'] = await generateTransactionId(method, path);
        } catch (error) {
            const message = (error && error.message) || String(error);
            console.error(`[X Comment MuteWords] x-client-transaction-id failed for ${method} ${path}: ${message}`);
            if (!transactionIdWarned) {
                transactionIdWarned = true;
                showMuteWordToast(`X 反爬头生成失败：${message}`, true);
            }
        }
        return headers;
    };

    const MUTE_KEYWORDS_CACHE_MS = 5 * 60 * 1000;
    let mutedKeywordsCache = { at: 0, set: null };

    const fetchMutedKeywords = async (force = false) => {
        if (!force && mutedKeywordsCache.set && (Date.now() - mutedKeywordsCache.at) < MUTE_KEYWORDS_CACHE_MS) {
            return mutedKeywordsCache.set;
        }
        const path = `${MUTE_KEYWORDS_PATH}/list.json`;
        const headers = await withTransactionId('GET', path, createAccountApiHeaders());
        const res = await gmFetch(`${X_API_ORIGIN}${path}`, {
            headers,
            responseType: 'json'
        });
        if (!res.ok) throw new Error(`mutes/keywords/list failed: HTTP ${res.status}`);
        const data = await res.json();
        const list = Array.isArray(data) ? data
            : (data && (data.keywords || data.muted_keywords || data.mutedKeywords)) || [];
        const set = new Set(
            list
                .map((item) => (typeof item === 'string' ? item : (item && (item.keyword || item.value))))
                .filter(Boolean)
                .map((word) => String(word).toLowerCase())
        );
        mutedKeywordsCache = { at: Date.now(), set };
        return set;
    };

    // Add one keyword to the account's muted words.
    // Captured from x.com/settings/add_muted_keyword — it is a FORM post, not JSON:
    //   POST /i/api/1.1/mutes/keywords/create.json
    //   content-type: application/x-www-form-urlencoded
    //   keyword=<word>&mute_surfaces=notifications,home_timeline,tweet_replies
    //     &mute_options=&duration=
    // Empty mute_options = mute from everyone; empty duration = forever.
    const addMutedKeyword = async (keyword) => {
        const path = `${MUTE_KEYWORDS_PATH}/create.json`;
        const headers = await withTransactionId('POST', path, createAccountApiHeaders());
        if (!headers['x-csrf-token']) throw new Error('not logged in (ct0 cookie missing)');
        headers['content-type'] = 'application/x-www-form-urlencoded';
        const body = new URLSearchParams({
            keyword: keyword,
            mute_surfaces: MUTE_SURFACES,
            mute_options: MUTE_OPTIONS,
            duration: '',
        }).toString();

        const url = `${X_API_ORIGIN}${path}`;
        const res = await gmFetch(url, {
            method: 'POST',
            headers,
            body,
            responseType: 'json'
        });
        if (res.ok) return true;

        let status = res.status;
        let detail = '';
        try { detail = String(await res.text()).slice(0, 300); } catch (e) { /* ignore */ }

        // Fallback: let the page itself perform the same-origin POST. Some builds
        // answer GM_xmlhttpRequest with 404 where the page's own fetch succeeds.
        if (status === 404 && typeof fetch === 'function') {
            try {
                const raw = await fetch(url, { method: 'POST', headers, body, credentials: 'same-origin' });
                if (raw.ok) return true;
                status = raw.status;
                detail = String(await raw.text()).slice(0, 300);
            } catch (error) {
                detail = `${detail} | fetch fallback failed: ${error && error.message}`;
            }
        }

        throw new Error(`POST ${url} -> HTTP ${status}${detail ? ` ${detail}` : ''}` +
            ` [tx=${headers['x-client-transaction-id'] ? 'yes' : 'no'}, gt=${getCookie('gt') ? 'yes' : 'no'}, csrf=${headers['x-csrf-token'] ? 'yes' : 'no'}, auth=${headers['x-twitter-auth-type'] || '-'}]`);
    };

    // --- Toast ------------------------------------------------------------
    const showMuteWordToast = (text, isError) => {
        document.querySelectorAll('.xcm-mw-toast').forEach((el) => el.remove());
        const toast = document.createElement('div');
        toast.className = 'xcm-mw-toast' + (isError ? ' xcm-mw-toast-error' : '');
        toast.textContent = text;
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 3200);
    };

    // --- Keyword selection panel -----------------------------------------
    let muteWordPanelAnchor = null;

    const positionMuteWordPanel = () => {
        const panel = document.getElementById('xcm-muteword-panel');
        if (!panel || !muteWordPanelAnchor) return;
        const rect = muteWordPanelAnchor.getBoundingClientRect();
        const gap = 8;
        const width = panel.offsetWidth || 340;
        const height = panel.offsetHeight || 260;
        let left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
        let top = rect.bottom + gap;
        if (top + height > window.innerHeight - 8) {
            const above = rect.top - gap - height;
            top = above >= 8 ? above : Math.max(8, window.innerHeight - height - 8);
        }
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
    };

    const onMuteWordPanelOutside = (event) => {
        const panel = document.getElementById('xcm-muteword-panel');
        if (!panel) return;
        if (panel.contains(event.target)) return;
        if (muteWordPanelAnchor && muteWordPanelAnchor.contains(event.target)) return;
        closeMuteWordPanel();
    };

    const closeMuteWordPanel = () => {
        const panel = document.getElementById('xcm-muteword-panel');
        if (panel) panel.remove();
        muteWordPanelAnchor = null;
        document.removeEventListener('mousedown', onMuteWordPanelOutside, true);
        window.removeEventListener('resize', positionMuteWordPanel);
    };

    const openMuteWordPanel = async (anchor, texts) => {
        closeMuteWordPanel();

        const messages = getMuteWordMessages();
        const commentTexts = (texts || []).filter((text) => text && text.trim());
        if (commentTexts.length === 0) {
            showMuteWordToast(messages.noText, true);
            return;
        }

        const candidates = mergeMuteWordCandidates(commentTexts);
        muteWordPanelAnchor = anchor;

        // --- build panel (DOM APIs only: tweet text is untrusted) ---
        const panel = document.createElement('div');
        panel.id = 'xcm-muteword-panel';
        panel.className = 'xcm-mw-panel';
        panel.setAttribute('role', 'dialog');

        const head = document.createElement('div');
        head.className = 'xcm-mw-head';
        const title = document.createElement('div');
        title.className = 'xcm-mw-title';
        title.textContent = `\u{1F507} ${messages.panelTitle}`;
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'xcm-mw-close';
        closeBtn.setAttribute('aria-label', 'Close');
        closeBtn.textContent = '\u00D7';
        closeBtn.addEventListener('click', closeMuteWordPanel);
        head.appendChild(title);
        head.appendChild(closeBtn);

        const body = document.createElement('div');
        body.className = 'xcm-mw-body';
        const hint = document.createElement('div');
        hint.className = 'xcm-mw-hint';
        hint.textContent = messages.hint;
        const sub = document.createElement('div');
        sub.className = 'xcm-mw-sub';
        sub.textContent = messages.analysis(commentTexts.length, candidates.length);
        const chips = document.createElement('div');
        chips.className = 'xcm-mw-chips';
        body.appendChild(hint);
        body.appendChild(sub);
        body.appendChild(chips);

        const foot = document.createElement('div');
        foot.className = 'xcm-mw-foot';
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'xcm-mw-btn ghost';
        toggleBtn.textContent = messages.selectNone;
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'xcm-mw-btn primary';
        addBtn.disabled = true;
        addBtn.textContent = messages.add(0);
        foot.appendChild(toggleBtn);
        foot.appendChild(addBtn);

        panel.appendChild(head);
        panel.appendChild(body);
        panel.appendChild(foot);
        document.body.appendChild(panel);

        const checkboxes = [];
        if (candidates.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'xcm-mw-empty';
            empty.textContent = messages.empty;
            chips.appendChild(empty);
        } else {
            candidates.forEach(({ word, auto, count }) => {
                const label = document.createElement('label');
                label.className = 'xcm-mw-chip' + (auto ? '' : ' xcm-mw-low');
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = auto;
                checkbox.dataset.word = word;
                const text = document.createElement('span');
                text.textContent = count > 1 ? `${word} \u00B7 ${count}` : word;
                label.appendChild(checkbox);
                label.appendChild(text);
                chips.appendChild(label);
                checkboxes.push(checkbox);
            });
        }

        const selectedWords = () => checkboxes.filter((cb) => cb.checked && !cb.disabled).map((cb) => cb.dataset.word);
        const updateAddButton = () => {
            const count = selectedWords().length;
            addBtn.disabled = count === 0;
            addBtn.textContent = messages.add(count);
        };
        checkboxes.forEach((cb) => cb.addEventListener('change', updateAddButton));
        updateAddButton();

        toggleBtn.addEventListener('click', () => {
            const anyChecked = checkboxes.some((cb) => cb.checked && !cb.disabled);
            const target = !anyChecked;
            checkboxes.forEach((cb) => { if (!cb.disabled) cb.checked = target; });
            toggleBtn.textContent = target ? messages.selectNone : messages.selectAll;
            updateAddButton();
        });

        // Mark keywords that are already muted by this account.
        fetchMutedKeywords().then((mutedSet) => {
            checkboxes.forEach((cb) => {
                if (mutedSet.has(cb.dataset.word.toLowerCase())) {
                    cb.disabled = true;
                    cb.checked = false;
                    const chip = cb.closest('.xcm-mw-chip');
                    if (chip) chip.classList.add('xcm-mw-muted');
                }
            });
            updateAddButton();
        }).catch((error) => {
            console.warn('[X Comment MuteWords] Could not load muted keywords:', error);
        });

        addBtn.addEventListener('click', async () => {
            const words = selectedWords();
            if (words.length === 0) {
                showMuteWordToast(messages.noneSelected, true);
                return;
            }
            addBtn.disabled = true;
            toggleBtn.disabled = true;
            addBtn.textContent = messages.adding;

            let ok = 0;
            let fail = 0;
            let rateLimited = false;
            for (const word of words) {
                try {
                    await addMutedKeyword(word);
                    ok++;
                    if (mutedKeywordsCache.set) mutedKeywordsCache.set.add(word.toLowerCase());
                } catch (error) {
                    fail++;
                    console.error(`[X Comment MuteWords] Failed to mute "${word}":`, error);
                    if (/HTTP\s*429/.test(String(error && error.message))) {
                        rateLimited = true;
                        break;
                    }
                }
                if (words.length > 1) await sleep(320);
            }
            closeMuteWordPanel();
            if (rateLimited) showMuteWordToast(messages.rateLimited, true);
            else showMuteWordToast(messages.added(ok, fail), ok === 0 && fail > 0);
        });

        requestAnimationFrame(positionMuteWordPanel);
        window.addEventListener('resize', positionMuteWordPanel);
        // Defer so the opening click does not immediately close the panel.
        setTimeout(() => document.addEventListener('mousedown', onMuteWordPanelOutside, true), 0);
    };

    // --- Button injection -------------------------------------------------
    const MUTE_WORD_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M16 22h-2.35l-.275-.219-3.842-3.073 1.424-1.424L14 19.72v-5.477l2-2V22z"></path><path clip-rule="evenodd" d="M16 6.586l4.293-4.293 1.414 1.414-18 18-1.414-1.414 2.657-2.658C3.795 17.063 3 15.875 3 14.5v-5C3 7.567 4.567 6 6.5 6h2.148l4.727-3.781.274-.219H16v4.586zM9.625 7.78L9.351 8H6.5C5.672 8 5 8.672 5 9.5v5c0 .828.672 1.5 1.5 1.5h.086L14 8.586V4.28l-4.375 3.5z" fill-rule="evenodd"></path></svg>';

    // X renders each header icon as:
    //   row (flex row) > container (column flex) > wrapper (row) > button
    // Inserting the button next to the caret inside its column container stacks
    // them vertically, so put the button into the horizontal row itself:
    // the result is [our button][···] in the top-right corner.
    const findTweetIconRow = (caret) => {
        const wrapper = caret.parentElement;
        const container = wrapper && wrapper.parentElement;
        const row = container && container.parentElement;
        if (!row) return null;
        const style = window.getComputedStyle(row);
        if (style.display === 'flex' && style.flexDirection.indexOf('row') === 0) {
            return { row, container };
        }
        return null;
    };

    /**
     * Locate the slot immediately left of the Grok icon. The lowest ancestor of
     * the Grok icon that also contains the "···" caret is their shared icon row,
     * and its direct child wrapping the Grok icon is what we insert before.
     * Returns null when the reply has no Grok icon.
     */
    const findGrokPlacement = (article, caret) => {
        const grok = article.querySelector('[aria-label*="Grok"], [data-testid*="grok" i]');
        if (!grok) return null;
        let node = grok;
        while (node && node.parentElement && node.parentElement !== article) {
            const parent = node.parentElement;
            if (parent !== node && parent.contains(caret)) return { row: parent, anchor: node };
            node = parent;
        }
        return null;
    };

    const getMuteWordText = (article) => {
        const el = article.querySelector('[data-testid="tweetText"]');
        return el ? (el.textContent || '') : '';
    };

    // X exposes no stable selector for the translation notice and its label is
    // localized, so match a small set of label strings ("Translated from ...",
    // "翻译来自 ...", "翻译自 ...", "显示原文", ...). Translated comments are
    // skipped: their Chinese is machine-made, so muting those words is useless.
    const TRANSLATED_LABEL_RE = /(翻译来自|翻译自|由[^，。！？\s]{1,12}翻译|机器翻译|显示原文|查看原文|翻譯自|翻譯來自|顯示原文|檢視原文|Translated\s+(from|by)|Show original|View original|翻訳元|原文を表示|원문\s*보기|번역\s*됨)/i;

    const isTranslatedArticle = (article) => {
        if (article.__xcmTranslated !== undefined) return article.__xcmTranslated;
        const root = article.closest('[data-testid="cellInnerDiv"]') || article;
        let translated = false;
        const spans = root.querySelectorAll('span');
        for (const span of spans) {
            const text = (span.textContent || '').trim();
            if (text.length === 0 || text.length > 60) continue;
            if (TRANSLATED_LABEL_RE.test(text)) { translated = true; break; }
        }
        article.__xcmTranslated = translated;
        return translated;
    };

    const createMuteWordButton = (article) => {
        if (article.querySelector('.xcm-muteword-btn')) return;
        const caret = article.querySelector('[data-testid="caret"]');
        if (!caret || !caret.parentElement) return;

        const messages = getMuteWordMessages();
        const button = document.createElement('div');
        button.className = 'xcm-muteword-btn';
        button.setAttribute('role', 'button');
        button.setAttribute('tabindex', '0');
        button.setAttribute('aria-label', messages.buttonTitle);
        button.title = messages.buttonTitle;
        button.innerHTML = MUTE_WORD_SVG;

        const activate = (event) => {
            event.preventDefault();
            event.stopPropagation();
            openMuteWordPanel(button, [getMuteWordText(article)]);
        };
        button.addEventListener('click', activate);
        button.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') activate(event);
        });

        // Target order (left -> right): [batch] [mute] [Grok] [···]
        const grokPlace = findGrokPlacement(article, caret);
        if (grokPlace) {
            grokPlace.row.insertBefore(button, grokPlace.anchor);
        } else {
            const place = findTweetIconRow(caret);
            if (place && place.row.contains(place.container)) {
                if (muteButtonPosition === 'start') place.row.insertBefore(button, place.row.firstChild);
                else place.row.insertBefore(button, place.container);
            } else {
                const wrap = caret.parentElement;
                if (wrap && wrap.parentElement) wrap.parentElement.insertBefore(button, wrap);
            }
        }
    };

    // X renders the Grok icon lazily, so a button created before Grok exists ends
    // up on the wrong side of it. Re-check every scan and relocate only when the
    // placement is actually wrong (a no-op otherwise, so no observer churn).
    const placeMuteButton = (article, button) => {
        const caret = article.querySelector('[data-testid="caret"]');
        if (caret) {
            const grokPlace = findGrokPlacement(article, caret);
            if (grokPlace && (button.parentElement !== grokPlace.row || button.nextElementSibling !== grokPlace.anchor)) {
                grokPlace.row.insertBefore(button, grokPlace.anchor);
            }
        }
        // keep the batch control immediately left of the mute button
        const batch = article.querySelector('#xcm-mw-batch');
        if (batch && batch.nextElementSibling !== button) {
            button.parentElement.insertBefore(batch, button);
        }
    };

    const removeBatchControl = () => {
        const control = document.getElementById('xcm-mw-batch');
        if (control) control.remove();
    };

    let batchPanelPostId = null;
    let batchControlSignature = null;

    const buildBatchControl = (texts) => {
        const messages = getMuteWordMessages();
        const control = document.createElement('div');
        control.id = 'xcm-mw-batch';
        control.className = 'xcm-mw-batch';
        control.setAttribute('role', 'button');
        control.setAttribute('tabindex', '0');
        control.title = `${messages.batchLabel} (${texts.length})`;
        control.setAttribute('aria-label', control.title);
        control.innerHTML = `<span class="xcm-mw-batch-icon">${MUTE_WORD_SVG}</span><span class="xcm-mw-batch-count"></span>`;
        control.querySelector('.xcm-mw-batch-count').textContent = String(texts.length);

        const activate = (event) => {
            event.preventDefault();
            event.stopPropagation();
            openMuteWordPanel(control, texts);
        };
        control.addEventListener('click', activate);
        control.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') activate(event);
        });
        return control;
    };

    /**
     * One-click batch control: placed in the FIRST comment's icon row, just left
     * of the per-comment mute button, showing how many comments were collected.
     * Only the newest `batchCommentLimit` comments are included.
     */
    const updateBatchControl = (articles, texts, isStatusPage) => {
        const signature = (!isStatusPage || !articles.length || !texts.length)
            ? ''
            : `${articles.length}|${texts.join('\u0000')}`;
        const existing = document.getElementById('xcm-mw-batch');
        // Idempotent: never rebuild when nothing changed. Touching the DOM here
        // would re-trigger the MutationObserver and spin forever.
        if (signature === batchControlSignature && (signature === '' ? !existing : existing)) {
            return;
        }
        batchControlSignature = signature;
        removeBatchControl();
        if (signature === '') return;

        const muteButton = articles[0].querySelector('.xcm-muteword-btn');
        if (!muteButton || !muteButton.parentElement) return;
        const control = buildBatchControl(texts);
        muteButton.parentElement.insertBefore(control, muteButton);

        const match = location.pathname.match(/\/status\/(\d+)/);
        const postId = match ? match[1] : '';
        if (autoOpenBatchPanel && postId && batchPanelPostId !== postId) {
            batchPanelPostId = postId;
            setTimeout(() => {
                if (!document.getElementById('xcm-mw-batch')) return;
                if (document.getElementById('xcm-muteword-panel')) return;
                openMuteWordPanel(control, texts.slice());
            }, 500);
        }
    };

    // Adds the per-comment button to every reply on a post detail page and keeps
    // the batch control in sync. Reply data is pre-computed by processArticles so
    // the DOM is only scanned once per frame.
    const processMuteWordButtons = (articles, texts, isStatusPage) => {
        // Close the panel if its anchor disappeared (SPA navigation / re-render).
        if (document.getElementById('xcm-muteword-panel') && muteWordPanelAnchor && !document.contains(muteWordPanelAnchor)) {
            closeMuteWordPanel();
        }
        if (!isStatusPage) {
            removeBatchControl();
            batchControlSignature = null;
            return;
        }
        articles.forEach((article) => {
            createMuteWordButton(article);
            const button = article.querySelector('.xcm-muteword-btn');
            if (button) placeMuteButton(article, button);
        });
        updateBatchControl(articles, texts, isStatusPage);
    };

    // ==== comment scan + observer =========================================
    const getArticlePostId = (article) => {
        const timeEl = article.querySelector('a[href*="/status/"][role="link"] time');
        if (timeEl && timeEl.parentElement) {
            const m = timeEl.parentElement.href.match(/\/status\/(\d+)/);
            if (m) return m[1];
        }
        const link = article.querySelector('a[href*="/status/"]');
        const m = link && link.href && link.href.match(/\/status\/(\d+)/);
        return m ? m[1] : null;
    };

    const processComments = () => {
        const match = location.pathname.match(/\/status\/(\d+)/);
        const isStatusPage = Boolean(match);
        const focalPostId = match ? match[1] : null;
        const replyArticles = [];
        const replyTexts = [];

        if (isStatusPage) {
            document.querySelectorAll('[data-testid="cellInnerDiv"]').forEach((cell) => {
                const article = cell.querySelector('article[data-testid="tweet"]');
                if (!article) return;
                const postId = getArticlePostId(article);
                if (!postId || postId === focalPostId) return;
                // Machine-translated comments are skipped.
                if (isTranslatedArticle(article)) return;
                if (replyArticles.indexOf(article) === -1) replyArticles.push(article);
                if (replyTexts.length < batchCommentLimit) {
                    const text = getMuteWordText(article);
                    if (text.trim()) replyTexts.push(text);
                }
            });
        }

        processMuteWordButtons(replyArticles, replyTexts, isStatusPage);
    };

    // Coalesce X's mutation bursts into one pass per animation frame.
    let scanScheduled = false;
    const scheduleScan = () => {
        if (scanScheduled) return;
        scanScheduled = true;
        window.requestAnimationFrame(() => {
            scanScheduled = false;
            try {
                processComments();
            } catch (error) {
                console.error('[X Comment MuteWords] scan failed:', error);
            }
        });
    };

    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('load', scheduleScan);
    window.addEventListener('popstate', scheduleScan);
    window.addEventListener('hashchange', scheduleScan);

})();

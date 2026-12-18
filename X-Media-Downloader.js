// ==UserScript==
// @name         X/Twitter 媒体下载
// @version      1.4.7
// @description  一键下载 X/Twitter 的图片、视频和 GIF，默认以「用户ID-帖子ID」命名保存，支持自定义文件名。在 iPhone/Android 上可通过 ZIP 一键打包下载全部媒体，下载历史与书签同步，并支持通过 Aria2 RPC 自动推送下载。
// @description:en  Download images, videos, and GIFs from X/Twitter with one click, saved as "userId-postId" by default with a customizable filename format. On iPhone/Android, all attached media can be downloaded at once as a ZIP archive. Download history is synced with bookmarks, and downloads can be pushed automatically through Aria2 RPC.
// @require      https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.min.js
// @require      https://cdn.jsdelivr.net/npm/dayjs@1.11.13/dayjs.min.js
// @require      https://cdn.jsdelivr.net/npm/dayjs@1.11.13/plugin/utc.js
// @author       ingress007
// @license      MIT
// @match        https://twitter.com/*
// @match        https://x.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=twitter.com
// @connect      raw.githubusercontent.com
// @connect      twitter.com
// @connect      x.com
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// @connect      10.0.0.1
// @grant        GM_xmlhttpRequest
// @namespace    https://github.com/Ingress007/tampermonkey
// @downloadURL  https://raw.githubusercontent.com/Ingress007/tampermonkey/main/X-Media-Downloader.js
// @updateURL    https://raw.githubusercontent.com/Ingress007/tampermonkey/main/X-Media-Downloader.js
// ==/UserScript==
// Fork of "X/Twitter メディア一括ダウンローダー" by Azuki (MIT); maintained by ingress007.
/*jshint esversion: 11 */

dayjs.extend(dayjs_plugin_utc);

(function () {
    "use strict";

    // === User Settings ===
    /**
    /**
     * Set whether to enable the online synchronization of download history using bookmarks.
     *
     * false (default): Disables online synchronization for download history. Download history is managed locally per browser.
     * true: Change this to true to enable online synchronization. Performing a download will add the tweet to your bookmarks, and already bookmarked tweets will be skipped. The history will be synchronized across devices via bookmarks.
     */

    const enableDownloadHistorykSync = false; // Change this to true to enable online synchronization for download history.

    // === Aria2 RPC Settings ===
    /**
     * Aria2 RPC configuration for automatic download task creation
     */
    const enableAria2Download = true; // Set to true to enable Aria2 RPC download
    const aria2RpcUrl = 'http://10.0.0.1:6800/jsonrpc'; // Aria2 RPC address
    const aria2RpcSecret = '88888888'; // Aria2 RPC secret token
    const aria2DownloadPath = '/mnt/data_sda1/Downloads/X'; // Default download directory

    // === Filename generation function (User-editable) ===
    /**
     * Function to generate filenames.
     * You can customize the filename format by editing formattedPostTime and the return line as needed.
     *
     * Caution: Please avoid using invalid characters in filenames.
     *
     * Default filename format: userId_postId-mediaTypeSequentialNumber.extension
     *
     * Elements available for filenames (filenameElements):
     *   - userName: Username
     *   - userId: User ID
     *   - postId: Post ID
     *   - postTime: Post time (ISO 8601 format). You can change the default format YYYYMMDD_HHmmss. See dayjs documentation (https://day.js.org/docs/en/display/format) for details.
     *   - mediaTypeLabel: Media type (img, video, gif)
     *   - index: Sequential number (for multiple media)
     */

    const generateFilename = (filenameElements, mediaTypeLabel, index, ext) => {
        const { userId, userName, postId, postTime } = filenameElements;
        const formattedPostTime = dayjs(postTime).format('YYYYMMDD_HHmmss'); // Edit this line
        return `${userId}-${postId}-${mediaTypeLabel}${index}.${ext}`; // Edit this line
    };

    const gmFetch = (infoOrUrl, options = {}) =>
        new Promise((resolve, reject) => {
            const info = typeof infoOrUrl === 'string' ? { url: infoOrUrl } : { ...infoOrUrl };

            info.method = options.method || info.method || 'GET';
            info.headers = options.headers || info.headers || {};
            if (options.body) info.data = options.body;
            info.responseType = options.responseType;

            info.onload = res => {
                resolve({
                    ok: res.status >= 200 && res.status < 300,
                    status: res.status,
                    response: res.response,
                    json: () => Promise.resolve(res.response),
                    text: () => Promise.resolve(
                        typeof res.response === 'string' ? res.response : JSON.stringify(res.response)
                    ),
                    blob: () => Promise.resolve(new Blob([res.response]))
                });
            };
            info.onerror = (error) => {
                console.error("GM_xmlhttpRequest error:", error);
                reject(new Error(`GM_xmlhttpRequest failed: status=${error.status}, statusText=${error.statusText || 'N/A'}`));
            };
            info.onabort = () => reject(new Error('GM_xmlhttpRequest aborted'));
            info.ontimeout = () => reject(new Error('GM_xmlhttpRequest timed out'));

            GM_xmlhttpRequest(info);
        });

    // === Aria2 RPC Functions ===
    /**
     * Call Aria2 RPC method
     */
    const callAria2Rpc = async (method, params = []) => {
        const rpcPayload = {
            jsonrpc: '2.0',
            method: method,
            id: Date.now().toString(),
            params: aria2RpcSecret ? [`token:${aria2RpcSecret}`, ...params] : params
        };

        console.log(`🔧 [Aria2 RPC] Calling ${method}:`, params);

        try {
            const response = await gmFetch(aria2RpcUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(rpcPayload),
                responseType: 'json'
            });

            const result = await response.json();

            if (result.error) {
                console.error(`❌ [Aria2 RPC] Error in ${method}:`, result.error);
                throw new Error(`Aria2 RPC Error: ${result.error.message}`);
            }

            console.log(`✅ [Aria2 RPC] ${method} success:`, result.result);
            return result.result;
        } catch (error) {
            console.error(`❌ [Aria2 RPC] Failed to call ${method}:`, error);
            throw error;
        }
    };

    /**
     * Check if URL is accessible
     */
    const checkUrlAccessibility = async (url) => {
        console.log(`🔍 [URL Check] Testing: ${url.substring(0, 80)}...`);
        try {
            const response = await gmFetch(url, {
                method: 'HEAD',
                headers: { 'User-Agent': userAgent }
            });

            if (response.ok) {
                console.log(`✅ [URL Check] Accessible (Status: ${response.status})`);
                return true;
            } else {
                console.warn(`⚠️ [URL Check] Not accessible (Status: ${response.status})`);
                return false;
            }
        } catch (error) {
            console.error(`❌ [URL Check] Failed:`, error.message);
            return false;
        }
    };

    /**
     * Add download task to Aria2
     */
    const addToAria2 = async (url, filename, userId, options = {}) => {
        // Check URL accessibility first
        const isAccessible = await checkUrlAccessibility(url);
        if (!isAccessible) {
            console.warn(`⚠️ [Aria2] Skipping inaccessible URL: ${filename}`);
            return null;
        }

        // Prepare Aria2 options
        const aria2Options = {
            out: filename,
            'user-agent': userAgent,
            'max-connection-per-server': '16',
            'split': '16',
            'min-split-size': '1M',
            ...options
        };

        // Add download directory if configured (with userId subdirectory for categorization)
        if (aria2DownloadPath) {
            aria2Options.dir = userId ? `${aria2DownloadPath}/${userId}` : aria2DownloadPath;
        }

        try {
            const gid = await callAria2Rpc('aria2.addUri', [[url], aria2Options]);
            console.log(`📥 [Aria2] Task added successfully!`);
            console.log(`   GID: ${gid}`);
            console.log(`   File: ${filename}`);
            console.log(`   Path: ${aria2DownloadPath || 'default'}`);
            return gid;
        } catch (error) {
            console.error(`❌ [Aria2] Failed to add task for ${filename}:`, error.message);
            return null;
        }
    };

    /**
     * Test Aria2 RPC connection
     */
    const testAria2Connection = async () => {
        console.log(`🔌 [Aria2] Testing connection to ${aria2RpcUrl}...`);
        try {
            const version = await callAria2Rpc('aria2.getVersion');
            console.log(`✅ [Aria2] Connected successfully!`);
            console.log(`   Version: ${version.version}`);
            console.log(`   Enabled Features: ${version.enabledFeatures.join(', ')}`);
            return true;
        } catch (error) {
            console.error(`❌ [Aria2] Connection failed:`, error.message);
            return false;
        }
    };

    const API_INFO_STORAGE_KEY = 'twitterInternalApiInfo';
    const LAST_UPDATE_DATE_STORAGE_KEY = 'twitterApiInfoLastUpdateDate';
    const API_DOC_URL = 'https://raw.githubusercontent.com/fa0311/TwitterInternalAPIDocument/refs/heads/master/docs/json/API.json';

    let currentApiInfo = null;

    const loadApiInfoFromLocalStorage = () => {
        const savedApiInfoJson = localStorage.getItem(API_INFO_STORAGE_KEY);
        if (savedApiInfoJson) {
            try {
                const savedInfo = JSON.parse(savedApiInfoJson);
                return savedInfo;
            } catch (e) {
                localStorage.removeItem(API_INFO_STORAGE_KEY);
            }
        }
        return null;
    };

    const fetchAndSaveApiInfo = async (currentDateString) => {
        try {
            const response = await gmFetch(API_DOC_URL, {
                method: "GET",
                responseType: "json"
            });

            if (response.ok) {
                const apiDoc = response.response;

                const tweetResultByRestIdInfo = apiDoc.graphql?.TweetResultByRestId;
                const bookmarkSearchTimelineInfo = apiDoc.graphql?.BookmarkSearchTimeline;
                const bearerTokenFromDoc = apiDoc.header?.authorization;

                if (tweetResultByRestIdInfo?.url && tweetResultByRestIdInfo?.features &&
                    bookmarkSearchTimelineInfo?.url && bookmarkSearchTimelineInfo?.features &&
                    bearerTokenFromDoc) {

                    const extractedApiInfo = {
                        TweetResultByRestId: tweetResultByRestIdInfo,
                        BookmarkSearchTimeline: bookmarkSearchTimelineInfo,
                        bearerToken: bearerTokenFromDoc
                    };

                    currentApiInfo = extractedApiInfo;
                    localStorage.setItem(API_INFO_STORAGE_KEY, JSON.stringify(currentApiInfo));
                    localStorage.setItem(LAST_UPDATE_DATE_STORAGE_KEY, currentDateString);

                } else {
                    const savedInfoBeforeFetch = loadApiInfoFromLocalStorage();
                    if (savedInfoBeforeFetch) currentApiInfo = savedInfoBeforeFetch;
                }
            } else {
                const savedInfoBeforeFetch = loadApiInfoFromLocalStorage();
                if (savedInfoBeforeFetch) currentApiInfo = savedInfoBeforeFetch;
            }
        } catch (error) {
            const savedInfoBeforeFetch = loadApiInfoFromLocalStorage();
            if (savedInfoBeforeFetch) currentApiInfo = savedInfoBeforeFetch;
        }
    };

    const initializeApiInfo = () => {
        const lastUpdateDate = localStorage.getItem(LAST_UPDATE_DATE_STORAGE_KEY);
        const today = dayjs().format('YYYY-MM-DD');

        const savedApiInfo = loadApiInfoFromLocalStorage();

        if (lastUpdateDate !== today || !savedApiInfo) {
            if (savedApiInfo) {
                currentApiInfo = savedApiInfo;
            } else { }
            fetchAndSaveApiInfo(today);
        } else {
            currentApiInfo = savedApiInfo;
        }
    };

    initializeApiInfo();

    // Test Aria2 connection on script startup
    if (enableAria2Download) {
        testAria2Connection().then(connected => {
            if (connected) {
                console.log('\n✨ [Twitter Media Downloader] Aria2 integration enabled and ready!');
            } else {
                console.warn('\n⚠️  [Twitter Media Downloader] Aria2 connection failed. Will fall back to browser download.');
            }
        });
    }

    const DB_NAME = 'DownloadHistoryDB';
    const DB_VERSION = 1;
    const STORE_NAME = 'downloadedPosts';

    let dbPromise = null;
    let downloadedPostsCache = new Set();

    const openDB = () => {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = function (event) {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: 'postId' });
                }
            };
            request.onsuccess = function () {
                resolve(request.result);
            };
            request.onerror = function () {
                reject(request.error);
            };
        });
        return dbPromise;
    };

    const loadDownloadedPostsCache = () => {
        getDownloadedPostIdsIndexedDB()
            .then(ids => {
                downloadedPostsCache = new Set(ids);
            })
            .catch(err => console.error("IndexedDB 読み込みエラー:", err));
    };

    const getDownloadedPostIdsIndexedDB = () => {
        return openDB().then(db => {
            return new Promise((resolve, reject) => {
                const transaction = db.transaction(STORE_NAME, 'readonly');
                const store = transaction.objectStore(STORE_NAME);
                const request = store.getAllKeys();
                request.onsuccess = function () {
                    resolve(request.result);
                };
                request.onerror = function () {
                    reject(request.error);
                };
            });
        });
    };

    const markPostAsDownloadedIndexedDB = (postId) => {
        return openDB().then(db => {
            return new Promise((resolve, reject) => {
                const transaction = db.transaction(STORE_NAME, 'readwrite');
                const store = transaction.objectStore(STORE_NAME);
                const request = store.put({ postId: postId });
                request.onsuccess = function () {
                    downloadedPostsCache.add(postId);
                    resolve();
                };
                request.onerror = function () {
                    reject(request.error);
                };
            });
        });
    };

    loadDownloadedPostsCache();

    const isMobile = /android|iphone|ipad|mobile/.test(navigator.userAgent.toLowerCase());
    const isAppleMobile = /iphone|ipad/.test(navigator.userAgent.toLowerCase());
    const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

    const createApiHeaders = () => {
        const GUEST_AUTHORIZATION = "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

        const headers = {
            'authorization': GUEST_AUTHORIZATION,
            'x-csrf-token': getCookie('ct0'),
            'x-twitter-client-language': 'en',
            'x-twitter-active-user': 'yes',
            'content-type': 'application/json'
        };

        const guestToken = getCookie('gt');
        if (guestToken) {
            headers['x-guest-token'] = guestToken;
        } else {
            headers['x-twitter-auth-type'] = 'OAuth2Session';
        }

        return headers;
    };

    const getCurrentLanguage = () => document.documentElement.lang || 'en';
    const tweetSelector = 'article[data-testid="tweet"], [role="article"][data-href*="/status/"], [data-navigation-stop] > article:not([role])';
    const tweetUrlPattern = /^https?:\/\/(?:twitter\.com|x\.com)\/([\w]+)\/status\/(\d{1,20})(?:[/?#]|$)/;
    const getMainTweetUrl = (tweet) => {
        if (tweet.dataset.href) return new URL(tweet.dataset.href, location.href).href;
        const timeLink = tweet.querySelector('a[href*="/status/"] time')?.closest('a');
        if (timeLink) return timeLink.href;
        return Array.from(tweet.querySelectorAll('a[href*="/status/"]')).find(link =>
            link.closest('article') === tweet && /^\/[\w]+\/status\/\d+\/?$/.test(link.pathname)
        )?.href || '';
    };
    const getActionGroup = tweet => {
        const countsId = tweet.getAttribute('aria-labelledby')?.split(/\s+/).find(id => id.endsWith('-counts'));
        const counts = countsId ? document.getElementById(countsId) : null;
        if (counts?.matches('[role="group"]') && tweet.contains(counts)) return counts;

        return tweet.querySelector('button[data-engagement-action="share"]')?.closest('[role="group"]') ||
            tweet.querySelector('[data-testid="reply"]')?.closest('[role="group"]') ||
            tweet.querySelector('div[role="group"]:last-of-type, ul.tweet-actions, ul.tweet-detail-actions');
    };
    const getBookmarkButton = group => group?.querySelector(
        'button[data-testid="bookmark"], button[data-testid="removeBookmark"], [data-engagement-action="bookmark"] button'
    );
    const isBookmarked = button => button?.dataset.testid === 'removeBookmark' || button?.getAttribute('aria-pressed') === 'true';
    const getCookie = (name) => {
        const cookies = Object.fromEntries(document.cookie.split(';').filter(n => n.includes('=')).map(n => n.split('=').map(decodeURIComponent).map(s => s.trim())));
        return name ? cookies[name] : cookies;
    };
    const getMediaInfoFromUrl = (url) => {
        if (url.includes('pbs.twimg.com/media/')) {
            const extMatch = url.match(/format=([a-zA-Z0-9]+)/);
            const ext = extMatch ? extMatch[1] : 'jpg';
            return { ext: ext, typeLabel: 'img' };
        } else if (url.includes('video.twimg.com/ext_tw_video/') || url.includes('video.twimg.com/tweet_video/') || url.includes('video.twimg.com/amplify_video/')) {
            let ext = 'mp4';
            if (!url.includes('pbs.twimg.com/tweet_video/')) {
                const pathMatch = url.split('?')[0].match(/\.([a-zA-Z0-9]+)$/);
                if (pathMatch) ext = pathMatch[1];
            }
            const typeLabel = url.includes('tweet_video') ? 'gif' : 'video';
            return { ext: ext, typeLabel: typeLabel };
        }
        return { ext: 'jpg', typeLabel: 'img' };
    };

    const fetchTweetDetailWithGraphQL = async (postId) => {
        const TWEET_RESULT_BY_REST_ID_QUERY_ID = "zAz9764BcLZOJ0JU2wrd1A";

        const TWEET_DETAIL_FEATURES = {
            "creator_subscriptions_tweet_preview_api_enabled": true,
            "premium_content_api_read_enabled": false,
            "communities_web_enable_tweet_community_results_fetch": true,
            "c9s_tweet_anatomy_moderator_badge_enabled": true,
            "responsive_web_grok_analyze_button_fetch_trends_enabled": false,
            "responsive_web_grok_analyze_post_followups_enabled": false,
            "responsive_web_jetfuel_frame": false,
            "responsive_web_grok_share_attachment_enabled": true,
            "articles_preview_enabled": true,
            "responsive_web_edit_tweet_api_enabled": true,
            "graphql_is_translatable_rweb_tweet_is_translatable_enabled": true,
            "view_counts_everywhere_api_enabled": true,
            "longform_notetweets_consumption_enabled": true,
            "responsive_web_twitter_article_tweet_consumption_enabled": true,
            "tweet_awards_web_tipping_enabled": false,
            "responsive_web_grok_show_grok_translated_post": false,
            "responsive_web_grok_analysis_button_from_backend": false,
            "creator_subscriptions_quote_tweet_preview_enabled": false,
            "freedom_of_speech_not_reach_fetch_enabled": true,
            "standardized_nudges_misinfo": true,
            "tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled": true,
            "longform_notetweets_rich_text_read_enabled": true,
            "longform_notetweets_inline_media_enabled": true,
            "profile_label_improvements_pcf_label_in_post_enabled": true,
            "rweb_tipjar_consumption_enabled": true,
            "verified_phone_label_enabled": false,
            "responsive_web_grok_image_annotation_enabled": true,
            "responsive_web_graphql_skip_user_profile_image_extensions_enabled": false,
            "responsive_web_graphql_timeline_navigation_enabled": true,
            "responsive_web_enhance_cards_enabled": false
        };

        const TWEET_DETAIL_FIELD_TOGGLES = {
            "withArticleRichContentState": true, "withArticlePlainText": false,
            "withGrokAnalyze": false, "withDisallowedReplyControls": false
        };

        const variables = {
            "tweetId": postId, "withCommunity": false,
            "includePromotedContent": false, "withVoice": false
        };

        const apiUrl = `https://x.com/i/api/graphql/${TWEET_RESULT_BY_REST_ID_QUERY_ID}/TweetResultByRestId`;
        const url = encodeURI(`${apiUrl}?variables=${JSON.stringify(variables)}&features=${JSON.stringify(TWEET_DETAIL_FEATURES)}&fieldToggles=${JSON.stringify(TWEET_DETAIL_FIELD_TOGGLES)}`);

        const headers = createApiHeaders();
        if (!headers) {
            throw new Error('tweetResultByRestId headers not available.');
        }

        const res = await gmFetch(url, { headers, responseType: 'json' });
        if (!res.ok) throw new Error(`TweetResultByRestId failed: ${res.status}`);

        return res.json();
    };

    const fetchBookmarkSearchTimeline = async (userId, postTime) => {
        const BOOKMARK_SEARCH_TIMELINE_QUERY_ID = "6u3VcFdASPZrP2wkuU3C3A"; // 確認済みの新しいqueryId

        const BOOKMARK_SEARCH_FEATURES = {
            "rweb_video_screen_enabled": false,
            "payments_enabled": false,
            "profile_label_improvements_pcf_label_in_post_enabled": true,
            "rweb_tipjar_consumption_enabled": true,
            "verified_phone_label_enabled": false,
            "creator_subscriptions_tweet_preview_api_enabled": true,
            "responsive_web_graphql_timeline_navigation_enabled": true,
            "responsive_web_graphql_skip_user_profile_image_extensions_enabled": false,
            "premium_content_api_read_enabled": false,
            "communities_web_enable_tweet_community_results_fetch": true,
            "c9s_tweet_anatomy_moderator_badge_enabled": true,
            "responsive_web_grok_analyze_button_fetch_trends_enabled": false,
            "responsive_web_grok_analyze_post_followups_enabled": true,
            "responsive_web_jetfuel_frame": true,
            "responsive_web_grok_share_attachment_enabled": true,
            "articles_preview_enabled": true,
            "responsive_web_edit_tweet_api_enabled": true,
            "graphql_is_translatable_rweb_tweet_is_translatable_enabled": true,
            "view_counts_everywhere_api_enabled": true,
            "longform_notetweets_consumption_enabled": true,
            "responsive_web_twitter_article_tweet_consumption_enabled": true,
            "tweet_awards_web_tipping_enabled": false,
            "responsive_web_grok_show_grok_translated_post": false,
            "responsive_web_grok_analysis_button_from_backend": false,
            "creator_subscriptions_quote_tweet_preview_enabled": false,
            "freedom_of_speech_not_reach_fetch_enabled": true,
            "standardized_nudges_misinfo": true,
            "tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled": true,
            "longform_notetweets_rich_text_read_enabled": true,
            "longform_notetweets_inline_media_enabled": true,
            "responsive_web_grok_image_annotation_enabled": true,
            "responsive_web_grok_community_note_auto_translation_is_enabled": false,
            "responsive_web_enhance_cards_enabled": false
        };

        const formattedSinceTime = dayjs(postTime).utc().format('YYYY-MM-DD_HH:mm:ss_UTC');
        const formattedUntilTime = dayjs(postTime).utc().add(1, 'second').format('YYYY-MM-DD_HH:mm:ss_UTC');
        const rawQuery = `from:${userId} since:${formattedSinceTime} until:${formattedUntilTime}`;
        const variables = { "rawQuery": rawQuery, "count": 20 };

        const apiUrl = `https://x.com/i/api/graphql/${BOOKMARK_SEARCH_TIMELINE_QUERY_ID}/BookmarkSearchTimeline`;
        const url = encodeURI(`${apiUrl}?variables=${JSON.stringify(variables)}&features=${JSON.stringify(BOOKMARK_SEARCH_FEATURES)}`);

        const headers = createApiHeaders();
        if (!headers) {
            throw new Error('BookmarkSearchTimeline headers not available.');
        }

        const res = await gmFetch(url, { headers, responseType: 'json' });
        if (!res.ok) throw new Error(`BookmarkSearchTimeline failed: ${res.status}`);

        return res.json();
    };

    const twdlcss = `
    span[id^="ezoic-pub-ad-placeholder-"], .ez-sidebar-wall, span[data-ez-ph-id], .ez-sidebar-wall-ad, .ez-sidebar-wall {display:none !important}
    .tmd-down {display: inline-grid; place-items: center; flex: none; width: 36px; height: 36px; border: 0; border-radius: 50%; padding: 0; background: transparent; color: var(--x-text-secondary, inherit); cursor: pointer;}
    .tmd-down:hover {color: #1d9bf0; background-color: rgba(29, 155, 240, 0.1);}
    .tmd-down:active {background-color: rgba(29, 155, 240, 0.2);}
    .tmd-down g {display: none;}
    .tmd-down.download g.download, .tmd-down.loading g.loading, .tmd-down.failed g.failed, .tmd-down.completed g.completed {display: unset;}
    .tmd-down.loading svg g.loading {animation: spin 1s linear infinite !important; transform-box: fill-box; transform-origin: center;}
    @keyframes spin {0% {transform: rotate(0deg);} 100% {transform: rotate(360deg);}}
    .tweet-detail-action-item {width: 20% !important;}
    `;
    const newStyle = document.createElement('style');
    newStyle.id = 'twdlcss';
    newStyle.innerHTML = twdlcss;
    document.head.parentNode.insertBefore(newStyle, document.head);

    const getNoImageMessage = () => {
        const lang = getCurrentLanguage();
        return lang === 'ja' ? "このツイートには画像または動画がありません！" : "There is no image or video in this tweet!";
    };

    const getAlreadyBookmarkedMessage = () => {
        const lang = getCurrentLanguage();
        if (lang === 'ja') {
            return window.confirm('この投稿は既にダウンロードされています。\nダウンロードを続行しますか？');
        } else {
            return window.confirm('This post is already downloaded.\nDo you want to continue downloading?');
        }
    };

    const status = (btn, css) => {
        btn.classList.remove('download', 'loading', 'failed', 'completed');
        if (css) btn.classList.add(css);
    };

    const getValidMediaElements = (tweet, group) => {
        const articleSelector = 'article, [role="article"]';
        // X can wrap the post in an extra article. The action bar sits inside the actual post.
        const actionArticle = group?.closest(articleSelector);
        const content = actionArticle && tweet.contains(actionArticle) ? actionArticle : tweet;
        const images = [], videos = [], gifs = new Set();
        const previewSelector = '[data-testid="previewInterstitial"], [data-testid="videoPlayer"], [role="group"][data-press-control]';

        for (const media of content.querySelectorAll('img[src], video')) {
            if (media.closest(articleSelector) !== content || media.closest('div[tabindex="0"][role="link"]')) continue;

            const isVideo = media.tagName === 'VIDEO';
            const src = (isVideo && media.currentSrc) || media.src;
            const poster = isVideo ? media.poster : src;
            const gifThumb = poster?.match(/^https:\/\/pbs\.twimg\.com\/tweet_video_thumb\/([^/.?]+)(?:[.?]|$)/);
            const isVideoPreview = media.closest(previewSelector);

            if (isVideo && src.startsWith('https://video.twimg.com/tweet_video/')) {
                gifs.add(src);
            } else if (gifThumb && (isVideo || isVideoPreview)) {
                gifs.add(`https://video.twimg.com/tweet_video/${gifThumb[1]}.mp4`);
            } else if (isVideo || (isVideoPreview && /^https:\/\/pbs\.twimg\.com\/(?:ext_tw_video_thumb|amplify_(?:tw_)?video_thumb|media)\//.test(poster))) {
                videos.push(media);
            } else if (!isVideoPreview && src.startsWith('https://pbs.twimg.com/media/')) {
                images.push(media);
            }
        }
        return { images, videos, gifURLs: [...gifs] };
    };

    const getTweetFilenameElements = (url, cell) => {
        const match = url.match(tweetUrlPattern);
        if (!match) return null;

        const [, userId, postId] = match;
        const userNameContainer = cell.querySelector('[data-testid="User-Name"] div[dir="ltr"] span, [id$="-author"] a');
        const userName = userNameContainer
            ? Array.from(userNameContainer.childNodes, node => node.tagName === 'IMG' ? node.alt : node.textContent).join('').trim()
            : '';
        const postTimeElement = cell.querySelector('a[href*="/status/"] time');
        // The new timeline prints a relative time without a <time> element. Snowflake IDs encode the creation time.
        const snowflakeTime = new Date(Number((BigInt(postId) >> 22n) + 1288834974657n));

        return {
            userId,
            userName: userName || 'unknown',
            postId,
            postTime: postTimeElement?.getAttribute('datetime') || (postId.length >= 15 ? snowflakeTime.toISOString() : 'unknown')
        };
    };

    const getMediaURLs = async (cell, filenameElements) => {
        const mediaElems = getValidMediaElements(cell, getActionGroup(cell));
        const imageURLs = mediaElems.images.map(img => img.src.includes("name=") ? img.src.replace(/name=.*/ig, 'name=4096x4096') : img.src);
        const { gifURLs } = mediaElems;
        let videoURLs = [];

        if (mediaElems.videos.length > 0) {
            const tweet_res = await fetchTweetDetailWithGraphQL(filenameElements.postId);
            if (!tweet_res.data) return { imageURLs: [], gifURLs: [], videoURLs: [] };
            const tweet_result = tweet_res.data.tweetResult.result;
            const tweet_obj = tweet_result.tweet || tweet_result;
            tweet_obj.extended_entities = tweet_obj.extended_entities || tweet_obj.legacy?.extended_entities;
            const extEntities = tweet_obj.extended_entities;

            if (extEntities?.media) {
                videoURLs = extEntities.media
                    .filter(media => media.type === 'video' && media.video_info?.variants)
                    .map(media => media.video_info.variants.filter(variant => variant.content_type === 'video/mp4').reduce((prev, current) => (prev.bitrate > current.bitrate) ? prev : current, media.video_info.variants[0])?.url)
                    .filter(url => url);
            } else if (tweet_obj.card?.legacy?.binding_values) {
                const unifiedCardBinding = tweet_obj.card.legacy.binding_values.find(bv => bv.key === 'unified_card');
                if (unifiedCardBinding?.value?.string_value) {
                    try {
                        const unifiedCard = JSON.parse(unifiedCardBinding.value.string_value);
                        if (unifiedCard.media_entities) {
                            videoURLs = Object.values(unifiedCard.media_entities)
                                .filter(media => media.type === 'video' && media.video_info?.variants)
                                .map(media => media.video_info.variants.filter(variant => variant.content_type === 'video/mp4').reduce((prev, current) => (prev.bitrate > current.bitrate) ? prev : current, media.video_info.variants[0])?.url)
                                .filter(url => url);
                        }
                    } catch (e) {
                        console.error("Error parsing unified_card JSON:", e);
                    }
                }
            }
        }
        return { imageURLs: imageURLs, gifURLs: gifURLs, videoURLs: videoURLs };
    };

    const checkBookmarkStatus = async (userId, postId, postTime) => {
        if (!enableDownloadHistorykSync) return false;

        try {
            const bookmarkData = await fetchBookmarkSearchTimeline(userId, postTime);
            if (!bookmarkData.data) {
                console.log("ブックマーク状態の確認に失敗　APIなし");
                return false;
            }
            const instructions = bookmarkData.data.search_by_raw_query.bookmarks_search_timeline.timeline.instructions;
            if (!instructions) return false;

            for (const instruction of instructions) {
                if (instruction.type === 'TimelineAddEntries' && instruction.entries) {
                    for (const entry of instruction.entries) {
                        if (entry.entryId && entry.entryId === `tweet-${postId}`) {
                            return true;
                        }
                    }
                }
            }
            return false;
        } catch (error) {
            console.error("ブックマーク状態の確認に失敗:", error);
            return false;
        }
    };

    const clickBookmarkButton = (cell) => {
        if (!enableDownloadHistorykSync) return;
        const button = getBookmarkButton(getActionGroup(cell));
        if (button && !isBookmarked(button)) button.click();
    };

    const waitForBookmarkStateChange = (cell) => {
        return new Promise(resolve => {
            if (!enableDownloadHistorykSync || !isAppleMobile) {
                resolve();
                return;
            }
            const group = getActionGroup(cell);
            const button = getBookmarkButton(group);
            if (!button || isBookmarked(button)) {
                resolve();
                return;
            }
            const observer = new MutationObserver(() => {
                if (isBookmarked(getBookmarkButton(group))) {
                    observer.disconnect();
                    setTimeout(resolve, 500);
                }
            });
            observer.observe(group, { childList: true, subtree: true, attributeFilter: ['data-testid', 'aria-pressed'] });
        });
    };

    const blobToDataURL = (blob) => {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    };

    const downloadZipArchive = async (blobs, filenameElements, mediaURLs, cell, bookmarkPromise) => {
        const files = {};
        const filenames = blobs.map((_, index) => {
            const mediaInfo = getMediaInfoFromUrl(mediaURLs[index]);
            return generateFilename(filenameElements, mediaInfo.typeLabel, index + 1, mediaInfo.ext);
        });
        const uint8Arrays = await Promise.all(blobs.map(blob => blobToUint8Array(blob)));
        uint8Arrays.forEach((uint8Array, index) => {
            files[filenames[index]] = uint8Array;
        });

        const zipData = await new Promise((resolve, reject) => {
            fflate.zip(files, { level: 0 }, (err, zipData) => {
                if (err) {
                    console.error("ZIP archive creation failed:", err);
                    alert("ZIPファイルの作成に失敗しました。");
                    reject(err);
                } else {
                    resolve(zipData);
                }
            });
        });

        const zipBlob = new Blob([zipData], { type: 'application/zip' });
        const a = document.createElement("a");
        a.download = generateFilename(filenameElements, 'medias', '', 'zip');

        if (enableDownloadHistorykSync && isAppleMobile) {
            clickBookmarkButton(cell);
            await bookmarkPromise;
        }

        if (isAppleMobile) {
            const dataUrl = await blobToDataURL(zipBlob);
            a.href = dataUrl;
        } else {
            const blobUrl = URL.createObjectURL(zipBlob);
            a.href = blobUrl;
        }

        document.body.appendChild(a);
        a.click();
        a.remove();

        if (!isAppleMobile && a.href.startsWith('blob:')) {
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }
    };

    const downloadBlobAsFile = async (blob, filename, cell, bookmarkPromise) => {
        const a = document.createElement("a");
        a.download = filename;

        if (enableDownloadHistorykSync && isAppleMobile) {
            clickBookmarkButton(cell);
            await bookmarkPromise;
        }

        if (isAppleMobile) {
            const dataUrl = await blobToDataURL(blob);
            a.href = dataUrl;
        } else {
            const blobUrl = URL.createObjectURL(blob);
            a.href = blobUrl;
        }

        document.body.appendChild(a);
        a.click();
        a.remove();

        if (!isAppleMobile && a.href.startsWith('blob:')) {
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }
    };

    const blobToUint8Array = async (blob) => {
        const arrayBuffer = await blob.arrayBuffer();
        try {
            return new Uint8Array(structuredClone(arrayBuffer));
        } catch (e) {
            return new Uint8Array(arrayBuffer);
        }
    };

    const downloadMediaWithFetchStream = async (mediaSrcURL) => {
        const headers = { 'User-Agent': userAgent };
        try {
            const res = await gmFetch(mediaSrcURL, { headers, responseType: 'blob' });
            if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
            const originalBlob = await res.blob();
            const mediaInfo = getMediaInfoFromUrl(mediaSrcURL);
            let inferredMimeType = '';
            switch (mediaInfo.ext.toLowerCase()) {
                case 'jpg': case 'jpeg': inferredMimeType = 'image/jpeg'; break;
                case 'png': inferredMimeType = 'image/png'; break;
                case 'gif': inferredMimeType = 'video/mp4'; break;
                case 'mp4': inferredMimeType = 'video/mp4'; break;
                case 'webm': inferredMimeType = 'video/webm'; break;
                default: inferredMimeType = originalBlob.type || 'application/octet-stream'; break;
            }
            if (!originalBlob.type || originalBlob.type !== inferredMimeType) {
                return new Blob([originalBlob], { type: inferredMimeType });
            }
            return originalBlob;
        } catch (error) {
            console.error("Error downloading media with fetch stream:", error);
            return null;
        }
    };

    const downloadMedia = async (imageURLs, gifURLs, videoURLs, filenameElements, btn_down, allMediaURLs, cell, bookmarkPromise) => {
        // === 输出所有下载URL到控制台 ===
        console.log('='.repeat(80));
        console.log('📥 Twitter Media Download URLs');
        console.log('='.repeat(80));
        console.log('🆔 Post ID:', filenameElements.postId);
        console.log('👤 User ID:', filenameElements.userId);
        console.log('📅 Post Time:', filenameElements.postTime);
        console.log('-'.repeat(80));

        // 输出图片URL
        if (imageURLs.length > 0) {
            console.log('🖼️  Images (' + imageURLs.length + '):', imageURLs);
            imageURLs.forEach((url, idx) => {
                console.log(`  [${idx + 1}] ${url}`);
            });
        }

        // 输出GIF URL
        if (gifURLs.length > 0) {
            console.log('🎞️  GIFs (' + gifURLs.length + '):', gifURLs);
            gifURLs.forEach((url, idx) => {
                console.log(`  [${idx + 1}] ${url}`);
            });
        }

        // 输出视频URL
        if (videoURLs.length > 0) {
            console.log('🎬 Videos (' + videoURLs.length + '):', videoURLs);
            videoURLs.forEach((url, idx) => {
                console.log(`  [${idx + 1}] ${url}`);
            });
        }

        // 输出所有URL（用于Aria2）
        console.log('-'.repeat(80));
        console.log('📋 All URLs (for Aria2):');
        allMediaURLs.forEach((url, idx) => {
            const mediaInfo = getMediaInfoFromUrl(url);
            const filename = generateFilename(filenameElements, mediaInfo.typeLabel, idx + 1, mediaInfo.ext);
            console.log(`  ${url}`);
            console.log(`    -> ${filename}`);
        });

        // 生成Aria2命令
        console.log('-'.repeat(80));
        console.log('⚡ Aria2 Download Commands:');
        allMediaURLs.forEach((url, idx) => {
            const mediaInfo = getMediaInfoFromUrl(url);
            const filename = generateFilename(filenameElements, mediaInfo.typeLabel, idx + 1, mediaInfo.ext);
            console.log(`aria2c "${url}" -o "${filename}"`);
        });
        console.log('='.repeat(80));
        // === 控制台输出结束 ===

        // === Aria2 自动下载 ===
        if (enableAria2Download) {
            console.log('\n🚀 [Aria2 Auto Download] Starting...');
            console.log('-'.repeat(80));

            const downloadResults = [];

            for (let idx = 0; idx < allMediaURLs.length; idx++) {
                const url = allMediaURLs[idx];
                const mediaInfo = getMediaInfoFromUrl(url);
                const filename = generateFilename(filenameElements, mediaInfo.typeLabel, idx + 1, mediaInfo.ext);

                console.log(`\n[${idx + 1}/${allMediaURLs.length}] Processing: ${filename}`);

                try {
                    const gid = await addToAria2(url, filename, filenameElements.userId);
                    if (gid) {
                        downloadResults.push({ success: true, filename, gid });
                    } else {
                        downloadResults.push({ success: false, filename, error: 'URL not accessible' });
                    }
                } catch (error) {
                    downloadResults.push({ success: false, filename, error: error.message });
                }
            }

            // 输出下载结果统计
            console.log('\n' + '='.repeat(80));
            console.log('📊 [Aria2 Download Summary]');
            console.log('='.repeat(80));
            const successCount = downloadResults.filter(r => r.success).length;
            const failCount = downloadResults.length - successCount;
            console.log(`✅ Success: ${successCount}/${downloadResults.length}`);
            console.log(`❌ Failed: ${failCount}/${downloadResults.length}`);

            if (successCount > 0) {
                console.log('\n📥 Added to Aria2:');
                downloadResults.filter(r => r.success).forEach(r => {
                    console.log(`  ✓ ${r.filename} (GID: ${r.gid})`);
                });
            }

            if (failCount > 0) {
                console.log('\n⚠️  Failed tasks:');
                downloadResults.filter(r => !r.success).forEach(r => {
                    console.log(`  ✗ ${r.filename} - ${r.error}`);
                });
            }
            console.log('='.repeat(80));

            // 标记为完成并添加书签
            if (successCount > 0) {
                markPostAsDownloadedIndexedDB(filenameElements.postId);
                setTimeout(() => {
                    status(btn_down, 'completed');
                    if (enableDownloadHistorykSync && !isAppleMobile) clickBookmarkButton(cell);
                }, 300);
            } else {
                status(btn_down, 'failed');
                setTimeout(() => status(btn_down, 'download'), 3000);
            }

            return; // Aria2模式下不执行浏览器下载
        }

        const mediaCount = imageURLs.length + gifURLs.length + videoURLs.length;
        if (mediaCount === 1) {
            let mediaURL = imageURLs[0] || gifURLs[0] || videoURLs[0];
            const blob = await downloadMediaWithFetchStream(mediaURL);
            if (blob) {
                const mediaInfo = getMediaInfoFromUrl(mediaURL);
                const filename = generateFilename(filenameElements, mediaInfo.typeLabel, 1, mediaInfo.ext);
                await downloadBlobAsFile(blob, filename, cell, bookmarkPromise);
                markPostAsDownloadedIndexedDB(filenameElements.postId);
                setTimeout(() => {
                    status(btn_down, 'completed');
                    if (enableDownloadHistorykSync && !isAppleMobile) clickBookmarkButton(cell);
                }, 300);
            } else {
                status(btn_down, 'failed');
                setTimeout(() => status(btn_down, 'download'), 3000);
            }
        } else if (mediaCount > 1) {
            const blobs = (await Promise.all([...imageURLs, ...gifURLs, ...videoURLs].map(url => downloadMediaWithFetchStream(url)))).filter(blob => blob);
            if (blobs.length === mediaCount) {
                if (isMobile) {
                    await downloadZipArchive(blobs, filenameElements, allMediaURLs, cell, bookmarkPromise);
                } else {
                    for (const [index, blob] of blobs.entries()) {
                        const mediaURL = allMediaURLs[index];
                        const mediaInfo = getMediaInfoFromUrl(mediaURL);
                        const filename = generateFilename(filenameElements, mediaInfo.typeLabel, index + 1, mediaInfo.ext);
                        await downloadBlobAsFile(blob, filename, cell, bookmarkPromise);
                    }
                }
                markPostAsDownloadedIndexedDB(filenameElements.postId);
                setTimeout(() => {
                    status(btn_down, 'completed');
                    if (enableDownloadHistorykSync && !isAppleMobile) clickBookmarkButton(cell);
                }, 300);
            } else {
                status(btn_down, 'failed');
                setTimeout(() => status(btn_down, 'download'), 3000);
            }
        }
    };

    const createDownloadButton = (cell, group, postId) => {
        const btn_down = document.createElement('button');
        btn_down.type = 'button';
        btn_down.className = 'tmd-down download';
        btn_down.dataset.tmdPostId = postId;
        const lang = getCurrentLanguage();
        const label = lang.startsWith('zh') ? '下载图片和视频' : lang === 'ja' ? '画像と動画をダウンロード' : 'Download images and videos';
        btn_down.title = label;
        btn_down.setAttribute('aria-label', label);

        btn_down.innerHTML = `<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
            <g class="download"><path d="M12 16 17.7 10.3 16.29 8.88 13 12.18 V2.59 h-2 v9.59 L7.7 8.88 6.29 10.3 Z M21 15l-.02 3.51c0 1.38-1.12 2.49-2.5 2.49H5.5C4.11 21 3 19.88 3 18.5V15h2v3.5c0 .28.22.5.5.5h12.98c.28 0 .5-.22.5-.5L19 15h2z" fill="currentColor" stroke="currentColor" stroke-width="0.20" stroke-linecap="round" /></g>
            <g class="loading"><circle cx="12" cy="12" r="10" fill="none" stroke="#1DA1F2" stroke-width="4" opacity="0.4" /><path d="M12,2 a10,10 0 0 1 10,10" fill="none" stroke="#1DA1F2" stroke-width="4" stroke-linecap="round" /></g>
            <g class="failed"><circle cx="12" cy="12" r="11" fill="#f33" stroke="currentColor" stroke-width="2" opacity="0.8" /><path d="M14,5 a1,1 0 0 0 -4,0 l0.5,9.5 a1.5,1.5 0 0 0 3,0 z M12,17 a2,2 0 0 0 0,4 a2,2 0 0 0 0,-4" fill="#fff" stroke="none" /></g>
            <g class="completed"><path d="M21 15l-.02 3.51c0 1.38-1.12 2.49-2.5 2.49H5.5C4.11 21 3 19.88 3 18.5V15h2v3.5c0 .28.22.5.5.5h12.98c.28 0 .5-.22.5-.5L19 15h2z M 7 10 l 3 4 q 1 1 2 0 l 8 -11 l -1.65 -1.2 l -7.35 10.1063 l -2.355 -3.14" fill="rgba(29, 161, 242, 1)" stroke="#1DA1F2" stroke-width="0.20" stroke-linecap="round" /></g>
        </svg>`;

        if (downloadedPostsCache.has(postId)) {
            status(btn_down, 'completed');
        } else if (enableDownloadHistorykSync && isBookmarked(getBookmarkButton(group))) {
            status(btn_down, 'completed');
            markPostAsDownloadedIndexedDB(postId);
        }

        btn_down.onclick = async (event) => {
            event.stopPropagation();
            if (btn_down.classList.contains('loading')) return;
            let buttonStateBeforeClick = btn_down.classList.contains('completed') ? 'completed' : 'download';
            status(btn_down, 'loading');

            const mainTweetUrl = getMainTweetUrl(cell);
            const filenameElements = getTweetFilenameElements(mainTweetUrl, cell);
            if (!filenameElements) {
                alert("ツイート情報を取得できませんでした。");
                status(btn_down, 'download');
                return;
            }

            if (enableDownloadHistorykSync && buttonStateBeforeClick !== 'completed') {
                const isAlreadyBookmarked = await checkBookmarkStatus(filenameElements.userId, filenameElements.postId, filenameElements.postTime);
                if (isAlreadyBookmarked) {
                    if (!getAlreadyBookmarkedMessage()) {
                        status(btn_down, 'completed');
                        markPostAsDownloadedIndexedDB(filenameElements.postId);
                        return;
                    }
                }
            }

            let mediaData;
            try {
                mediaData = await getMediaURLs(cell, filenameElements);
            } catch (error) {
                console.error('[X Media Downloader] Failed to resolve media URLs:', error);
                status(btn_down, 'failed');
                setTimeout(() => status(btn_down, buttonStateBeforeClick), 3000);
                return;
            }
            const mediaUrls = [...mediaData.imageURLs, ...mediaData.gifURLs, ...mediaData.videoURLs];
            if (mediaUrls.length === 0) {
                alert(getNoImageMessage());
                status(btn_down, 'download');
                return;
            }
            const bookmarkPromise = waitForBookmarkStateChange(cell);
            downloadMedia(mediaData.imageURLs, mediaData.gifURLs, mediaData.videoURLs, filenameElements, btn_down, mediaUrls, cell, bookmarkPromise);
        };

        const shareButton = group.querySelector('button[data-engagement-action="share"]');
        if (shareButton) {
            shareButton.after(btn_down);
        } else if (group.tagName === 'UL') {
            const item = document.createElement('li');
            item.className = group.lastElementChild?.className || '';
            item.append(btn_down);
            group.append(item);
        } else {
            group.append(btn_down);
        }
    };

    const processArticles = () => {
        document.querySelectorAll(tweetSelector).forEach(tweet => {
            const postId = getMainTweetUrl(tweet).match(tweetUrlPattern)?.[2];
            const group = getActionGroup(tweet);
            if (!postId || !group) return;

            const existingButton = group.querySelector('.tmd-down');
            if (existingButton?.dataset.tmdPostId === postId) return;
            if (existingButton) {
                (existingButton.closest('li') && group.tagName === 'UL' ? existingButton.parentElement : existingButton).remove();
            }

            const { images, videos, gifURLs } = getValidMediaElements(tweet, group);
            if (images.length || videos.length || gifURLs.length) createDownloadButton(tweet, group, postId);
        });
    };

    let scanFrame = null;
    const scheduleScan = () => {
        if (scanFrame !== null) return;
        scanFrame = requestAnimationFrame(() => {
            scanFrame = null;
            processArticles();
        });
    };
    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['src', 'poster', 'href', 'data-href', 'data-testid', 'data-engagement-action'] });
    window.addEventListener('popstate', scheduleScan);
    window.addEventListener('hashchange', scheduleScan);
    processArticles();

})();

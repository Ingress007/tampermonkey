# Tampermonkey Scripts Collection

油猴脚本集合，包含多个实用的浏览器增强脚本。

## 脚本列表

### 1. X/Twitter 媒体批量下载器 (X-Media-Downloader.js)

一键下载 X/Twitter 的图片、视频和 GIF，支持 iPhone/Android。

**主要功能：**
- 一键下载推文中的所有媒体（图片、视频、GIF）
- 自定义文件名格式（用户ID、帖子ID、时间等）
- 支持移动端通过 ZIP 批量下载
- 下载历史与书签同步
- 支持 Aria2 RPC 自动下载
- 多语言支持（日语、英语、中文）

**适用站点：** `https://twitter.com/*` `https://x.com/*`

**依赖库：**
- fflate (ZIP压缩)
- dayjs (时间处理)

---

### 2. 哔哩哔哩超级助手 (bilibili-tools.js)

B站视频下载、一键三连、自动签到等功能的综合助手。

**主要功能：**
- 视频下载（支持单P和多P批量下载）
- 一键三连（点赞、投币、收藏）
- 自动签到领取瓜子辣条
- 浏览记录提示
- 视频描述文本网址转链接
- 支持 Aria2/Motrix RPC 下载

**适用站点：** `https://www.bilibili.com/*` `https://space.bilibili.com/*` 等

---

### 3. X批量工具 (X-Batch-Tools.js)

批量操作 X/Twitter 帖子，支持点赞、收藏、转帖、获取链接、解析下载。

**主要功能：**
- 批量点赞、收藏、转帖
- 批量获取分享链接
- 自动滚动加载更多内容
- 媒体解析下载（预览+批量选择）
- 支持 Aria2 RPC 推送下载
- 可配置 RPC 地址、密钥、下载路径

**适用站点：** `https://x.com/*` `https://twitter.com/*`

**媒体解析API：**
- fxtwitter API
- vxtwitter API (备用)

---

### 4. PikPak网盘助手增强版 (pikpak-plus.js)

PikPak网盘增强工具，支持推送文件夹到 Aria2。

**主要功能：**
- 批量选择文件/文件夹下载
- 推送到 Aria2 RPC 下载
- 支持文件夹递归扫描
- 文件排序（名称、时间、大小、类型）
- Aria2 连接状态检测
- 自定义下载参数

**适用站点：** `https://mypikpak.com/*`

**技术栈：**
- Vue 3 组件化界面

---

### 5. X 评论关键词屏蔽助手 (X-Comment-MuteWords.js)

在 X 帖子评论区一键提取评论关键词，加入 X 屏蔽词（Muted words）。

**主要功能：**
- 每条评论右上角注入屏蔽按钮，位置在 **Grok 图标左侧**（Grok 懒加载完成后自动归位）
- **第一条评论**内有内联批量按钮（图标 + 计数），一键处理最近 10 条评论
- 中文分词 + 组合，优先级：**完整句 > 组合句 > 单个词**
- 噪音容忍拼接：`加。微。信` / `加-微-信` / `加😀微😀信` → `加微信`
- 内置垃圾词词典（微信、私信、代充、货源、裸聊…）
- 自动识别并跳过「翻译来自 XXX」的机翻评论
- 已屏蔽词自动去重（5 分钟缓存），内置 30 次/窗口限流保护

**适用站点：** `https://x.com/*` `https://twitter.com/*`

> 注：X 的屏蔽词只提供网页端私有接口（`/i/api/1.1/mutes/keywords/create.json`），且强制要求 `x-client-transaction-id` 反爬头；脚本内已实现该头的生成器（不含外部依赖）。

---

## Aria2 配置说明

多个脚本支持 Aria2 RPC 下载，通用配置：

| 参数 | 说明 | 默认值 |
|------|------|--------|
| RPC地址 | Aria2 JSON-RPC 服务地址 | `http://10.0.0.1:6800/jsonrpc` |
| RPC密钥 | Aria2 rpc-secret 设置的密钥 | 空 |
| 下载路径 | 文件保存目录 | `/mnt/sda1/download/X` |

**推荐下载工具：**
- [Motrix](https://motrix.app/zh-CN/) - 跨平台下载管理器
- [AriaNgGUI](https://github.com/Xmader/aria-ng-gui) - Aria2 GUI客户端

---

## 安装方法

1. 安装浏览器扩展：[Tampermonkey](https://www.tampermonkey.net/)
2. 打开本仓库的 `.js` 文件，或把内容粘贴进 Tampermonkey 新建脚本，Tampermonkey 会自动识别并安装
3. 两个 X 脚本的 `@updateURL` 已指向本仓库，推送到 `main` 后即可自动检查更新：

   ```
   https://raw.githubusercontent.com/Ingress007/tampermonkey/main/X-Media-Downloader.js
   https://raw.githubusercontent.com/Ingress007/tampermonkey/main/X-Comment-MuteWords.js
   ```

---

## 许可证

- X-Media-Downloader: MIT（原 Twitter-Media-Downloader，原作者 Azuki）
- X-Comment-MuteWords: MIT
- bilibili-tools: AGPL License
- X-Batch-Tools: MIT
- pikpak-plus: MIT

---

## 贡献

欢迎提交 Issue 和 Pull Request 改进脚本功能。
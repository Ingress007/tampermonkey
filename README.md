# Tampermonkey Scripts Collection

油猴脚本集合，包含多个实用的浏览器增强脚本。

## 脚本列表

### 1. X/Twitter 媒体批量下载器 (Twitter-Media-Downloader.js)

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
2. 点击脚本文件，Tampermonkey 会自动识别并安装
3. 或从 [Greasy Fork](https://greasyfork.org/) 搜索安装

---

## 许可证

- Twitter-Media-Downloader: MIT
- bilibili-tools: AGPL License
- X-Batch-Tools: MIT
- pikpak-plus: MIT

---

## 贡献

欢迎提交 Issue 和 Pull Request 改进脚本功能。
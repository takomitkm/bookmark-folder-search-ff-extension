# Phase 2：Firefox 原生 API 覆盖审计

> 输入：`docs/phase1-sample-manifest-audit.md`（QBF v11.8.1 样本取证）。
> 数据源：MDN WebExtensions API 文档 + MDN **browser-compat-data**（`mdn/browser-compat-data` main 分支，2026-12-29 拉取，`webextensions/api/*.json`），本地留存 `.tmp/bcd.json`。
> 适配基线：QBF 11.8.1 声明 `strict_min_version 142.0`；版本号 = Firefox 首次支持版本。

## 1. 官方 API 能力表（任务书 §1 必查项，仅列与本项目相关者）

### 1.1 书签系统 `bookmarks`（本项目核心）

文档：<https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/bookmarks>

| API | Firefox 自 | 备注（BCD / MDN） |
|---|---|---|
| `bookmarks.create` | 45 | 可传 `parentId` / `title` / `url` / `index` / `type` |
| `bookmarks.get` | 45 | 按 id 取节点 |
| `bookmarks.getChildren` | 45 | 取直接子节点 |
| `bookmarks.getRecent` | 47 | 最近添加 |
| `bookmarks.getSubTree` | 45 | 取子树（含 `children`） |
| `bookmarks.getTree` | 45 | 整棵树 |
| `bookmarks.move` | 45 | 移动（改父/改位） |
| `bookmarks.remove` | 45 | 删书签或**空文件夹** |
| `bookmarks.removeTree` | 47 | 递归删文件夹树 |
| `bookmarks.search` | 47 | 语义见 §1.1.1（**不是全文检索**） |
| `bookmarks.update` | 45 | 改 title / url（文件夹改名） |
| `onCreated` / `onChanged` / `onMoved` / `onRemoved` | 52 | 支持；`onChanged` 仅 title/url 变更触发 |
| `onChildrenReordered` | **不支持**（BCD `false`） | 用户 UI 排序不会通知扩展；需读 `getChildren` 或 `onMoved` 对比 `index` |
| `onImportBegan` / `onImportEnded` | **不支持**（BCD `false`） | 无法感知导入会话；需自行 debounce `onCreated` 批量事件 |

**书签 API 边界（来自 MDN 原文核对）**：

- 根节点不可改：对 root 的 create/modify/delete 抛 `"The bookmark root cannot be modified"`。
- `bookmarks.search(query|{query,url,title})` 语义：
  - `query` / 字符串：空格分词，**每词都须是 title 或 URL 的子串**（AND，大小写不敏感）；
  - `url` 属性：**精确**匹配（忽略尾斜杠，大小写不敏感）；`title` 属性：**精确**匹配且**大小写敏感**；
  - 返回 array of `BookmarkTreeNode`，**按节点创建顺序**；**不含 `children` 字段**（文件夹节点也不带）；
  - 能搜到文件夹，但**只按文件夹自身 title 匹配**；**不支持完整路径搜索**（祖先目录名不参与）；
  - 没有结果上限/分页参数的文档化说明。
- **没有公开 API 可打开 Firefox 原生「添加/编辑书签」弹窗或 Library UI**（MDN bookmarks 页面整个 API 面只有数据级 CRUD + 事件）。任务书 §2 的边界成立：保留 QBF 自己的文件夹选择 UI，保存调用 `bookmarks.create`。

### 1.2 标签页与窗口

- `tabs`: `query/get/update/create/remove/sendMessage/executeScript` 45，`move` 46，`duplicate` 47，事件 `onActivated/onUpdated/onRemoved/onAttached/onDetached/onMoved` 45，`onHighlighted` 63。
  - `tabs.executeScript`：MV2 专属（BCD 注）；MV3 用 `scripting.executeScript`（102+）。QBF 是 MV2 → 走 `tabs.executeScript`。
  - 读 `Tab.url` / `Tab.title` 需 `tabs` 权限或 host permission；QBF 两样都有。
- `windows`: `get/getCurrent/getLastFocused/getAll/create/update/remove` 45，`onCreated/onRemoved/onFocusChanged` 45（`create` 注：`url` 与 `tabId` 互斥）。

### 1.3 历史与最近关闭

- `history`: `search/addUrl/deleteUrl/deleteRange` 49，`onVisited` 50。
- `sessions`: `getRecentlyClosed` 52，`restore` 52，`onChanged` 53。

### 1.4 浏览器 UI 集成

| API | Firefox 自 | 要点 |
|---|---|---|
| `browserAction.*`（MV2） | 45 | `openPopup` 57；**FF 149 之前需要用户手势**（QBF 最低 142 → 是约束）；`windowId` 参数 108+ |
| `action.*`（MV3） | 109 | QBF 用 MV2，不涉及 |
| `pageAction.*` | 45 | QBF 不用 |
| `sidebarAction.open/close` | 57 | Firefox 提供的是 open/close/toggle，不是 show/hide；QBF **没有** sidebar_action |
| `menus.create/update/removeAll/onClicked` | 55 | `update/remove` 自 FF 136 起对不存在项报错 |
| `commands.getAll` | 48 | |
| `commands.update` | 60 | 可在扩展内改快捷键（QBF 用法见 Phase 1 §5） |
| `commands.onChanged` | 115 | |
| `commands.openShortcutSettings` | 137 | QBF 用（3 处） |
| `omnibox.*` | 52 | **Firefox 支持**（QBF 未用） |
| `notifications.create/clear/getAll/onClosed` | 45 | `update` / `onButtonClicked` 在 Firefox **不支持**（BCD `false`）；QBF 未用 |

### 1.5 脚本注入与消息

- `tabs.executeScript` 45（MV2）；`scripting.executeScript/insertCSS/registerContentScripts` 102+（MV3 风格）；content scripts 标准能力。
- `runtime.sendMessage/onMessage/connect/onConnect` 45。
- QBF 无 `content_scripts` 声明，只在 `utils-shared.js:313-316` 用一次 `tabs.executeScript` 读页面文本（需 host 权限 `*://*/*`）。

### 1.6 存储、权限、运行时、定时器

- `storage.local` 45、`storage.sync` 53、`storage.session` 115、`storage.onChanged` 45。
- `permissions.contains/request/remove` 55，`onAdded/onRemoved` 77。
- `runtime`: `sendMessage/onMessage/connect/onConnect/getURL/getManifest/getPlatformInfo/getBackgroundPage` 45，`getBrowserInfo` 51，`onStartup/onInstalled` 52，`openOptionsPage` 48。
- `alarms.create/clear/clearAll/getAll/get/onAlarm` 45。

### 1.7 其它（任务书 §1.7 表，按实际关联度）

| API | Firefox 自 | QBF 用了吗 | 结论 |
|---|---|---|---|
| `tabGroups.query/get/update/move/onUpdated` | **139** | 用（`tabGroups.query` ×2，popup.js） | 原生足够；QBF min 142 兼容 |
| `downloads.download` | 47 | 用（可选权限 `downloads`，3+3 处） | 原生足够（快照导出） |
| `topSites.get` | 52 | 否 | 不需要 |
| `search.get/search` | 63 | 否 | 不需要 |
| `publicSuffix.getDomain` | **153** | 否 | 高于 QBF 最低 142；不需要 |
| `i18n.*` | 45+ | **否**（无 `_locales`，硬编码英文） | 重实现不强制 i18n |
| `theme.getCurrent` | 58 | 否 | 不需要 |
| `contextualIdentities.*` | 53+ | 否 | 不需要 |
| `webNavigation.*` | 45+ | 否 | 不需要 |
| `find.find` | 57 | 否 | 不需要 |
| `idle.*` | 45+ | 否 | 不需要 |
| `management.getAll` | 55 | 否 | 不需要 |
| `browserSettings.*` | 57+（部分成员名未在 BCD 列出） | 否 | 不需要 |

## 2. QBF 功能 ↔ 原生 API 映射（覆盖矩阵，任务书 §6）

| 功能 | Firefox 原生 API（文档） | 原生是否足够 | QBF 是否有额外逻辑（证据） | 需要逆向什么 |
|---|---|---|---|---|
| 保存当前页面 | `tabs.query` + `bookmarks.create`（API §1.1/§1.2） | **足够**（基础保存） | 有：文件夹选择器 UI、标题编辑、保存前校验、`saveCloseDelay`/`enterSaveDelay`、图标着色、推荐 | 仅保存前后交互（Phase 3） |
| 搜索书签 | `bookmarks.search` | **部分**：仅 title/URL 子串+精确匹配，无路径、无权重、无范围过滤、按创建序 | 有：`search-shared.js` 581 行 + `index-shared.js` 328 行（path/顺序/归一化 `stripDiacritics`）；`scopeBtn` "Scope and sort" | 搜索范围/排序/路径匹配/触发时机（Phase 3）+ 原生能力实验（Phase 4） |
| 搜索文件夹（路径） | `bookmarks.search` 只匹配文件夹自身 title | **不足**（无完整路径匹配） | 有：index-shared 的 `chainOf`/路径段** | 路径映射与匹配规则（Phase 3） |
| 文件夹树 | `bookmarks.getTree` / `getChildren` / `getSubTree` | **足够** | 有：树 UI（`#treeSection`）、大文件夹保护（`largeFolderGuard`） | 仅 UI/交互 |
| 创建文件夹 | `bookmarks.create({parentId,title})` | **足够** | 有：UI 内嵌流程（待 Phase 3 确认） | UI |
| 移动书签 | `bookmarks.move` | **足够** | 有？Undo 联动（待 Phase 3）；Find 模式 Move | 是否有额外规则 |
| 修改书签/文件夹名 | `bookmarks.update` | **足够** | 有：Find 模式 Rename 交互 | 是否有额外规则 |
| 删除书签 | `bookmarks.remove` | **足够** | 有：Undo、删除确认保持键（`deleteHoldDelay`、`skipDeleteConfirm`） | Undo/确认语义 |
| 删除文件夹树 | `bookmarks.removeTree` | **足够** | 有：同上 + 空文件夹判断 | Undo/确认语义 |
| 当前标签页/标签页列表 | `tabs.query` / `tabs.get` / `tabs.create` / `tabs.update` / `tabs.move` / `tabs.remove` | **足够** | 有：标签页列表 UI、已书签标记、tab 组名（`tabGroups.query`） | 展示/排序/交互 |
| 历史记录 | `history.search` | **足够**（数据） | 有：按天分组、过滤/展示（popup.js M History） | 过滤和展示规则 |
| 最近关闭 | `sessions.getRecentlyClosed` + `sessions.restore` | **足够**（数据） | 有：按天展示、与 Tabs 模式联动 | 展示行为 |
| 快捷键（注册） | `commands`（`getAll`/`update`/`onChanged`/`openShortcutSettings`） | **足够** | 有：扩展内快捷键设置视图（`shortcutsView`、`customShortcuts`） | 键位/动作/UI |
| 上下文菜单 | `menus`（create/update/onClicked） | **足够** | 有：2 项（`Open Quick Bookmark Filer`、`Save URL as bookmark`） | 菜单内容与动作 |
| 工具栏按钮 / Popup | `browser_action`（default_popup = quicksave.html；`openPopup` 57） | 提供入口 | 有：Quick Save 弹窗 UI 全量 | QBF UI |
| Sidebar | `sidebarAction`（存在） | 存在但 **QBF 没有使用** | — | 不需要 |
| 持久化设置 | `storage.local/session/onChanged` | **基础能力足够** | 有：约 50+ 键 schema（`WINDOW_KEYS`）、迁移/导出 `EXPORT_ONLY_KEYS` | 数据结构/schema/迁移 |
| 文件夹推荐 | **无原生 API** | **不足** | 有：`guessAhead`/`guessSoon`、页面文本 stems（`tabs.executeScript`）、`folderUsageCounts`/`recentFolders` | 触发时机、输入、学习反馈（Phase 3/4） |
| Undo | **无原生 API** | **不足** | 有：`undoBtn`/`qsUndoBtn`、"⌘Z" | 语义、持久化、边界（Phase 3） |
| 快照备份 | 原语：`alarms` + `storage` + `bookmarks.getTree` + `downloads.download` | 原语足够 | 有：每日 `qbf-snapshot` alarm（03:00）、漏跑补跑、`qbfSnapshot_*` 格式、保留策略 `snapshotRetention`、自动下载 `snapshotAutoDownload` | 格式/时机/保留/恢复（Phase 3） |
| 工具栏图标状态 | `browserAction.setIcon`（45） | 足够 | 有：canvas 绘制、`setIconColor`、`updateIconForTab`（"saved page green mark"） | 状态机（哪些页/颜色） |
| 剪贴板读 URL | 权限 `clipboardRead` + `navigator.clipboard.readText`（非 `browser.*`） | 足够 | 有：剪贴板按钮/粘贴处理 | 交互 |
| 非标签页地址取标题 | host permission `*://*/*` + `fetch()` | 足够 | 有：`fetchTitleStreamed` + 流式解析 HTML `<title>`/meta | 触发/缓存规则 |
| URL-as-Tab / nbm 模式 | `tabs.create` + `bookmarks.create` | 原语足够 | 有：`toggle-url-as-tab`、`urlAsTabOpensIn` 设置、quicksave `nbm*` 状态 | 完整语义（Phase 3） |
| Quick Tabs 面板 | `tabs.query` + `tabGroups.query` | 足够 | 有：`qtResults`/`qtSearch`、`toggle-quicktab` | UI |
| 设置导入/导出 | `storage` + `downloads` + 文件读 | 原语足够 | 有：`EXPORT_ONLY_KEYS`、`snapshotBundleSettings` | 格式 |

## 3. 原生 API 已经完全覆盖（**不需要逆向底层实现**）

- 书签 CRUD：`create` / `update` / `move` / `remove` / `removeTree`（含空文件夹约束、root 不可改）。
- 树/子节点/最近：`getTree` / `getSubTree` / `getChildren` / `getRecent` / `get`。
- 外部变化监听：`onCreated` / `onChanged` / `onMoved` / `onRemoved`（注意 `onChildrenReordered` 与 `onImportBegan/Ended` Firefox **不支持**，批量导入需自行 debounce；QBF 的 `scheduleRebuild` 正属此类）。
- 标签页/窗口：`tabs.*`、`windows.*`（含 `tabGroups.query` 139+）。
- 历史/最近关闭：`history.search`、`sessions.getRecentlyClosed`/`restore`。
- 快捷键：`commands.*`（含 `update` 60+、`onChanged` 115+、`openShortcutSettings` 137+）。
- 菜单：`menus.*`。入口：`browser_action`（`openPopup` 57+，FF<149 需用户手势）。
- 存储：`storage.local` / `storage.session`(115+) / `storage.onChanged`。
- 定时：`alarms.*`（`periodInMinutes` 每日）。
- 权限：`permissions.contains/request`。
- 通知：`notifications.create/clear/getAll/onClosed`（QBF 未用）。
- 地址栏：`omnibox`（Firefox 52+，QBF 未用）。
- 脚本注入：`tabs.executeScript`（MV2 专属）或会话级 `scripting.executeScript`(102+)。

→ 这些只做「调用 + QBF 独有 UI/规则」，**不自行实现存储/树/监听/引擎**（任务书 §4）。

## 4. 原生 API 不足或没有（**必须保留 QBF 自有逻辑或新实现**）

| 缺口 | 原因（证据） | 归属 |
|---|---|---|
| 完整**路径**搜索 | `bookmarks.search` 只匹配节点自身 title/url；祖先目录不参与（MDN） | QBF `index-shared.js` 路径映射/`chainOf` |
| 搜索结果排序/相关性/模糊/大小写/变音符 | 原生不提供权重、不提供排序（返回创建序）；`title` 精确匹配大小写敏感 | QBF `search-shared.js`、`stripDiacritics` |
| 文件夹范围过滤（在 X 文件夹内搜） | 原生无 scope 参数 | QBF `scopeBtn`/Scope 逻辑 |
| 文件夹推荐 | 无原生 API | QBF `guessAhead`/`guessSoon` + 页面文本 + `folderUsageCounts` |
| Undo / Redo | 无原生事务/撤销 | QBF 自定义（Phase 3 查语义） |
| 快照/备份格式与调度策略 | `alarms` 只是定时器，格式/保留/补跑为 QBF 逻辑 | QBF `backgroundCaptureSnapshot` 等 |
| 打开 Firefox 原生「编辑书签」弹窗 | **无公开 API**（MDN bookmarks 全量确认） | 必须自带 UI（任务书 §2 允许） |
| 批量导入事件 | Firefox 不支持 `onImportBegan/Ended`（BCD false） | 自行 debounce `onCreated` |
| 用户排序事件 | Firefox 不支持 `onChildrenReordered`（BCD false） | 用 `onMoved`/重读 children |
| `notifications.update` / `onButtonClicked` | Firefox 不支持 | 不需要（QBF 未用通知） |
| `publicSuffix.getDomain` | FF 153+（高于 QBF 最低 142） | 不需要 |

## 5. 需要实验验证的清单（→ Phase 4 动态验证）

| # | 实验 | 为什么（现有结论只是文档/静态） |
|---|---|---|
| E1 | `bookmarks.search()` 实测：title 子串、URL 子串、文件夹名、**中文/日文**、大小写、特殊字符、空结果、同名文件夹、是否匹配路径 | MDN 说明与浏览器实际行为（尤其 CJK 分词/子串）需真机确认；任务书 §5 明确「不要未经测试声称」 |
| E2 | `bookmarks.search` 大规模性能（1k/10k/50k/91k/100k）：p50/p95/内存 | 决定是否必须自建索引（Phase 5 架构决策依据） |
| E3 | `onChanged` 对文件夹改名是否触发；`onMoved` 是否覆盖排序变化 | BCD/MDN 只说明标题/URL 变化触发 `onChanged` |
| E4 | `browserAction.openPopup()` 在 FF 142 下的用户手势约束 | BCD note：FF 149 前需用户手势 |
| E5 | `tabs.executeScript` + `*://*/*` 从 background 读页面文本在 MV2 下实际可用性 | QBF 依赖它做推荐 guess/learn |
| E6 | `tabGroups.query` 在 FF 142+ 返回结构与 QBF 使用方式 | BCD 139+，需确认字段 |
| E7 | `storage.session` 生命周期（后台页重载/浏览器重启） | storage.session 115+，QBF 用 `draft:` 前缀 |
| E8 | `commands.update` 自定义快捷键在 FF 142 实际行为 | QBF 扩展内快捷键 UI |
| E9 | 导出 `qbfSnapshot_*` 与 `downloads.download` 是否受可选权限门控（`permissions.request` 流程） | `downloads` 是 optional permission |
| E10 | 原生 `history.search` 返回字段/时间范围（QBF History 按天分组）与 `sessions.getRecentlyClosed` 返回结构 | 用于 Phase 5 重实现 History 模式 |

## 6. 结论摘要

1. **书签系统 100% 原生**（CRUD/tree/监听），QBF 没有也不应重造 Bookmark Engine（任务书 §4 正确）。
2. **真正需要逆向的只有产品层**：搜索的路径/排序/范围、文件夹推荐、Undo、快照格式、Quick Save/主窗口 UI 交互、自有 schema 与迁移（Phase 3 专注）。
3. **3 个 Firefox 原生空缺被 BCD 证实**：`onChildrenReordered`、`onImportBegan/Ended`、`notifications.update/onButtonClicked`（QBF 未用通知）——前者影响「外部变化/导入」的健壮性设计。
4. **没有公开 API 打开原生编辑书签弹窗**；QBF 自建选择器是必要的。
5. **搜索实现顺序**（任务书 §3.2）落实为：先实验 E1/E2 → 若 `bookmarks.search` 满足核心需求，则只叠加轻量 `id→path` 映射与过滤/排序（`getTree`）；只有证明不够才评估独立索引/第三方库（当前无第三方库证据，QBF 自带 `index-shared.js` 可作参考但不必复刻）。

---

*Phase 2 结束。下一步 Phase 3（QBF 独有行为逆向）与 Phase 4（动态验证）按用户 2026-12-29「自动继续后续任务」指令继续执行。*

# Phase 1：样本与 Manifest 审计（QBF v11.8.1）

> 状态：Phase 1 交付。完成后按任务书 §10 停止，等待审查；本报告不含 Phase 2 的 API 覆盖结论。
> 行号引用均指样本 `qbf-11.8.1.xpi` 解压后的文件。

## 1. 样本核验

| 项 | 值 | 证据 |
|---|---|---|
| 名称 / GUID | QBF: Quick Bookmark Filer / `quick-bookmark-filer@philip.com` | AMO API `addons/addon/qbf/` |
| 当前版本 | **11.8.1**（version id 6921489，reviewed 2026-12-24T23:21:56Z） | 同上 `current_version` |
| 文件 | `qbf-11.8.1.xpi`，file id 5465498，**524,668 字节** | AMO `file.size`；本地 `ls` 一致 |
| SHA-256 | `d7aaedfd00324af60b275b6084853be1746b6156f27d8a1242756ffca0cd50ed` | AMO `file.hash` 与本地 `sha256sum` **逐字一致** |
| 下载地址 | https://addons.mozilla.org/firefox/downloads/file/5465498/qbf-11.8.1.xpi | AMO `file.url` |
| 签名 | `META-INF/cose.manifest`、`cose.sig`、`manifest.mf`、`mozilla.rsa`、`mozilla.sf` | 解压文件树 |
| 兼容性 | Firefox `min 142.0, max *`（`strict_min_version: "142.0"`） | manifest.json |
| 上游许可证 | **MIT**（作者 Philip；AMO `current_version.license.slug = MIT`） | AMO API |
| 版本历史 | 共 71 个 listed 版本；最早 5.9.2（2026-03-25 审核），最新 11.8.1 | AMO `versions/` 3 页 |
| 数据收集声明 | `data_collection_permissions.required = ["none"]` | manifest.json |

可复现：`samples/README.md` 有下载命令与校验值。

## 2. 文件树（20 个文件，解压后 1.6 MB）

```
manifest.json
background.html          11 行
background.js            1,768 行 /  90,068 B
index-shared.js           328 行 /  13,499 B
search-shared.js          581 行 /  26,328 B
utils-shared.js         1,824 行 /  96,306 B
theme-loader.js           115 行 /   6,516 B
qbf-icons.js              531 行 /  22,237 B
popup.html                87 行 /   5,765 B
popup.js               17,282 行 / 890,687 B
quicksave.html            73 行 /   4,213 B
quicksave.js            5,955 行 / 308,082 B
qbf.css                   897 行 / 131,506 B
icons/icon-48.svg
icons/icon-96.svg
META-INF/{cose.manifest,cose.sig,manifest.mf,mozilla.rsa,mozilla.sf}
```

观察：

- **无第三方运行时依赖**：无 `vendor/`、无打包产物、无 `package.json`；JS 为手写原始文件（无 bundler 痕迹；grep `jquery|react|vue|lodash|angular|preact|svelte` 无框架库命中）。
- **无 `_locales/`、无 `default_locale`**：manifest 无 i18n 声明，字符串硬编码英文（HTML `lang="en"`）；未观察到 `browser.i18n` 调用。
- **无 `content_scripts`**、无 `web_accessible_resources`、无 `options_ui`/`options_page`、无 `sidebar_action`、无 `page_action`、无 `omnibox`、无 `notifications`、无 `declarative_net_request`。
- manifest 顶层键共 11 个：`background, browser_action, browser_specific_settings, commands, description, icons, manifest_version, name, optional_permissions, permissions, version`。

## 3. Manifest 审计

`manifest_version: 2`（MV2；`browser_action` + `background.page`，非 MV3 / 非 event page）。

- `name: "Quick Bookmark Filer"`，`version: "11.8.1"`
- `description`（英文原文）：「Quickly file bookmarks into folders with fuzzy search, recent locations, tree browsing, tab management, and history.」
- `browser_action`: `default_popup: "quicksave.html"`，`default_title: "Quick Bookmark Filer"`，`default_icon: icons/icon-48.svg`
- `background`: `{"page": "background.html"}`
- `icons`: 48/96 SVG

### 3.1 权限（required）与实际用途

| 权限 | manifest | 样本内证据（grep 调用面） | 用途（AMO 描述「Why it asks for」+ 代码） |
|---|---|---|---|
| `bookmarks` | ✔ | `bookmarks.search/create/update/remove/move/get/getChildren/getTree`（popup/quicksave/background） | 保存、查找、移动书签 |
| `tabs` | ✔ | `tabs.query/get/create/update/move/remove/executeScript`；`onActivated/onUpdated/onRemoved/onHighlighted` | 标签页列表、保存当前页、读标题/URL |
| `activeTab` | ✔ | 已声明；Phase 3 再定位具体调用点 | 备用（当前标签） |
| `storage` | ✔ | `storage.local`（~70 处）、`storage.session`、`storage.onChanged` | QBF 自有设置与状态 |
| `history` | ✔ | `browser.history.search`（popup.js，2 处） | History 模式 |
| `sessions` | ✔ | `sessions.getRecentlyClosed`、`sessions.restore`、`sessions.onChanged` | History / Tabs 的最近关闭与恢复 |
| `clipboardRead` | ✔ | `navigator.clipboard.readText`（popup.js ×2、quicksave.js ×1）+ `paste` 事件 | 保存「已复制的地址」 |
| `menus` | ✔ | `menus.create`（2 项）、`menus.update`、`menus.onClicked` | 工具栏图标右键菜单 + 链接右键菜单 |
| `alarms` | ✔ | `alarms.create/get/clear/onAlarm` | 定时快照（见 §6 F12） |
| `*://*/*` | ✔ | host permission；`fetchTitleStreamed`（background.js）、`tabs.executeScript`（utils-shared.js:313-316，`PAGE_TEXT_CODE`） | 读「不在标签页中的地址」的标题；少量读页面文本（推荐 guess/learn） |
| `downloads` | **optional** | `downloads.download`（background/popup） | 备份导出（AMO 描述：save backups of your bookmarks） |

### 3.2 commands（5 个）

| id | 默认键 / Mac | 说明 |
|---|---|---|
| `_execute_browser_action` | Alt+Shift+D / MacCtrl+Shift+D | Open Quick Save |
| `toggle-qbf` | Ctrl+Shift+F / Alt+Ctrl+S | Open or close the QBF window |
| `toggle-quicksave` | Alt+Shift+Q / Alt+Ctrl+A | Open or close Quick Save |
| `toggle-url-as-tab` | Alt+Shift+U / Ctrl+MacCtrl+V | Turn URL-as-Tab mode on or off |
| `toggle-quicktab` | Alt+Shift+T / Ctrl+MacCtrl+X | Open Quick Save in the Tabs pane |

代码中另有 `commands.getAll/update/onChanged/openShortcutSettings`（popup.js）→ 扩展内快捷键设置 UI（Phase 3 细看）。

### 3.3 menus（2 项，background.js:1046-1057）

- `qbf-open-full` — 「Open Quick Bookmark Filer」— `contexts: ["browser_action"]`
- `qbf-save-link` — 「Save URL as bookmark」— `contexts: ["link"]`

## 4. 入口与模块关系

三个 HTML 入口（manifest 只直接声明了 2 个：background + browser_action popup；`popup.html` 由 background 打开）：

```
background.html  ← manifest background.page
  ├─ utils-shared.js
  ├─ index-shared.js
  └─ background.js            (1,768 行；常驻后台页)

quicksave.html   ← browser_action.default_popup（Quick Save 弹出面板）
  ├─ theme-loader.js (head)
  ├─ search-shared.js
  ├─ utils-shared.js
  ├─ qbf-icons.js
  └─ quicksave.js             (5,955 行)

popup.html       ← 由 background.js 以 windows.create({ url: "popup.html" }) 打开的 QBF 主窗口
  ├─ theme-loader.js (head)
  ├─ search-shared.js
  ├─ utils-shared.js
  ├─ qbf-icons.js
  └─ popup.js                 (17,282 行；Save / Find / Tabs / History 四模式 + 设置 + 快捷键视图)
```

共享模块（由文件名与调用面推断，Phase 3 核实）：

| 模块 | 规模 | 初步职责（证据） |
|---|---|---|
| `index-shared.js` | 328 行 | 书签/文件夹**内存索引**：`build`/`buildChunked`/`sync`/`refresh`/`chainOf`/`detach`/`attach`/`applyCreated`/`applyRemoved`/`applyMoved`/`applyChanged`/`folderSnapshot` — 供路径与搜索用（QBF 自有数据结构候选，Phase 3 评估是否必须） |
| `search-shared.js` | 581 行 | 两个前端的共用搜索逻辑（Phase 3 细看搜索语义） |
| `utils-shared.js` | 1,824 行 | 共用工具；含 `PAGE_TEXT_CODE`（`tabs.executeScript` 读页面文本，313-316 行）、`WINDOW_KEYS` 设置键清单（1752 行附近） |
| `theme-loader.js` | 115 行 | `<head>` 里先行加载主题（`data-theme`） |
| `qbf-icons.js` | 531 行 | 图标集 |
| `qbf.css` | 897 行 | 样式 |

background.js 的大块职责（函数名佐证）：

- 文件夹索引构建/发布：`buildIndex`、`adoptIndex`、`publishFolderIndex`、`fillRecentOnce`、`scheduleRebuild`
- 推荐/预判：`guessSoon`、`guessAhead`（配合 utils 的 page text / stems）
- QBF 窗口管理：`openQBFWindow`、`createQBFWindow`（`windows.create({ url: "popup.html" })`, background.js:592）、`closeQBFWindow`、`raiseQBFWindow`、`minimizeQBFWindow`、`putQBFWindowBehind`、`dropIfUncovered`
- 标签页跟踪：`readTabs`、`tabShown`、`tabRenamed`、`tabGone`、`refreshHighlightedTabs`
- 工具栏图标绘制：`drawIcon`、`drawIconOnCtx`、`setIconColor`、`updateIconForTab`（canvas 动态画图标/着色）
- 上下文菜单：`refreshContextBookmarks`、`updateContextMenuIcon`
- 抓标题：`fetchTitleStreamed`、`extractMetaTitle`、`extractTitleTag`、`bestTitleFrom`、`decodeHtmlEntities`
- 快照：`fetchClosedTabs`、`rearmSnapshotAlarmFromStorage`、`catchUpMissedSnapshot`、`backgroundCaptureSnapshot`；`alarms.create("qbf-snapshot", { periodInMinutes: 24*60 })` 定点（默认 03:00）

## 5. API 调用面（grep `browser.<ns>.<fn>` 计数，v11.8.1）

| 命名空间 | background.js | popup.js | quicksave.js | utils-shared.js |
|---|---|---|---|---|
| `storage.local` | 20 | 34 | 17 | 1 |
| `storage.session` | 4 | 6 | 2 | – |
| `storage.onChanged` | 3 | – | – | – |
| `bookmarks.*` | search 2, getTree 2 | search 13, create 11, update 8, remove 7, move 6, getChildren 3, get 3 | create 6, update 4, search 4, remove 3, move 2, get 1 | – |
| `tabs.*` | query 13, get 3, onActivated/onUpdated/onRemoved/onHighlighted | create 18, query 9, update 3, move 2, get 2 | query 3, get 2, create 2, update 1, remove 1 | executeScript 1 |
| `windows.*` | create/get/update/remove/getAll/onRemoved/onFocusChanged | create 10, update 15, getCurrent 3, getAll 3 | create 1, update 1 | – |
| `history` | – | search 2 | – | – |
| `sessions` | getRecentlyClosed, onChanged | restore 4 | restore 2, getRecentlyClosed 2 | – |
| `menus` | create/update/onClicked | – | – | – |
| `alarms` | create/get/clear/onAlarm | create/clear | – | – |
| `commands` | – | getAll 6, update 6, onChanged 3, openShortcutSettings 3 | getAll? (utils 2) | getAll 2 |
| `permissions` | – | request 2, contains 2 | – | – |
| `downloads` | download 3 | download 3 | – | – |
| `tabGroups` | – | query 2 | – | – |
| `browserAction` | openPopup 8 | – | – | – |
| `runtime` | sendMessage 10, onMessage, onConnect, onStartup 2, onInstalled 2, getBrowserInfo 2 | sendMessage 6, getBackgroundPage 4, getManifest 3 | sendMessage 4, onMessage, getBackgroundPage, connect | – |
| `extension` | – | – | getBackgroundPage | – |

要点：

- **消息通信**：`runtime.sendMessage` / `onMessage`（+ `onConnect`/`connect` 一边）；同时直接 `getBackgroundPage()` 访问后台状态。
- 页面注入仅在 `utils-shared.js:313-316` 一处（`tabs.executeScript` + `PAGE_TEXT_CODE`），用于推荐 guess/learn 的页面文本——**不是常驻 content script**。

## 6. 实际功能初步清单（Phase 1 级别；细化留 Phase 3）

来自 manifest（命令/菜单/popup）+ 两个 HTML 的 UI 结构 + AMO 描述 + 代码标识符：

| # | 功能 | 入口证据 | 初步说明 |
|---|---|---|---|
| F1 | **Quick Save 弹出面板** | `browser_action.default_popup = quicksave.html`；`_execute_browser_action`（Alt+Shift+D）；`toggle-quicksave` | 标题输入、剪贴板 URL 按钮、URL 字段、文件夹搜索、路径条、结果列表、内嵌 Tabs 面板（`qtSearch` "Filter tabs"）、快捷键帮助视图 |
| F2 | **QBF 主窗口** | `toggle-qbf`（Ctrl+Shift+F）；工具栏图标右键菜单「Open Quick Bookmark Filer」；background `windows.create({url:"popup.html"})` | 四模式切换条：**Save / Find / Tabs / History**；设置按钮；`popup.html` 有 `#treeSection`、`#resultsPanel`、`#settingsView`、`#shortcutsView` |
| F3 | **Save 模式**（归档书签） | `popup.html`：`bookmarkName`（标题）+ `tagChips` + `folderSearchSave` + `selectedFolder` 路径条 + `saveBtn`/`removeBtn`/`undoBtn` | 搜索/浏览文件夹 → `bookmarks.create` 保存当前页（QBF 自己的文件夹选择器交互） |
| F4 | **Find 模式**（搜索书签） | `modeSearch` → `folderSearch`（"Search bookmarks"）+ `scopeBtn`（Scope and sort）；popup.js `bookmarks.search` 13 处 | 按名称/文件夹/地址搜索；结果可 open/move/rename（字符串 Rename/Move/Delete 出现） |
| F5 | **Tabs 模式** | `modeTabs`；`tabs.query`；`tabGroups.query`（popup.js ×2） | 所有窗口的打开标签页，已书签的带标记；含 tab 组查询 |
| F6 | **History 模式** | `modeHistory`；`history.search`；`sessions.getRecentlyClosed` / `restore` | 「pages you visited and tabs you closed, by day」（AMO 描述） |
| F7 | **设置** | `settingsBtn` → `settingsView`；utils-shared `WINDOW_KEYS` 约 50+ 键 | 主题/外观（`showBorders`、`uiCornerStyle`、`showModeEmojis`、`animationsDisabled`、`animationSpeed`）、Home folder（`homeFolder`）、自定义窗口名（`windowCustomNames`）、快照设置、快捷方式等 |
| F8 | **文件夹推荐 / 预判** | background `guessSoon`/`guessAhead`；utils `startPageText`/`pageStemsFor`；quicksave 注释「QBF opens on the folder you most likely want」 | 基于当前页（标题/URL/页面文本 stems）+ 使用记录（`folderUsageCounts`、`recentFolders`）；**Phase 3 重点逆向其触发与数据** |
| F9 | **Undo** | `undoBtn` / `qsUndoBtn`（title "⌘Z"） | 至少存在保存/移除的单步撤销按钮；语义/持久化/Redo 待 Phase 3 |
| F10 | **URL-as-Tab 模式** | `toggle-url-as-tab`（Alt+Shift+U）；`urlAsTabOpensIn` 设置（`"quicksave"`/`"window"`）；quicksave `nbm*` 字段（URL 输入） | 把 URL（而非当前页）作为「标签」/书签保存的模式 |
| F11 | **Quick Tabs 面板** | `toggle-quicktab`（Alt+Shift+T）；quicksave `qtResults`/`qtSearch`；`qsLastPane`/`qsPaneDefault` 设置 | Quick Save 以 Tabs 面板打开 |
| F12 | **书签快照备份** | `alarms.create("qbf-snapshot", periodInMinutes 1440)`（background.js:1594）；`qbfSnapshot_*` 键；`snapshotRetention/Schedule/Time/BundleSettings/AutoDownload/LastRun`；`downloads.download`（可选权限） | 每日定点（默认 03:00）快照 + 漏跑补跑 `catchUpMissedSnapshot`；导出下载 |
| F13 | **工具栏图标状态** | `drawIcon`/`setIconColor`/`updateIconForTab`；release notes「The green mark of a saved page」 | 图标按「当前页是否已保存」动态着色（canvas 绘制） |
| F14 | **快捷键管理 UI** | `commands.getAll/update/onChanged/openShortcutSettings`；`customShortcuts` 键；`shortcutsView` | 扩展内设置里改快捷键 |
| F15 | **链接右键菜单** | `qbf-save-link`「Save URL as bookmark」 contexts `["link"]` | 右键链接直接打开保存界面 |

QBF 自有存储键样本（`storage.local` + `storage.session`；完整 schema 属 Phase 3）：

- `WINDOW_KEYS`（utils-shared.js）：`recentFolders, lastFilter, popupState, tabSearchFilter, homeFolder, homePinIndex, quickLinks, customShortcuts, ... folderUsageCounts, showModeEmojis, animationsDisabled, animationSpeed, windowCustomNames, snapshotSchedule, snapshotTime, snapshotRetention, snapshotBundleSettings, snapshotLastRun, uiCornerStyle, showBorders, urlAsTabOpensIn, qsQuickKey1..3, qsPaneDefault, qsLastPane, folderWords, showStatusPath` 等约 50 项
- 其它：`qbfFolderIndex`、`qbfWindowBounds`、`qbfContinuity`、`nbmHandoff`、`qbf-save-link`、`qbf-open-full`、`qbfSnapshot_*`、`qbfSnapshotSettings_*`；alarm 名 `qbf-snapshot`；`storage.session` 里 `draft:` 前缀（background.js `warmSessionKey`）
- 书签根 id 字面量：`unfiled_____`、`toolbar_____`（Firefox 根文件夹 id）

## 7. 对任务书覆盖要求的对照（Phase 1 范围内）

- 任务书 §1 的 Firefox API 清单调查 → **Phase 2**（尚未开始，未写入本报告）。
- §6 覆盖矩阵 → Phase 2。
- §7 样本分析要求：版本✔ SHA-256✔ Manifest✔ 权限✔ 入口✔ JS 模块✔ HTML/CSS✔ 第三方依赖✔（无）存储✔（初步）消息通信✔（初步）API 调用✔（调用面统计）。逐功能「入口→监听器→API→QBF 代码→持久化→动态验证」的完整追踪留 Phase 3/4。

## 8. 待 Phase 2/3 确认的问题（不当作事实）

1. `activeTab` 的具体调用点（manifest 已声明，grep 未见 `browser.activeTab` 直接调用——`activeTab` 是权限名非 API）。
2. `index-shared.js` 的内存索引是纯辅助还是搜索核心（Phase 2 用实验判定 `bookmarks.search()` 是否足够）。
3. `bookmarks.create` 之外的「checked before it is written」校验/确认流程（AMO 描述提及）、`undo` 语义（内存 or 持久化、是否跨重启）。
4. 推荐 `guessAhead` 的规则与学习数据（`folderUsageCounts` 的更新时机）。
5. 快照备份文件格式与恢复路径。
6. `nbm`（URL 输入模式）的完整语义与 `urlAsTab` 的关系。
7. `storage.session` 的 `draft:` 用途。

---

*Phase 1 结束。下一步（Phase 2：Firefox 原生 API 覆盖审计）需审查通过后再开始。*

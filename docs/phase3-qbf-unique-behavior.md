# Phase 3：QBF 独有行为逆向

> 输入：QBF v11.8.1 样本（`qbf-11.8.1.xpi`）；`docs/phase1`、`docs/phase2`。
> 方法：静态源码分析（行号引用均指解压后的样本文件）+ Phase 4 实测（见 phase4）。
> 只记录**产品行为**（输入/触发/输出/排序/状态/持久化），不复刻算法实现。

## 1. 三个表面（Surface）与总体结构

| 表面 | 文件 | 角色 |
|---|---|---|
| QBF 主窗口 | `popup.html` + `popup.js`（17,282 行） | Save / Find / Tabs / History 四模式 + 设置 + 快捷键 + Undo |
| Quick Save 弹窗 | `quicksave.html` + `quicksave.js`（5,955 行） | browser_action popup（工具栏点击 / Alt+Shift+D），也作 QBF 窗口的「popover」复用 |
| 后台页 | `background.html` + `background.js` + `index-shared.js`（+共享 `search-shared.js` / `utils-shared.js` / `qbf-icons.js` / `theme-loader.js`） | 索引、推荐预热、窗口管理、图标、快照、上下文菜单 |

## 2. UI 结构（可观察）

### 2.1 QBF 主窗口 `popup.html`

- 顶栏 `#toolbar`：`#backBtn`、`#toolbarTitle`、四模式切换 `#modeBar`（`data-mode=save|search|tabs|history`，文字 **Save / Find / Tabs / History**）、`#settingsBtn`。
- `#slot1`：
  - Save/Kind：`#bookmarkName`（标题输入）+ `#tagChips`（标签 chip 容器）+ `#clipBtn`（Save a URL）
  - Find：`#folderSearch`（placeholder "Search bookmarks"）+ `#scopeBtn`（Scope and sort）
  - URL 输入：`#nbmField`/`#nbmUrl`（hidden）
  - 提示条：`#banner`（`#bannerText` + `#bannerAction`）
- `#slot2`：`#folderSearchSave`（placeholder "Search folders"）或 `#selectedFolder` 路径条（`#selectedFolderPath` 分段 + `#clearFolder`）。
- `#listRoot`：`#treeSection > #treeContainer`（Save 模式树）、`#resultsPanel`（Find/Tabs/History 结果）、`#settingsView`、`#shortcutsView`。
- 底栏 `#statusBar`：`#statusDot` + `#statusText`、`#statusHints`（`#hint1` `#hint2` `#keysHint`）、`#undoBtn`（title "⌘Z"）、`#removeBtn`（title "⌘⌫"）、`#saveBtn`。
- `#said`（aria-live 状态）、`#ctxMenu`（右键菜单）。
- 脚本文本清晰分层：`search-shared.js` → `utils-shared.js` → `qbf-icons.js` → `popup.js`。

### 2.2 Quick Save 弹窗 `quicksave.html`

- `#slot1`：`#qsName`（标题）+ `#qsClipBtn`/`#qsNbmField`（URL-as-Tab 模式）+ `#qtField`（Tabs 过滤）+ `#qsToast`。
- `#slot2`：`#qsSearch`（Search folders）或 `#qsPathbar`（`#qsPathSegs` + `#qsPathClear`）。
- `#qsList`：`#qsResults`（文件夹列表）、`#qtResults`（Tabs 面板）、`#qsKeys`（快捷键帮助）。
- 底栏 `#qsStatus`：`#qsDot`、`#qsStatusText`、`#qsHints`、`#qsKeysHint`、`#qsUndoBtn`、`#qsRemoveBtn`、`#qsSaveBtn`。
- 快捷键说明视图用共享 `SHORTCUT_GROUPS` 表渲染（`utils-shared.js:1060-1161`），不逐个调 `commands.getAll`；只有 "Save a URL" 那一行按实时键位填充（`readUrlKey`，`quicksave.js:5618`）。
- 位置/尺寸设置：`qsLastPane`/`qsPaneDefault` 在 quicksave.js **不读取**（`quicksave.js:5863-5867`）；`qsCloseDelay` 默认 0。
- 默认列表顺序：Home + 前 8 个 pins（超出显示 "Show all N pins"）→ "Recent"（≤3 条，`MAX_RECENT=8`）→ 猜测的文件夹 → "All folders…"（`quicksave.js:1544-1601`）。

### 2.3 标签（Tags）的真实实现（重要）

- QBF 的「tag」**不是独立字段**：它是标题末尾的 `#token` 串。`parseTitleTags` 用正则 `TAG_TAIL = /(?:\s+#[^\s#]+)+\s*$/` 切出尾部 `#tag`，`composeTitle()` 写回时把 `#tag` 拼回标题（`popup.js:15009-15056`；注释："Firefox has no tag field for bookmarks, so the tokens are kept on the end of the stored title"）。
- UI 上 chip 支持点击删除、Space/Enter 提交，`⌫` 在空字段里删 chip（`popup.js:15040-15080`）。→ 重实现必须用同样的「标题内 `#tag`」存储方式才能读回旧数据。

### 2.4 图标与状态色

- 工具栏图标四色（`background.js:1118-1123`）：**blue 未收藏 / green 已收藏 / purple 重复（同一 URL 多处）/ grey 非 http 不可收藏**；按当前标签 URL 用 `bookmarks.search({url})` 判（`background.js:1165-1183`）。图标是 canvas 现画的（`drawIcon`/`drawIconOnCtx`），不是静态 SVG（`background.js:1126-1164`）。右键菜单标题带后缀 " (bookmarked)"/" (duplicate)"/" (no bookmark)"（`background.js:1074-1087`）。

## 3. 模式与状态机（主窗口）

- 模式顺序固定 `["save","search","tabs","history"]`（`popup.js` `stepMode` 内）；`⌘1–⌘4` 切换、`stepMode(±1)` 相邻跳、边界有 bounce 动画。
- 窗口跨打开保留的状态在 `storage.local.popupState`（`popup.js:3521-3540`）：`selectedFolderId/selectedFolderPath, treeVisible, openTreeNodes, treeScrollTop, pageUrl, treeMaxHeight, searchQuery, appMode, followTab, tabSearchFilter, tagsVisible, historyFilter, historyRange, historyGroupsOpen, treeBandsFolded`（1 秒防抖写入 `savePopupState`）。
- 搜索的 `Scope`/`Sort` **不**从存储恢复：每次打开回到 `All` + `Relevance`（`popup.js:9066-9068`）。
- `tabChanged` 消息驱动跟随活动标签更新（`popup.js:9932` + `onBrowserTabChanged`）：若当前有未保存草稿则暂停跟随（`saveDraftExists`, `followPaused`）。

## 4. Save 模式（主窗口）与文件夹选择

### 4.1 保存动作的写入序列（主窗口）

- `popup.js` 写书签的统一出口在 `15900-15990` 一带：按情况 `bookmarks.move`（同一 URL 已存在别处）、`bookmarks.update`（改名）、`bookmarks.create({parentId,title,url})`（新建）（`popup.js:15918-15956`），随后推 undo + `learnFolderWords`（`popup.js:15960`）+ `refreshToolbarIcon`（`popup.js:15964`）。
- `busyWhile(...)` 包住每次写入（`popup.js:9480` 等）。
- 删除类操作有 hold/确认设置：`deleteHoldDelay 800ms`、`skipDeleteConfirm`、`skipSaveConfirm`；`holdStayDelay`、`enterSaveDelay`、`saveCloseDelay 400ms`（`popup.js:388-467`）。
- 「保存前校验」：代码中未见单点校验函数；CHECK 以 `busyWhile` + `.then/.catch` + `undoFailed`/`showError` 形式分散在各写入点；另有 `writeInFlight`/`undoWantedDuringWrite` 串行化（`popup.js:15106`）。→ 重实现用「单写入队列 + 失败提示」即可。

### 4.2 文件夹选择器（主窗口 Save）

- 输入框 `#folderSearchSave` 输入 → 对 `allNodes`（仅文件夹）打分（见 §5.2 同一套 `search-shared`），另支持树 `#treeSection` 浏览（`getChildren` 懒加载逻辑在 `treeIndex`/`expandToNode`）。
- 路径条 `#selectedFolder` 由 `chainOf` 生成（`index-shared.js:142-155`，`pathCache`）。
- 顶部 Save 模式结果只出文件夹（`popup.js:13631`：`var ff = (currentFilter === "folders" || appMode === "save")`）。
- 可新建文件夹：`busyWhile(browser.bookmarks.create({parentId, title: name}))`（`popup.js:5974`/`14078`），之后 `pushUndo({type:"rename", bookmarkId: folderId, oldTitle})` 仅在改名时。
- Quick Save 侧默认列表与新建入口见 §2.2；无匹配时列表给 "New folder 'x' in y" 创建行（`quicksave.js:1703-1718`）。

### 4.3 重复 URL 的处理

- Quick Save：`doSave` 先对当前页 URL 查 `bookmarks.search({url})`；已在所选文件夹同名 → 视为 noop；同文件夹不同名 → `bookmarks.update` 改名；存在于别处 → `bookmarks.move`（绝不产生第二份副本，`quicksave.js:2080-2110`）；`forceCopy`（⌥）才新建副本（`quicksave.js:2086`）。
- 主窗口 Save：见 §4.1（同样的 move/update/create 分支）。

## 5. 搜索行为（QBF 独有逻辑核心）

### 5.1 数据来源

- 后台维护**内存索引** `window.qbfCache`：`allNodes`（仅有标题节点，含 folder）、`pathCache`、`parentMap`、`titles`（`index-shared.js:41-64, 80-85`），经 `getBackgroundPage()` 引用共享给两个前端（`popup.js:3468-3478`、`quicksave.js:5620-5623`）。
- 持久化的仅是 `storage.local.qbfFolderIndex = {timestamp, folders:[{id,title,parentId,path}]}`（`index-shared.js:309-316`），供 Quick Save 首帧兜底（`quicksave.js:5571-5605`，500ms 轮询等 live cache）。
- 索引由 `bookmarks.getTree()` 构建（分片 `buildChunked`，slice 4000），`bookmarks.onCreated/Removed/Moved/Changed` 增量应用 `applyCreated/applyRemoved/applyMoved/applyChanged`，500ms 防抖（`background.js:288-309, 350-370, 395-410`）。`qbfIndexChanged` 消息通知前端（`background.js:347-349`）。

### 5.2 匹配/语法（`search-shared.js` + `popup.js performSearch`）

QBF 的搜索是**自建的多层匹配**，不是 `bookmarks.search()`：

- **普通查询**：按空白分词；每个词都要在 **title 或 path** 里匹配（`fuzzyMatch`, `search-shared.js:108-122`）——即**路径参与匹配**（Phase 2 已确认原生 `bookmarks.search` 不会这样）。
- `wordMatchScore`（`search-shared.js:67-99`）：子串命中得 1（在开头/词界额外 +10/+9）；仅当词长 ≥4 且无数字时，才做前缀截断、相邻换位、单字符删除等容错（0.7/0.4/0.45/0.3 分档）；**含数字的词不做容错**；大小写不敏感；重音归一（diacritics strip，`search-shared.js:8-22`）。
- **排序步骤（matchStep/sortBySteps）**：exact 5 / 名字前缀 4 / 词首 3 / 名字任意位置 2 / 仅路径命中 1；先按 step 再按 score；使用频次永不让文件夹跨 step（`search-shared.js:135-151`）。
- **字段前缀**：`Folder:` / `URL:` / `Name:`，`&` 连接多个子句，`+` = OR，`*` = 通配，双引号 = 字面（`parseFieldQuery`, `search-shared.js:184-290`）。主窗口在 `performSearch` 中解析（`popup.js:13612-13627`）。
- **双引号整体精确**：`"..."` 整句当字面（`exactScore`, `search-shared.js:555-559`）。
- **斜杠路径搜索**：`a/b` 按路径分段顺序匹配（`slashPathScore`, `search-shared.js:525-545`）。
- **URL 粘贴/地址查询**：`bareUrl`+`urlRelation`：同页优先 → 子页 → 最深祖先 → 同站（`popup.js:13660-13673` 打分 1000/250/60+20*ratio/15）。
- **score 加权**：最终分是 `base + frecency`（`getFrecencyBoost`：`1 + log2(count+1)*0.3`，来自 `folderUsageCounts`，`search-shared.js:154-157`）。
- **候选裁剪**：`candidateIndices`/`warmIndex` 两级词索引（trigram→词→节点）只用于普通 fuzzy 分支；exact/slash/field/URL 分支全量扫描（`search-shared.js:375-491, popup.js:13663-13665`）。
- **结果上限**：搜索列表 2000 行上限（`popup.js` "2000-row cap" 见 quicksave 同逻辑 `quicksave.js:1844-1853` 与 `3291-3301`）。

### 5.3 范围 / 排序（主窗口 `#scopeBtn` 菜单，`popup.js:9192-9245`）

- **Scope**：All / Folders / Bookmarks / Duplicates（有重复才可用）/ Empty folders（有空文件夹才可用）。
  - Duplicates 与 Empty folders 是「列表产出器」，其后输入框只过滤产出（`setFindScope`，`popup.js:9069-9076`）。
  - 选中 Duplicates 且是「进入某个 URL 的具体重复页」时，输入改地址会退出该 scope（`popup.js:13588-13599`）。
- **Sort**：Relevance / Name / Date（`searchSortMode`）。
- 另有"文件夹内浏览"：`enterBrowse(folderId)`/`showFolderContents`/`exitBrowse`（`popup.js:9087-9188`），`←`/×/Esc 返回上次查询。

### 5.4 Tabs 模式搜索（`popup.js`）

- 列表：`browser.tabs.query({})` 排除 QBF 窗口（`t.windowId !== qbfWindowId`）（`popup.js:14607-14632`）；按窗口分组，组名 `windowCustomNames` 或 "Window N"（`14694-14697`）；`tabGroups.query({})` 取组名/颜色（`14660`）。折叠状态存于 `sessions.setWindowValue(wid, "qbfTabsFolded", true)` 并在 bg 内存镜像 `qbfTabFold`（`14635-14658`）。
- 过滤 `performTabSearch`（`14681-14699`）：按词 AND，`tabSearchFilter` = name|url|all；title 命中 +10、url 命中 +5（all 模式），按分降序。
- 「已书签」标记：来自 `qtResolveSaved` 类逻辑（quicksave 侧 `3145-3181`）与 `bookmarks.search`；多选高亮来自 `tabs.onHighlighted`（`background.js:501-531` → `tabsHighlightChanged` 消息 → `onTabsHighlightChanged`，`popup.js:10031`）；支持多标签批量保存（`multi_create` undo 类型）。

### 5.5 History 模式（`popup.js`）

- `browser.history.search({ text: "", startTime: historyRangeStart(), maxResults: 2000 })`（`popup.js:16445`）；显示时按 200 行分页（`historyLoadedCount`）。
- 过滤 `historyFilter`：`visited` / `closed` / `both`（`loadHistory`，`16435-16440`；选择在 `#scopeBtn` 菜单 `9222-9235`）。
- `historyRange` 取值 1 / 7 / 30 天（`setHistoryDays`, `9761`）。
- 最近关闭：优先用 background 的 `qbfClosedTabs` 缓存（`sessions.getRecentlyClosed({maxResults:25})`，25 是 Firefox 上限，`background.js:1493-1552`，`popup.js:16457-16510`），失败有 5s 超时 + 一次重试。
- 按天分组：`historyAge(ts)`/按天标签（`16896` 起）。

## 6. 文件夹推荐（guess）与学习

- **不在后台算好存起来**：每个按面自己算 `computeFolderSuggestions`（`utils-shared.js:411-473`）；background 只做 400ms 防抖的**预扫预热**（`guessAhead`，`background.js:141-151`），把共享的 LRU `heldScan` memo 填上（`utils-shared.js:481-491`）。
- **输入**：`url`、`nameText`（已存在书签的标题优先，否则标签标题）、`allNodes`/`pathCache`、打开标签的 `tabDomains`、`frecency`、`learned`（`folderWords`）、`pageStems`（页面正文 stems）、`max`（通常 3；批量保存 1）。
- **六路信号与权重**（`utils-shared.js:411-571`）：DOMAIN ×1.0、KEYWORDS ×0.5（来自 URL path + 标题词干）、FOLDER NAME ×0.75、SESSION ×0.25（打开标签域名）、LEARNED ×1.0（`folderWords`）、PAGE ×1.0（页面正文 stems）。排序后取前 `max`，乘 frecency（`1 + log2(count+1)*0.3`）。
- **页面正文读取**：`tabs.executeScript(tab.id, { code: PAGE_TEXT_CODE })`（`utils-shared.js:303-323`），只在前端需要时调用（≤150ms 等），非 content script。
- **学习**：保存成功时 `learnFolderWords(folderId, title, url)` → `storage.local.folderWords`（每文件夹 ≤300 stem、最多 500 文件夹，`utils-shared.js:281-298, 1323-1328`），同时 `recentFolders`（≤8，`popup.js:15001`）与 `folderUsageCounts`（`bumpFolderUsage`，`popup.js:15393`）更新。
- **展示**：Quick Save 里猜中的文件夹就是默认选中的一行/路径条（`selectFolder(id, path, true)`→`selectedIsGuess`，`quicksave.js:1186-1193`），并在打开时把 `selectedIsGuess` 经 `openQBF` 的 `guessed:true` 传给主窗口（`quicksave.js:2535-2537`）。没有单独「推荐徽标」。
- **边界**：没有跨设备/服务端学习；`folderWords` 等全部在 `storage.local`。

## 7. Undo 语义（主窗口）

- 数据结构：**每窗口内存栈** `undoStack`（`popup.js:571`，类型注释 `[{type, data}]`），`MAX_UNDO = 20`（`572`）；每次操作 `pushUndo`（`15095-15100`）。
- push 的 **type**（源码内实际出现，`grep pushUndo`）：`create`、`multi_create`（含 `bookmarkIds`,`urls`,`folderIds`）、`rename`、`move`、`move_rename`、`delete`（单条 shot）、`delete_batch`、`close_tab`、`pins_reorder`、`tree_reorder_batch`；另外 quicksave 侧有 `batch`/`delete`/`move`/`rename`/`create`（见 §7.2）。
- 撤回方式（`undoLastAction`，`15101-15360`）：
  - `create` → `bookmarks.remove(id)`
  - `move` → `bookmarks.move(id, {parentId: oldParentId})`
  - `rename` → `bookmarks.update(id, {title: oldTitle})`
  - `move_rename` → move 回 + update 回
  - `delete`/`delete_batch` → `bookmarks.create` 按 `{parentId, title, url}` 复原（`15233`, `15248`）；部分失败走 banner 提示
  - `multi_create` → 逐个 remove
  - `close_tab` → 重新开标签页
  - `pins_reorder` / `tree_reorder_batch` → 恢复排序/树顺序（`6201`, `6612`）
- **跨打开的单步 Undo**：`storage.session.lastSave`（`noteLastSave` `3966-3967`，`forgetLastSave` `3977-3978`）；`LAST_SAVE_TTL = 600000`（10 分钟，`3980`）。打开窗口时若栈空且 lastSave 在 TTL 内 → 允许「Undo last save」。kind 只支持 `rename`/`move`/`create`/`batch`（`15150-15158`），**未知 kind 明确 "Nothing to undo"，不会误删**。
- **没有 Redo**；**没有跨窗口共享栈**（每窗口一份）；**不跨浏览器重启**（session 清空）。
- 触发键：`⌘Z` / Ctrl+Z（`7857-7859`），`#undoBtn` 点击（`5808-5811`），banner 上的 Undo（`9336`、`12015`、`12125` 等）。
- undo 失败提示 `undoFailed`（`15091-15094`）。
- Quick Save 侧（`quicksave.js`）：`undoRecord` 每打开一次内存 record；镜像写 `storage.session.lastSave` 但**本版打开时不读**（注释 `5816-5818`）；undo 分支 `batch`→逐个 remove、`delete`→create 复原、`move`→move 回、`rename`→update 回、`create`→remove（`quicksave.js:2315-2456`）。

## 8. 快照/备份（`background.js`）

- alarm 名 `qbf-snapshot`，`rearmSnapshotAlarmFromStorage`（`1584-1597`）读 `snapshotSchedule`/`snapshotTime`（默认 `"03:00"`），每天 `periodInMinutes: 24*60`；`snapshotSchedule` 默认 `"off"`（`popup.js:434`）。
- 错过补跑：启动后 5s `catchUpMissedSnapshot`（`1606-1611`）；节流按 `snapshotLastRun`（日 <23h / 周 <167h / 月 <671h 跳过，`1633-1645`）。
- 输出：**Netscape Bookmark HTML**（`<!DOCTYPE NETSCAPE-Bookmark-file-1>`，`1650-1689`），`ADD_DATE`/`LAST_MODIFIED` 等；可选把 6 个 snapshot 设置以 base64 附在 `<!--QBF-SETTINGS-START … QBF-SETTINGS-END-->`（`1693-1700`）；`snapshotBundleSettings` 默认 false。
- 存储：`storage.local` 键 `qbfSnapshot_<YYYY.MM.DD, h.mAM/PM>.html` + 可选的 `qbfSnapshotSettings_<stamp>.json` + `snapshotLastRun`（ISO）（`1708-1714`）；保留 `snapshotRetention`（默认 3，clamp 1–30），超出的按字典序删（`1743-1763`）。
- 自动下载：`snapshotAutoDownload` 且 `permissions.contains({permissions:["downloads"]})` → `browser.downloads.download({url, filename:"QBF Exports/<date>/<stamp> - QBF Bookmarks.html", saveAs:false})`；无权限或失败 → `<a download>` 点击兜底（`1716-1740`、`anchorDownload` `52-56`）。
- **无恢复/导入代码**：文件是 Firefox 可导入的 HTML；`QBF-SETTINGS-START` 仅写不读。
- 主窗口也有「Snapshot now」「Export…（bookmarks/settings）」，用 anchor 下载（`popup.js:16194-16203`）。

## 9. 自有数据（存储 schema）

### 9.1 `storage.local` 设置键（`SETTINGS_DEFAULTS`，`popup.js:388-468`；87 键）

- 延时/交互：`saveCloseDelay 400`、`enterSaveDelay 50`、`holdStayDelay 500`、`deleteHoldDelay 800`、`folderBrowseHoldDelay 500`、`doubleEscDelay 500`、`qsCloseDelay 0`、`qsDoubleEscDelay 250`、`qsHoldSaveDelay 500`、`qsEnterAutoSave true`、`skipDeleteConfirm true`、`skipSaveConfirm false`、`autoHideFindResults false`、`saveConfirmAnim "progress"`。
- 界面：`showModeEmojis false`、`uiCornerStyle "rounded"`、`showBorders false`、`animationsDisabled false`、`animationSpeed 1`、`showButtonTooltips true`、`treeAutoFit true`、`uiVerbosity "verbose"`、`expandChipFolder true`、`largeFolderGuard true`、`largeFolderToastDelay 4000`、`chipCountCollapsed 3`、`chipMaxLinesExpanded 0`、`splitBias 0`、`qsQuickKey1/2/3 "Alt+1/2/3"`、`urlAsTabOpensIn "quicksave"`、`qsPaneDefault "last"`、`qsLastPane "save"`、`bfShowNonEmpty false`、`qbfEnterSelectsFirst true`。
- 快照：`snapshotSchedule "off"`、`snapshotTime "03:00"`、`snapshotRetention 3`、`snapshotBundleSettings false`、`snapshotLastRun ""`、`snapshotAutoDownload false`。
- 外观色（`chip*Color/Opacity`、`statusColor*`、`toast*Color`、`pathBar*` 等约 50 项）属于 `EXPORT_ONLY_KEYS`（`utils-shared.js:1719-1752`）：**v10.8 后无 UI 控件、只读回原样再导出**（`popup.js:469-475` 注释）。
- 键全集还含：`recentFolders, lastFilter, popupState, tabSearchFilter, homeFolder, homePinIndex, quickLinks, customShortcuts, folderUsageCounts, windowCustomNames, folderWords, showStatusPath, qbfOpenCloseCount` 等（`WINDOW_KEYS`，`utils-shared.js:1746-1756`）。
- **迁移**：没有 schema 版本；注释明确 "additive and every stored setting valid without migration"（`popup.js:17067`）、"NO MIGRATION"（`popup.js:30`）；导入设置按 `SETTINGS_DEFAULTS` 的类型校验 + 忽略未知键（`popup.js:2256-2310`），`homeFolder`/`quickLinks` 以 `{id,path}` 表示、跨 profile 用 path 解析（`importedFolder`，`popup.js:2243-2254`）。

### 9.2 其它 `storage.local` 键（非设置）

- `qbfFolderIndex`（folder snapshot）、`qbfWindowBounds`（窗口位置尺寸）、`popupState`（见 §3）、`qbfContinuity`（跨 surface 交接）、`qbfNbmHandoff`、`qbfLinkSave`、`folderWords`、`recentFolders`、`folderUsageCounts`、`quickLinks`、`homeFolder`、`homePinIndex`、`customShortcuts`、`windowCustomNames`、`qtClosedTabsFolded`、`qbfSnapshot_*`、`qbfSnapshotSettings_*`、`snapshotLastRun`、`qbfToQsContinuity`、`qsOpenInQt`、`qbfOpenWithNbm`（后两者为一次性 handoff 标志）。
- `storage.session`：`lastSave`（Undo 跨打开记录，10 分钟 TTL）、`draft:<tabUrl>`（Quick Save 草稿，`SESSION_TTL = 10min`，`quicksave.js:204`；URL 变更即失效）。
- `sessions.getWindowValue/setWindowValue`：键 `"qbfTabsFolded"`（按窗口保存 Tabs 折叠状态）。

### 9.3 书签数据本身

- 不复制、不镜像：书签树是唯一事实来源（`phase2` §3）；QBF 只在内存建索引 + `qbfFolderIndex` 轻量快照。
- 书签「标签」存于标题尾部 `#tag`（§2.3）。

## 10. 消息协议（`runtime.onMessage` / port / 直接调用）

### 10.1 后台 `runtime.onMessage` 处理（`background.js:1342-1487`，无 sender 校验）

| type | 发送方 | 行为 |
|---|---|---|
| `fetchPageTitle {url}` | popup / quicksave | `fetchTitleStreamed`（8s 超时、48KB 上限、流式早退）→ `{title}` |
| `openQBF {mode?, scope?, searchQuery?, folderId?, folderPath?, name?, showInFind?, pane?, tabIds?, picks?, guessed?, tab?, nbmUrl?}` | quicksave | 写 `qbfContinuity`（+ 可选 `qbfNbmHandoff`）→ 打开/聚焦 QBF 窗口；已开则补发 `qbfContinuity` |
| `nbmHandoff {urls, name, folderId, folderPath}` | quicksave | 写 `qbfNbmHandoff` → 开窗口 / 补发 `nbmHandoff` |
| `openQBFFromQS {}` | quicksave（Shift+click 图标） | `openQBFWindow()` |
| `openQuicksaveFromQBF {mailbox?, pane?}` | popup | `switchWindowToPopover()`（可选 Tabs 面板） |
| `getHighlightedTabs {}` | popup / quicksave | 返回当前高亮 http 标签（≥2 才返回） |

### 10.2 后台 → 前端 `runtime.sendMessage`

`qbfIndexChanged`（索引更新）、`tabChanged`（`{data: qbfBrowserContext}`）、`tabsHighlightChanged {tabs}`、`tabsListChanged`、`toggleNbmMode`、`qbfLinkSave`、`qbfContinuity`、`nbmHandoff`、`qbf-snapshot-alarm-fired`（`background.js:348,431,521,708,1005,1112,1402,1414,1432,1570`）。

- popup 监听（`popup.js:9931-9957`）覆盖以上除 `toggleNbmMode` 也含 `switchToSave`、`qsNavigateFolder`（来自 quicksave）。
- quicksave 只监听 `tabsHighlightChanged`（`quicksave.js:5081-5083`）；其余走 port。

### 10.3 端口 `runtime.connect({name:"quicksave"})`（quicksave ↔ background）

- quicksave→bg：不发送（grep 无）。
- bg→quicksave：`{type:"close"}`、`{type:"saveCommand"}`、`{type:"tabsCommand"}`、`{type:"toggleNbmMode"}`、`{type:"qbfCommand"}`（`quicksave.js:280-290`）。

### 10.4 直接访问（不走消息）

- `runtime.getBackgroundPage()`（同步）+ `extension.getBackgroundPage`；前端直接读 `bg.qbfCache` / `bg.qbfSettings` / `bg.qbfClosedTabs` / `bg.qbfQsTabs` / `bg.refreshToolbarIcon()` / `bg.qbfReadTabs` / `bg.qbfTabFold` / `bg.qbfIndexNow`。

## 11. 窗口生命周期与状态管理

- QBF 主窗口 `browser.windows.create({type:"popup", url:"popup.html", width:max(460,bounds.width), height:max(360,bounds.height), top?, left?})`（`background.js:578-611`），**单实例**（`qbfWindowId` + `qbfWindowCreating`）。
- 切换键（`toggle-qbf`，`pressWindowKey`/`actOnWindowKey`，`background.js:662-699`）：窗口在身后/失焦 → 聚焦；在前 → `putQBFWindowBehind`；若没有覆盖它的页面窗口则直接关闭。窗口被页面窗口完全覆盖（`hides()`）才保留隐藏（`qbfPutAway=true`），页面最小化会自动关（`dropIfUncovered`，`716-722`）。
- `browserAction.openPopup` 8 处用途（`background.js:740-796, 992, 1011, 1040`）：快速从窗口切到 Quick Save popover / 命令打开 Quick Save。`startPopoverBoot`/`switchWindowToPopover`（`758-804`, `938-960`）用 `qbfQsBoot` 预传 `QS_BOOT_KEYS` 数据避免冷启动等待；`openPopup` 在 FF<149 需用户手势（`phase2`）。
- 跨 surface 交接：`qbfContinuity`（mode/scope/query/folder/name/pane/tabIds/picks/guessed/tab）、`qbfNbmHandoff`、`qbfLinkSave`（链接右键 `qbfLinkSave {url, linkText}` → 窗口 `linkTakeHandoff`）。
- 工具栏图标更新触发：`tabs.onActivated`/`onUpdated`(url/status)/`windows.onFocusChanged`/书签变更后 `refreshIconSoon`（`background.js:383-394, 454, 474, 1185-1194`）。
- 启动钩子：`runtime.onInstalled`/`onStartup` → `rearmSnapshotAlarmFromStorage` + `catchUpMissedSnapshot`（`background.js:1612-1617`）；其余初始化在背景页顶层执行。

## 12. 待确认（留给 Phase 4/5）

- QBF 的 `create` 写入是否做「写前校验」（AMO 描述 "Every save, move, rename and delete is checked before it is written"）——静态只见 `busyWhile`/错误路径；动态可确认。
- `search-shared` 排序细节（step+score 组合）在真实数据下的行为（E1/E2 只验了原生 `bookmarks.search`；QBF 自己评分未做真机基准）。
- 主窗口 `Save` 的树展开/「新建文件夹」入口细节（静态未逐行读 `treeIndex` 构建）。
- `tree_reorder_batch`/`pins_reorder` 的具体 UI 触发（拖拽？）。
- 多窗口下 Undo 是否真不共享（每窗口 JS 上下文独立，推测是不共享；无跨窗消息同步 undo 栈——未见此类消息）。

---

## 13. 补充与勘误（后续取证，2026-12-29）

- **结果上限**：Save 模式文件夹搜索列表 **30** 行；Find **200** 行（带 "200 of N shown" 行可展开）；文件夹浏览 **2000** 行（`popup.js:13777`, `2769`）。
- **Save 树的三条带**：`Pinned`（Home + quickLinks）→ `Recent`（最近 3 个）→ `Library`（根）三条标题带，可折叠，折叠状态存 `popupState.treeBandsFolded`（`popup.js:12924-12980`）。
- **Save 的「无匹配 → 新建文件夹」行**：搜索无结果时显示 "New folder '<query>' in <parent>"，Enter 创建+选中+保存（`popup.js:5352-5360, 14061-14139`）。
- **Save 写入前校验**：`pageIsSaveable()` 要求 `^(https?|file):`；`saveAction()` 决定 Save 按钮可用性；`writeInFlight`/`batchWriteInFlight`/`deletesOut` 防并发写（`popup.js:4548-4553, 512-531`）。"checked before written" 即这些 gate + 写后 `.catch`，没有一个单独的校验 API 调用。
- **Enter 家族（Save）**：`⏎` 保存；`⇧⏎` 保存并保持窗口；`⌘⏎` "Also save to" 多目标；`⌥⏎` 保存并 reveal（`popup.js:8131-8141, 3690-3697`）。
- **Enter 家族（Find）**：`⏎` 在当前 tab 打开并关窗口；`⌘⏎` 新 tab；`⇧⏎` 新窗口；`⌥⏎` Reveal 到 Save；文件夹行 `⏎`/`→` 进入浏览（`popup.js:5434-5444, 8811-8823, 8744-8751`）。`F2` 重命名；`⌘⌫` 删除（banner Undo 兜底）。
- **Find 排序细节**：结果里文件夹优先于书签；name 升序 / date 降序方向固定（无 UI 切换）；行显示 title + 父文件夹名（≤9 字符 meta），tooltip 里放完整路径/URL/date（`popup.js:13773, 13911-13952, 219`）。
- **设置视图分组**：`Appearance · Saving · Home folder · Shortcuts · Motion · Snapshots · Data · About`（`SETTINGS_UI`, `popup.js:1347-1503`）。
- **没有 UI 效果的设置**：`deleteHoldDelay` / `holdStayDelay` / `doubleEscDelay` 在 11.8 已无读取者（v10.7 的 hold-to-delete 已删）；`enterSaveDelay` 不再控制保存后关闭；`skipDeleteConfirm` 只被设置开关读写（删除路径不查它）；`searchSortAsc` 无 UI 翻转。→ 重实现不需要模拟这些死键。
- **Find 的写入口**：Find 模式隐藏 Save/Remove 条按钮，只有 `⌘⌫` 删除、`F2`/菜单重命名（`popup.js:4820`）。
- **Undo 类型补全**：还有 `ql-multidelete` / `rl-multidelete`（恢复 quickLinks/recentFolders）、`close_tab`（重开标签页）、`pins_reorder`、`tree_reorder_batch`（`popup.js:15101-15352`）。
- **模式记忆**：`appMode` 存 `popupState.appMode`，重开恢复；进入 Find 时把 scope 重置为 `both`（`popup.js:12576-12577, 5138-5141`）。

---

*Phase 3 结束。*

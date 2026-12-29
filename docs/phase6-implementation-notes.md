# Phase 6：分批实现记录（D1–D9）

> 实现目录：`reimpl/`（见 [reimpl/README.md](../reimpl/README.md)）。
> 规格依据：`docs/phase5-implementation-spec.md` §8；D4/D5 依据 `docs/HANDOFF.md` §3。

## D1 — 骨架 + core + background + Quick Save

- commit `04d9366`。
- `reimpl/manifest.json`（MV3，Firefox 142+，`background.scripts` + `type:module`，`action.default_popup=quicksave.html`，命令 `_execute_action`）。
- `src/core/`：`util.js`（归一/标签/URL/日期/标题解析）、`paths.js`（`getTree` 扁平化 + 路径）、`search.js`（文件夹/书签打分排序）、`save.js`（重复安全保存计划）、`undo.js`（栈 + 反向操作）、`store.js`（最近/频次/推荐规则/lastSave TTL）。
- `src/background.js`：`getTree` 索引缓存（500ms 防抖重建）、`qbf:getIndex`/`qbf:fetchTitle` 消息、标题抓取（8s/64KB 上限）。
- `quicksave.html` + `src/quicksave.js`：文件夹搜索、最近/推荐默认列表、保存（no-op/rename/move/move_rename/create）、Undo（栈 + `storage.session.lastSave` 10 分钟 TTL）、URL 保存模式。
- 测试：`deno test reimpl/tests/`（21 项全绿）；`deno lint src/` 干净；Firefox 162 通过 BiDi `webExtension.install` 冒烟安装成功。

## D2 — 主窗口 Save + Find

- commit `7bd7833`。
- `window.html` + `src/window.js`：模式条 Save/Find（Tabs/History 占位）、标题 + `#tag` chips（标题尾部 `#tag` 存储，与 QBF 同形态）、文件夹搜索/全部文件夹缩进列表、路径条文字、Save/Remove/Undo 按钮。
- Find：`bookmarks.search(query)` 原生结果 ∪ `getTree` 路径感知本地打分（`searchBookmarks`），Scope（All/Bookmarks/Folders）与 Sort（Relevance/Name/Date）下拉；行操作：Enter 打开（`tabs.create`）、`⌘⌫` 删除（Undo）、`F2` 重命名、文件夹行 Enter 进入 Save。
- background：`toggle-qbf` 命令与工具栏右键菜单 → 单实例 QBF 窗口（`windows.create({type:"popup"})`，读取 `qbfWindowBounds`）；窗口内保存 bounds（resize/move 防抖）。
- 测试同上 21 项全绿（纯逻辑未新增）；lint 干净；冒烟安装成功。

## D3 — Tabs + History

- `src/core/history.js`（纯）：`rangeStart`、`flattenClosedSessions`、`buildHistoryRows`、`historyGroups`、`filterHistory`、`filterTabs`、`groupTabsByWindow`；`search.js` 增 `tokensMatch`。
- `src/window.js`：Tabs（`tabs.query({})` 排除本窗口、按窗口分组、标题/URL 过滤、已书签 ✓ 标记、Enter 切换、`Close tab`/`⌘⌫` 关闭 + `close_tab` Undo、`Remove` 按钮变 `Close tab`）；History（`history.search({text:"",startTime,maxResults:2000})` + `sessions.getRecentlyClosed({maxResults:25})`、Visited/Closed/Both 与 Today/7 days/30 days 下拉、按天分组、Enter 打开）。
- 测试：`deno test reimpl/tests/` → **28 passed / 0 failed**；`deno lint src/` 干净；冒烟安装成功。

## D4 — 设置页 + 导出/导入 + Home + Pinned 带（commit `751fdc2` + `9538523`）

- `src/core/settings.js`（纯，commit `751fdc2`）：活键 defaults（phase3 §13 死键一律不建模）、`validateSettings`（类型 + 枚举 + 范围钳制）、`buildSettingsExport`/`importSettings`（`_homeFolder`/`_quickLinks`/`_homePinIndex`/`_exportVersion`/`_exportDate` 形状）、`resolveFolderRef`（先 id 后唯一 path，缺失/歧义 → null 不猜，= QBF `importedFolder`）、pin 带纯函数（`pinnedRowIds`/`reorderPins`/`movePin`/`pinStateFromOrder`/`recentBandIds`）、`effectiveHome`（Home 失效回退 Bookmarks Toolbar）、`effectiveQuickSaveCloseDelay`（<300ms=off、cap 3000）、`hhmmToMinutes`/`minutesToHhmm`/`exportStamp`。测试 +12 项。
- 主窗口：⚙ 设置视图（Appearance · Saving · Home folder · Motion · Snapshots · Data · About 七组，只暴露活键；改动即写 storage；Reset 带 Undo）；Data 组导出/导入设置 JSON（导出文件名 QBF 戳；导入按 path 解析跨 profile 文件夹引用，缺失 pin 计数）；Save 树三带（Pinned = Home 按 `homePinIndex` + quickLinks、Recent 前 3、Library）+ 可折叠带头；行右键菜单 Pin/Unpin/Set as Home（根不可 pin、Home 恒 pin）；⌃/⌘+Alt+↑↓ 移 pin 一位并记 `pins_reorder` Undo；Home 变更记 `home_change` Undo。
- 保存行为：`qsEnterAutoSave=false`（"Confirm with a second Return"）时第一 Enter 只选中文件夹（行 `.armed` + 状态条提示），第二 Enter 才保存；保存后按 `saveCloseDelay` 自动关窗（任意按键取消）。
- Quick Save：默认列表 = pin 带 + 前 3 Recent（与窗口一致的 Home 标记）；同样的两段 Enter 确认；关闭延时走 `effectiveQuickSaveCloseDelay(qsCloseDelay)`。
- background：`qbf:devOpenPage` dev 钩子（HANDOFF §5.2），供 BiDi 打开扩展自身页面做 DOM 驱动验证。
- **验证升级（对 HANDOFF §5.1 假设的修正）**：BiDi **可以**驱动扩展自身页面——先用 `browsingContext.create` 开空标签（URL 给 `moz-extension://` 会落回 about:blank），再 `browsingContext.navigate` 过去即成（`p6_d4_dom*.py` 三支脚本全 PASS：设置组渲染/开关持久化、带序 + Home 位置、导出文件形状、跨 profile 导入按 path 还原、pin 移动 + Ctrl+Z 还原、quicksave 带序 + 两段 Enter 不误写）。DOM 验证还抓出一个真 bug：导入解析原用页面打开时的 `state.folders` 快照，树变更后按 path 解析会解析到旧 id——已改为导入前 `loadIndex()` 现读树。
- 测试：`deno test reimpl/tests/` → **40 passed / 0 failed**；`deno lint reimpl/src/` 干净；冒烟安装成功。

## D5 — 快照/备份（commit `cef52cb`）

- `src/core/snapshot.js`（纯，+7 测试）：节奏闸（daily <23h / weekly <167h / monthly <671h 跳过，`snapshotLastRun` 坏值视为到期）、`nextAlarmTime`（今天/明天 HH:MM）、`retentionClamp` 1–30、`buildNetscapeHtml`（DOCTYPE/UTF-8 meta/epoch 秒日期/`PERSONAL_TOOLBAR_FOLDER`/`UNFILED_BOOKMARKS_FOLDER`/`<HR>`/HTML 转义）、`appendSettingsBundle`（UTF-8 安全 base64 `QBF-SETTINGS-START/END` 注释）、`snapshotKeys`、`pruneKeys`（字典序，html 连带其 settings json 删）、`bookmarksExportName`。
- background：`alarms` 权限；`qbf-snapshot` 闹钟在 install/startup 从存储布防 + 页面加载兜底布防；onAlarm 即捕获；启动补跑（5s 后，由节奏闸决定）；`captureSnapshotNow(force)` = 写 `qbfSnapshot_<戳>.html`（可选 settings json）+ `snapshotLastRun` + 可选自动下载（`downloads` 为 optional permission，失败落 anchor 兜底）+ 保留裁剪；`qbf:snapshotNow` / `qbf:rescheduleAlarm` 消息。
- 窗口 Settings：Snapshots 组加「Snapshot now」；Data 组加「Bookmarks Export…」（anchor 下载）；Schedule/Time 改动即重布闹钟。
- **BiDi DOM 验证（`p6_d5_dom.py` + 闹钟周期探针）**：捕获形状（doctype/toolbar 属性/bundle 注释/ISO lastRun）、保留裁剪到正好 keep 份、设置按钮可用、Schedule 改动闹钟 period=1440、off 即清除。**又抓出两个真 bug**：(1) 裁剪时把本次新快照排除在候选外，导致总量比 keep 多 1——与 QBF「set 之后 get(null) 全量裁剪」语义不符，已改为不排除；(2) 窗口把 `qbf:snapshotNow` 的响应对象当字符串拼进状态条（"[object Object]"），改为读 `r.stamp`。
- 测试：`deno test reimpl/tests/` → **47 passed / 0 failed**；lint 干净；冒烟安装成功。

## D6 — 批量保存（多标签 / 多文件夹）+ multi_create Undo（commit `3aea56a`）

- `core/save.js`（纯，+5 测试）：`decideMultiSave`（按 (url,folder) 去重、已含该 URL 的目标跳过不二次复制、`titleForUrl` 支持每 URL 独立标题）+ `applyMultiSave`（**逐个** create，单个目标失败不 reject 整批；`multi_create` 撤销记录只含真正落库的书签，失败项带 error 字段供诊断）。`core/undo.js` 反向执行 `multi_create`（逐个 remove）。
- 主窗口：
  - **Tabs 模式多选**：⌘/Ctrl-click（或 Space）勾选行，Shift↓ 扩选区间，提示行显示已选数；Save 按钮变「Save N tabs」；`saveSelectedTabs` 写入猜测文件夹（Save 模式先 ⌘ 选中，否则 recent/usage→home），**一条 multi_create 撤销删整批**；状态条报文件夹与跳过数。
  - **Save 模式「Also save to」**：⌘-click 文件夹行标记额外目标（**标记不移动主选**——DOM 验证抓出的真 bug，已修），路径条变每夹一个可 × 删除的 token；`doSave` 走 `decideMultiSave/applyMultiSave` 把一页写入 主夹+额外夹（重复安全），一条撤销删全部副本。
- **验证**：`deno test` 52 passed；lint 干净；`p6_d6_dom.py` BiDi DOM 全 PASS——
  - tabs 批存：选 2 → 存 2（两个 example.com 标签落库）→ Ctrl+Z 后 0；
  - also-save：标签「Save to 3 folders」、主选仍是 Alpha（`selName:Alpha`）、token 含 Beta/Gamma、存 1/1/1、撤销后 0/0/0。
- **实现决策**：`saveSelectedTabs` 在写入前先 `loadIndex()`（页面打开后的树可能已变，猜测不能指向已删文件夹——报 "parentGuid must be valid" 的根因）；猜测落空时读一次 storage 再兜底，仍无则提示「Choose a folder in Save mode first」。

## D7 — Tabs 打磨（commit `8d8c4c7`）

- `core/history.js`（纯，+3 测试）：`groupTabsByWindow(tabs, {customNames, currentWindowId})` — 自定义名优先于 "Window N"、当前窗口置顶、单窗口标 "Window" + `solo`（不画头，= QBF「one group is its rows alone」）；`pruneWindowNames`（按存活窗口 id 清理——Firefox 的窗口 id 每会话重发，导入的陈旧名不能改名今天的窗口）；`decorateTabGroups`（按 `groupId` join `tabGroups.query()` 的 `{id,title,color}` 到行）。
- `window.js`：`loadTabs` 读 tabGroups（API 守卫：无权限时命名空间 undefined）、`windowCustomNames`（清理后回写）、当前窗口 id、每窗折叠态 `sessions.getWindowValue(wid, "qbfTabsFolded")`（会话期，随窗口关闭消失）；查询态全展开（QBF V-07，「a match nobody can see is not a match」）；点窗头折叠/展开该窗（⌥-click 全部）、双击重命名（存 `storage.local`）；分组行 "▣ 组名 " + 彩色点。
- `manifest.json`：加 `tabGroups` 权限（MV3 实测：干净探针装 `browser.tabGroups.query` 可用、无权限则 undefined 命名空间——所以 QBF 的「探测命名空间」路线在 MV3 同样需要权限；读取仍全 API 守卫）。
- **BiDi DOM 验证（`p6_d7_dom.py`）**：双窗口双头、组行 "▣ Research" + 色点、折叠缩行且 **reload 后仍在**（sessions 值）、重命名 → "Work" 头 + `windowCustomNames` 落库。全 PASS。调试记录：首轮 tabGroups undefined 是**陈旧临时装残留**（同 profile 上一轮旧 zip 的 addon 未被新 install 覆盖）——重开 Firefox 干净装后即正常；`decorateTabGroups` 需要 group 对象带 `id` 字段（首版只存 `{title,color}` 导致 join 失败）。
- 剩余：QBF 的折叠态与 Quick Save Tabs 面板**共享**（同一 sessions 键）；reimpl 目前只有主窗口读写该键，quicksave 未接入（若要 1:1 需在 quicksave QT 面板同键同逻辑）。
- 测试：`deno test reimpl/tests/` → **55 passed / 0 failed**；lint 干净。

## D8 — 智能文件夹猜测（内容信号，opt-out）（commit `5bfb950`）

- `src/core/recommend.js`（纯，+5 测试）：**新设计，非 QBF 原算法**（QBF 六信号需 `folderWords` 学习库 + 页面正文读取，见 phase3 §6；这里只取两条两者都不需要的信号，叠在 D1 简单规则上）：
  - `siteOf`（去 `www.` 小写 host）、`pageWords`（标题+URL 路径分词，去停用词/单字，轻词尾去 `s`）、`folderContentStats`（一遍扫 `flattenTree` 节点：每文件夹直属书签的 host 列表 + 自身与祖先名的词集，O(nodes)）、`rankFoldersForPage`（`score = 1.0*domain + 0.75*name`，乘搜索同款 `frecencyBoost`——工作区常量，非 QBF 权重）、`guessFolderEnhanced`（existing → content（≥minScore 0.25）→ fallback → none，带 `source` 供界面说明选择原因）。
- `window.js`：`guessFolderForPage()` 在 `init`/`setMode` 调用；`suggestEnhanced` 开关（Settings > Saving，默认 on）关时 `contentRanked=[]`，回落 D1 规则。**范围=仅主窗口**——Quick Save 的后台 `qbf:getIndex` 文件夹缓存不带逐书签 URL，给弹窗做内容信号要么发全量站点要么每次开弹窗 `getTree`，与 TASK.md §4「无持久索引 / 最小化」冲突；Quick Save 保留 D1 规则（源码注释已记此取舍）。
- **BiDi DOM 验证（`p6_d8_dom.py`）**：夹 "Curl" 放 2 条 curl.se、"News" 放别站，活动标签 `curl.se/docs/manual.html` → Save 模式预选 Curl（`selId==curl`、路径条含 "Curl"）；`suggestEnhanced=false` 后同页不再选 Curl。全 PASS。**DOM 抓出两个真 bug**：(1) `loadContext` 取"最后访问标签"时页面自己的扩展标签胜出（不可书签）→ 过滤掉同来源标签；(2) `init` 设了 `selectedFolderId` 却没落 `state.sel`，光标不在猜测夹上、Enter/Save 忽略猜测 → 首次渲染后把光标移到猜测行。
- 测试：`deno test reimpl/tests/` → **60 passed / 0 failed**；lint 干净。

## D9 — reimpl 自身全 UI 点击级自检（BiDi DOM）

- HANDOFF §D9 清单的四条表面，一支脚本串起来（`p6_d9_dom.py`），每条**先播种再（重）加载页面**，避免跨步的陈旧内存索引/存储污染：
  1. Quick Save：默认列表选 D9 夹 → `Shift+Enter` 保存（保持开窗）→ `bookmarks.search({url})` 复核落库且父夹正确 → `Ctrl+Z` 撤销归零，状态条 "Undone"；
  2. Find：搜 "FindMe" 命中行 → `⌘⌫` 删除（search 归 0）→ `Ctrl+Z` 还原（回 1）→ `F2` 重命名（`bookmarks.search({url})` 的 title 变 "Renamed Zeta"）；
  3. Tabs：Enter 切到该行标签（`tabs.query` 该 URL `active:true`）→ `Close tab` 按钮关闭（0）→ `undoBtn` 重开（回 1），确认批存未误建书签（`bms:0`）；
  4. History：访问 HIST_URL 后关标签 → History 模式列出该行 → Enter 重开（before+1）。
- 结果：`checks: {quicksave,find,tabs,history} 全 true`，`RESULT: PASS`。**环境坑（两处，均脚本侧修，非产品 bug）**：(a) Quick Save 的默认带 = Home 夹 + 前 3 Recent，播种时 `homeFolder:null` 只会列出工具栏根、目标夹不在默认列表 → 播种把 `homeFolder` 设为 D9 夹；(b) 后台标签的 `setTimeout` 被 Firefox 节流，Find 的 100ms 防抖不触发 → 每步操作前把该标签 `tabs.update({active:true})` 置前。
- 至此 HANDOFF §3 延后项 D4–D9 全部完成。QBF **原扩展**的 UI 点击级走查仍缺（其窗口只能由真实用户手势打开，§5.1）。

## 已知限制与延后

- ~~UI 未在真机做点击级自动化验证~~：D4 起全部 diff 都做了 BiDi DOM 驱动验证（扩展自身页面可达：`browsingContext.create` 空标签 + `navigate` 到 `moz-extension://`）；D9 把 Quick Save/Find/Tabs/History 四表面合成一支自检脚本（`p6_d9_dom.py`）串跑 PASS。QBF **原扩展**的 UI 点击级走查仍缺（其窗口只能由用户手势打开）。
- 延后项（HANDOFF §3）：~~D5 快照备份~~（done）、~~D6 批量保存~~（done）、~~D7 Tabs 打磨~~（done）、~~D8 推荐增强~~（done，`5bfb950`；范围=仅主窗口，理由见 D8 段）、~~D9 全 UI 点击级自检~~（done）。
- `prompt()` 用于 Find 重命名（简单实现，后续可换内联输入）。
- Enter 打开书签用 `tabs.create`（新标签），未照搬 QBF「当前标签打开并关窗」；文档已在规格再说明。
- 设置键建模范围 = **活键**（`saveCloseDelay`/`qsCloseDelay`/`qsEnterAutoSave`/外观 5 键/动画 2 键/快照 6 键）+ Home/pin 存储键；QBF 11.8 死键与 45 个 EXPORT_ONLY 色键未实现（导出文件不含它们——跨 QBF↔reimpl 互导时 QBF 会按 defaults 补齐）。

## 复现

```bash
deno test reimpl/tests/          # 60 passed
deno lint reimpl/src/            # clean
# 打包并在 Firefox 162 临时安装（本地脚本，不入库）：
#   .tmp/scripts/p6_smoke_reimpl.py → webExtension.install OK
# BiDi DOM 级验证：
#   .tmp/scripts/p6_d4_dom.py    设置视图/带/导出 → PASS
#   .tmp/scripts/p6_d4_dom2.py   导入按 path/pin 移动+Undo → PASS
#   .tmp/scripts/p6_d4_dom3.py   quicksave 带序/两段 Enter → PASS
#   .tmp/scripts/p6_d5_dom.py    快照捕获/保留/设置按钮 → PASS
#   .tmp/scripts/p6_d6_dom.py    多标签/多文件夹批存+Undo → PASS
#   .tmp/scripts/p6_d7_dom.py    窗口头折叠/组色点/重命名 → PASS
#   .tmp/scripts/p6_d8_dom.py    内容猜测选夹/开关回落 → PASS
#   .tmp/scripts/p6_d9_dom.py    QS+Find+Tabs+History 自检链 → PASS
```

# Phase 6：分批实现记录（D1–D3）

> 实现目录：`reimpl/`（见 [reimpl/README.md](../reimpl/README.md)）。
> 规格依据：`docs/phase5-implementation-spec.md` §8。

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

## 已知限制与延后

- **UI 未在真机做点击级自动化验证**：Phase 4 发现 Firefox BiDi 不允许导航到 `moz-extension://`；本轮验证覆盖 = 纯逻辑 Deno 单测 + Firefox 安装冒烟 + lint；QUICK SAVE/窗口的 DOM 交互未驱动。
- 延后项（规格 §1.3）：设置页、快照备份、`folderWords` 学习与页面正文读取、`quickLinks`/Home 文件夹、Tabs 折叠/自定义窗口名、多标签/多文件夹批量保存、标签多选。
- `prompt()` 用于 Find 重命名（简单实现，后续可换内联输入）。
- Enter 打开书签用 `tabs.create`（新标签），未照搬 QBF「当前标签打开并关窗」；文档已在规格再说明。

## 复现

```bash
deno test reimpl/tests/          # 28 passed
deno lint reimpl/src/            # clean
# 打包并在 Firefox 162 临时安装（本地脚本，不入库）：
#   .tmp/scripts/p6_smoke_reimpl.py → webExtension.install OK
```

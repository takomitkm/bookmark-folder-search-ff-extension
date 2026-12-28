# HANDOFF — 延后项交接（2026-12-29）

> 给下一个会话的开工包：当前状态、延后项清单（含 QBF 行为证据与验收标准）、本机验证环境与脚本配方、已知坑。
> 本文随仓库推送；工作现场（脚本/XPI/实验数据）在本地 `S:\apps\llm\agentwork\qbf-reimpl\.tmp\`（gitignored，机器更换需按 §4 重建）。

## 1. 当前状态（接手前已核实）

- 仓库：https://github.com/takomitkm/qbf-reimpl （public，Apache-2.0，`main`）
- 本地工作树：`S:\apps\llm\agentwork\qbf-reimpl`，**干净**，远端 `main` = **`9c96268`**。
- 已完成并推送：
  - 任务书 `docs/TASK.md`（用户原文）
  - Phase 1–5 报告：`docs/phase1…phase5-*.md`
  - Phase 6 D1–D3 实现：`reimpl/`（`04d9366` / `7bd7833` / `9c96268`），实现记录 `docs/phase6-implementation-notes.md`
- 验证状态：`deno test reimpl/tests/` → **28 passed / 0 failed**；`deno lint reimpl/src/` 干净；Firefox 162 BiDi `webExtension.install` 冒烟安装 OK。**UI 未做点击级验证**（原因与出路见 §5）。
- 样本：QBF **v11.8.1**，SHA-256 `d7aaedfd00324af60b275b6084853be1746b6156f27d8a1242756ffca0cd50ed`（AMO file 5465498）；下载/校验见 `samples/README.md`。原 XPI 与解压树在 `.tmp/dl-qbf-11.8.1/`、`.tmp/x-qbf-11.8.1/`（**不入库**；上游 MIT，只引用不复刻）。
- 用户口径（本任务线）：「自动继续后续任务，有问题再停下来」+「做一步推一步」（每个定义好的 diff 单独 commit + `env -u GITHUB_TOKEN git push`；GITHUB_TOKEN env 会 403）。

## 2. 重实现现状速览（`reimpl/`）

- **MV3**（`background.scripts` + `type:module`；Firefox 不支持 MV3 `service_worker`）、Firefox ≥142、零第三方运行时依赖。
- 入口：toolbar action → `quicksave.html`（Quick Save）；`toggle-qbf`（Ctrl+Shift+F）与工具栏右键菜单 → 单实例 `window.html`（Save/Find/Tabs/History 四模式已可用）。
- 纯逻辑模块（Deno 可测）：`src/core/{util,paths,search,save,undo,store,history}.js`；打分/排序/推荐规则/Undo 语义的规格在 `docs/phase5-implementation-spec.md` §2。
- 存储键（只用 `storage.local/session`）：`recentFolders, folderUsageCounts, homeFolder, qbfWindowBounds, lastSave(session)`。

## 3. 延后项清单（按建议实施顺序，= 后续 diff）

每项都给：做什么 → QBF 行为证据（docs/phase3 章节 + 样本 `file:line`，样本根 `.tmp/x-qbf-11.8.1/`）→ 验收。

### D4 设置页 + 导出/导入 + Home 文件夹 + Pinned 带
- 做什么：Settings 视图（分组参照 QBF：Appearance · Saving · Home folder · Shortcuts · Motion · Snapshots · Data · About）；只暴露**活键**——`recentFolders/folderUsageCounts/homeFolder/qbfWindowBounds` 之外的行为键：`qsEnterAutoSave` 等价（第二回车确认）、`skipSaveConfirm`、（可选）保存/关闭延时。JSON 导出/导入：按 SETTINGS_DEFAULTS 类型校验、未知键忽略；**文件夹引用按 `{id,path}` 存储、跨 profile 用 path 解析**（QBF 的 `importedFolder`）。主窗口 Save 的树加 Pinned 带：Home 首位 + `quickLinks`（存储 `quickLinks: [{id,path}]`、`homePinIndex`），拖拽/⌥⌘↑↓ 排序。
- 证据：phase3 §9.1（键清单+哪些是死键：`deleteHoldDelay/holdStayDelay/doubleEscDelay/enterSaveDelay/skipDeleteConfirm` 在 11.8 已无读取者——**别实现死键**）；§13 设置分组；`popup.js:388-468`（defaults）、`2243-2310`（importedFolder/import）、`1347-1503`（SETTINGS_UI 分组）、`12924-12980`（Pinned/Recent 带）、`6201`（pins_reorder undo）。
- 验收：设置改动立即生效并持久；导出的 JSON 在另一 profile 导入后 Home/pins 按 path 恢复；新 core 模块（如 `settings.js`）有 Deno 单测。

### D5 快照/备份（bookmarks → Netscape HTML）
- 做什么：`alarms` 每日 `qbf-snapshot`（可选 schedule off/daily/weekly/monthly + 时间），错过启动补跑；生成**Netscape Bookmark HTML**；存储或（可选 `downloads` 权限）下载；保留 N 份（默认 3，clamp 1–30）。Settings 里加「Snapshot now / Export bookmarks / Export settings」按钮。
- 证据：phase3 §8 全流程；`background.js:1584-1611`（rearm/catchUp）、`1628-1768`（capture/retention/下载兜底 `anchorDownload 52-56`）、`1650-1689`（HTML 格式）。注意：QBF **无恢复导入代码**（文件交给 Firefox 原生导入）。
- 坑：`downloads` 用 `optional_permissions`，先 `permissions.contains` 再 `request`，拒绝时 `<a download>` 兜底（QBF 就这么干，E1/E9 未实测）。快照写 `storage.local` 有配额风险——大库建议直接走下载路线，存储只留元数据（设计决策，标注清楚）。
- 验收：开/关调度、每日一次节流（<23h 跳过）、保留裁剪、下载文件名 `QBF Exports/<date>/…`；纯逻辑（时间节流/保留排序）加 Deno 单测。

### D6 批量保存（多标签 / 多文件夹）+ 批量 Undo
- 做什么：Tabs 模式多选（Space/⌘-click/Shift↓），≥2 个进入命名步骤，`bookmarks.create` ×N，一条 `multi_create` undo（逐个 remove）；Find/Save 的「Also save to」（⌘⏎/⌘-click 目标文件夹，路径条变多 token 可×删除）。
- 证据：phase3 §5.4 多选来源（`tabs.onHighlighted` → `tabsHighlightChanged`，`background.js:501-531`）、quicksave `doSaveTabs 3853-3938`、`multi_create` undo（`popup.js:12007,15557,15718,15848,16765`；undo 逐个 remove `15246-15250` 一带）；多目标 `popup.js:15796-15895`、token 条 `10683-10912`。
- 验收：已含该 URL 的目标跳过；部分失败有 banner；undo 复原为「全删这批」。

### D7 Tabs 打磨：tab 组标题、窗口折叠、窗口自定义名
- 做什么：`tabGroups.query({})` 给组行加标题/颜色；折叠状态用 `sessions.setWindowValue(wid,"qbfTabsFolded")`（随窗口关闭自动消失，且与 Quick Save 的 Tabs 面板共享）；`windowCustomNames` 设置。
- 证据：phase3 §5.4、§11；`popup.js:14635-14660`（readTabFolds/loadTabGroups）、quicksave `3268-3287`；E6 已实测 `tabGroups.query` 可用（空数组）。
- 验收：有真实分组/多窗口时显示正确；折叠记忆在窗口存续期内保持。

### D8 推荐增强（可选，最后做）
- 做什么：在 D1 简单规则上叠加 QBF 式信号（不学习版）：URL 域名 ↔ 文件夹内书签域名重合、标题词干 ↔ 文件夹名重合；若做「学习」才需要 `folderWords` + 页面正文（`scripting.executeScript`/`tabs.executeScript` 读 innerText，E5 已实测可用）。**建议做到无页面正文为止**，页面正文读取需说明权限必要性（host `*://*/*` 已是 QBF 同款，但我们应尽量最小化）。
- 证据：phase3 §6（六信号+权重+门槛、`utils-shared.js:411-571`、`stemWord` 词干、`heldScan` LRU）；**标注：规则是新设计，不得写成 QBF 原算法**。
- 验收：纯函数（域名/词干打分）Deno 单测；可整体关闭。

### D9 UI 点击级验证（reimpl 自身；见 §5 配方）
- 给 reimpl 加一个 dev-only 自检页或 BiDi 可驱动的 DOM 测试路径，覆盖：Quick Save 保存→`bookmarks.search({url})` 复核→Undo；Find 删除/重命名；Tabs 切换/关闭；History 打开。

## 4. 验证环境配方（本机重建方法）

**前提**：本机 Firefox 162.0.2 在 `C:\Program Files\Mozilla Firefox\firefox.exe`；**用户自己的 Firefox 一直在跑**——只能 `-no-remote -profile <临时目录>`，绝不碰 `profiles.ini`/用户 profile；脚本按命令行里含 `ff-profile-qbf` 精确杀进程（`kill_ff.py`）。

本地已有全套脚本（`.tmp/scripts/`，gitignored，丢了按下面要点重写）：

- `bidi.py`：纯标准库 WebSocket BiDi 客户端（握手/分帧/mask/JSON）。要点：`params` 必须为对象（空 `{}`）；先 `session.new`（cap `{}`），用完 **必须 `session.end`**（FF 只允许 1 个活动 session；socket 断了 session 也会残留 → 重启 Firefox）。
- `ffenv.py`：`kill_all / launch / uuid_of / PROFILE`。要点：
  - 启动 env 必带 **`MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`**（否则 `script.evaluate` 在扩展页报 System access required）；
  - 强杀后残留 `parent.lock` 会让下次启动卡「Close Firefox」框 → launch 前删锁（已内置）；
  - QBF uuid 从 profile `prefs.js` 的 `extensions.webextensions.uuids` 读（`webExtension.install` 临时装**不写** `extensions.json`）；
  - `QBF_NO_EXT=1` 跳过装 QBF（纯原生基线）、`QBF_PROFILE=` 换 profile。
- `p4lib.py`：`start()` = kill→launch→装 harness→等 `harness.html` context；`evjson()` = JS 侧 `JSON.stringify` 再解析（BiDi local-value 直接序列化对象会变成 pair 列表）。`stop()` 必须调。
- `harness-ext/`：自写 MV2 测试扩展（权限全家桶 + `commands.probe-cmd`），bg `tabs.create` 自开 `harness.html`，在**它自己的 realm** 里跑 `browser.*` 实验。
- 实验脚本：`p4_native_search.py`（E1）、`p4_perf_search.py`（E2，**profile 必须放 C: 盘**，S: 盘 Places 写慢 ~20×；10k 起每档要几十分钟）、`p4_misc.py`（E3/E5/E6/E7/E8）、`p6_smoke_reimpl.py`（打包 `reimpl/` + `webExtension.install` 冒烟）。
- 纪律：跑任何 `.py` 前 `py_precheck`（结果只打印 ASCII，`ensure_ascii=True`——终端是 ACP936，中文回显不可判读，见工作区 AGENTS.md）；Deno 2 在本机可用（`deno test/lint`）。

## 5. 已知缺口与出路

1. **QBF 原扩展 UI 未点击级验证**（Phase 3 结论是静态+局部实测）：BiDi 禁止 `browsingContext.navigate` 到 `moz-extension://`，QBF 的窗口只能由它自己的 command/menu（需真实用户手势）打开。出路：(a) 用户手动装 QBF 走查，agent 记录；(b) OS 级输入自动化（重，暂不做）。
2. **reimpl 自身可做点击级验证**：扩展**自己** `tabs.create(runtime.getURL(...))` 打开的页面会出现在 `browsingContext.getTree` 里，BiDi 可对该 context `script.evaluate`（Phase 4 harness 已走通）。建议 D9：给 reimpl background 加 dev 消息（如 `qbf:devOpenPage`）开自己的 `window.html/quicksave.html` 为标签页，再用 DOM dispatch 驱动 + 断言 `bookmarks` 状态。
3. 未实测项（phase4 §5）：E4 `action.openPopup` 手势约束（FF<149）、E9 快照/可选权限流程、E10 history/sessions 字段逐项、`storage.session` 跨 background 重载生命周期、多窗口 undo 不共享（静态结论）。
4. Phase 3 §12 开放问题：`tree_reorder_batch`/`pins_reorder` 的 UI 触发（拖拽路径未逐行读）——做 D4 前先看 `popup.js:6612,6201` 附近。

## 6. 硬约束（每个 diff 都适用）

- 只引用 QBF 行为，**不复刻其代码/算法文本**（上游 MIT、本仓库 Apache-2.0；推荐规则等新设计要注明不是 QBF 原算法）。
- Firefox 原生能力优先（TASK.md §4 删除清单不许复活）：不建持久书签索引/搜索引擎/事务框架；搜索顺序 = `bookmarks.search` → `getTree` 路径映射 → 轻量过滤排序。
- 每个 diff：单一目标 + 明确文件范围 + Deno 测试 + 测试结果 + lint + 冒烟安装；commit 后立即 push；有问题停下来问。
- 临时文件（XPI、profile、zip、实验 JSON）一律 `.tmp/`，删除走回收站（工作区规则）；不往用户机器装任何东西（临时 BiDi 安装随进程结束消失，不算安装）。

## 7. 快速自检（新会话开工第一条）

```bash
cd S:\apps\llm\agentwork\qbf-reimpl
git log --oneline -3        # 应为 9c96268 开头；若 GitHub 更新过先 git pull
git status --porcelain      # 应为空
deno test reimpl/tests/     # 28 passed
deno lint reimpl/src/       # clean
```

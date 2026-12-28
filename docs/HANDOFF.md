# HANDOFF — 延后项交接（2026-12-29，D4 完成后更新）

> 给下一个会话的开工包：当前状态、延后项清单（含 QBF 行为证据与验收标准）、本机验证环境与脚本配方、已知坑。
> 本文随仓库推送；工作现场（脚本/XPI/实验数据）在本地 `S:\apps\llm\agentwork\qbf-reimpl\.tmp\`（gitignored，机器更换需按 §4 重建）。

## 1. 当前状态（接手前已核实）

- 仓库：https://github.com/takomitkm/qbf-reimpl （public，Apache-2.0，`main`）
- 本地工作树：`S:\apps\llm\agentwork\qbf-reimpl`，**干净**，远端 `main` = **`cef52cb`**。
- 已完成并推送：
  - 任务书 `docs/TASK.md`（用户原文）
  - Phase 1–5 报告：`docs/phase1…phase5-*.md`
  - Phase 6 实现：D1–D3（`04d9366` / `7bd7833` / `9c96268`）、HANDOFF 包（`0d9e86d`）、D4（`751fdc2` + `9538523`）、**D5 快照/备份**（`cef52cb`），实现记录 `docs/phase6-implementation-notes.md`
- 验证状态：`deno test reimpl/tests/` → **47 passed / 0 failed**；`deno lint reimpl/src/` 干净；Firefox 162 BiDi 冒烟安装 OK。**D4/D5 均已做 BiDi DOM 级验证**（`browsingContext.create` 空标签 + `navigate` 可达 `moz-extension://`；`.tmp/scripts/p6_d4_dom*.py`、`p6_d5_dom.py` 全 PASS）。QBF 原扩展 UI 仍未点击级走查（§5.1）。
- 样本：QBF **v11.8.1**，SHA-256 `d7aaedfd00324af60b275b6084853be1746b6156f27d8a1242756ffca0cd50ed`（AMO file 5465498）；下载/校验见 `samples/README.md`。原 XPI 与解压树在 `.tmp/dl-qbf-11.8.1/`、`.tmp/x-qbf-11.8.1/`（**不入库**；上游 MIT，只引用不复刻）。
- 用户口径（本任务线）：「自动继续后续任务，有问题再停下来」+「做一步推一步」（每个定义好的 diff 单独 commit + `env -u GITHUB_TOKEN git push`；GITHUB_TOKEN env 会 403）。

## 2. 重实现现状速览（`reimpl/`）

- **MV3**（`background.scripts` + `type:module`；Firefox 不支持 MV3 `service_worker`）、Firefox ≥142、零第三方运行时依赖。
- 入口：toolbar action → `quicksave.html`（Quick Save）；`toggle-qbf`（Ctrl+Shift+F）与工具栏右键菜单 → 单实例 `window.html`（Save/Find/Tabs/History/Settings 五视图）。
- 纯逻辑模块（Deno 可测）：`src/core/{util,paths,search,save,undo,store,history,settings}.js`；打分/排序/推荐规则/Undo 语义的规格在 `docs/phase5-implementation-spec.md` §2；设置/带/pin 规格在 `docs/phase6-implementation-notes.md` D4 段。
- 存储键：`recentFolders, folderUsageCounts, homeFolder, homePinIndex, quickLinks, qbfWindowBounds, lastSave(session)` + 活设置键（`saveCloseDelay, qsCloseDelay, qsEnterAutoSave, uiCornerStyle, showBorders, showModeEmojis, showButtonTooltips, themeMode, animationsDisabled, animationSpeed, snapshotSchedule, snapshotTime, snapshotRetention, snapshotBundleSettings, snapshotAutoDownload, snapshotLastRun`）。
- 撤销动作 kinds：`create/rename/move/move_rename/delete/delete_batch/close_tab` + D4 新增 `pins_reorder`（带 `quickLinks`+`homePinIndex` 快照）、`home_change`（带 `prevHome`）、`settings_reset`（带 `prev` 全量键快照）。

## 3. 延后项清单（按建议实施顺序，= 后续 diff）

### ~~D4 设置页 + 导出/导入 + Home 文件夹 + Pinned 带~~（✅ 完成，`751fdc2`+`9538523`）

- 交付：`core/settings.js`（活键 defaults/类型校验导入/导出形状/path 解析/带纯函数）+ 主窗口 Settings 视图（七组）+ 导出/导入 JSON + Save 树 Pinned/Recent/Library 三带 + Pin/Unpin/Set as Home 右键 + ⌃⌘Alt+↑↓ 移 pin + `pins_reorder`/`home_change`/`settings_reset` Undo + 两段 Enter 确认 + `saveCloseDelay` 自动关窗 + quicksave pin 带与两段 Enter。
- 验证：Deno 单测 40 项全绿；BiDi DOM 验证三支脚本全 PASS（设置组渲染/带序/Home 位置/导出形状/跨 profile 导入按 path/pin 移动+Undo/quicksave 两段 Enter）。
- **实现决策记录**（后续 diff 可能用到）：
  - 死键不建模（`deleteHoldDelay/holdStayDelay/doubleEscDelay/enterSaveDelay/skipDeleteConfirm/skipSaveConfirm/bfShowNonEmpty`——11.8 全部无读取者）；导出文件不含 QBF 的 45 个 EXPORT_ONLY 色键，与 QBF 互导时对方按 defaults 补齐。
  - **导入解析前必须现读树**（`loadIndex()`），不能用品面打开时的 `state.folders` 快照——DOM 验证抓出的真 bug。
  - Home 失效（文件夹被删）回退 Bookmarks Toolbar（= QBF `liveHome()`+默认根语义）；Home 恒在 pin 带内且不可 Unpin；根不可 pin。
  - `qsCloseDelay` <300ms = 不延时（QBF `closeDelay()` 语义）；主窗口自动关窗任意按键取消（简化版 QBF `makeAutoClose`——只做了 key-cancel，未做指针移动取消）。

### ~~D5 快照/备份~~（✅ 完成，`cef52cb`）

- 交付：`core/snapshot.js`（节奏闸/nextAlarmTime/retentionClamp/Netscape HTML/bundle 注释/pruneKeys）+ background 闹钟（install/startup 布防 + 页面加载兜底 + onAlarm 捕获 + 启动补跑）+ `captureSnapshotNow(force)`（存储 `qbfSnapshot_<戳>.html`（可选 settings json）+ auto-download（optional `downloads` 权限，anchor 兜底）+ 保留裁剪）+ Settings「Snapshot now」「Bookmarks Export…」+ Schedule/Time 改动即重布闹钟。**无恢复导入代码**（与 QBF 一致，HTML 交给 Firefox 原生导入）。
- 验证：Deno 单测 47 项全绿；BiDi DOM 验证捕获形状/保留裁剪/设置按钮/闹钟周期（daily→1440、off→清除）全 PASS；抓出并修复两个真 bug（裁剪漏算本次快照、`qbf:snapshotNow` 响应对象误当字符串）。
- 实现决策：裁剪按 QBF 语义在 set 后全量 `get(null)` 计数（本次快照参与候选）；`downloads` 权限走 `optional_permissions`，background 无法 anchor 兜底（无 DOM），失败静默留存储副本（用户可从 Settings 再导出）。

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

1. **QBF 原扩展 UI 未点击级验证**（Phase 3 结论是静态+局部实测）：QBF 的窗口只能由它自己的 command/menu（需真实用户手势）打开，`browsingContext.create` 直导航到其 `moz-extension://` 页会落回 about:blank。出路：(a) 用户手动装 QBF 走查，agent 记录；(b) OS 级输入自动化（重，暂不做）。
2. **reimpl 自身可做点击级验证（已在 D4 落地并修正认知）**：BiDi **可以**驱动扩展自己的页面——`browsingContext.create` 先开空标签，再 `browsingContext.navigate` 到 `moz-extension://<uuid>/<page>`（create 时直接给扩展 URL 无效）；uuid 从 profile `prefs.js` 的 `extensions.webextensions.uuids` 读（注意值是转义 JSON，按 `user_pref("...uuids", "...")` 整段取出再反转义）。evaluate 的返回若不是页面侧 `JSON.stringify` 过的字符串，BiDi 会把它序列化成 pair-list——统一走 p4lib.evjson 的包裹姿势。配方见 `.tmp/scripts/p6_d4_dom*.py`。
3. 未实测项（phase4 §5）：E4 `action.openPopup` 手势约束（FF<149）、E10 history/sessions 字段逐项、`storage.session` 跨 background 重载生命周期、多窗口 undo 不共享（静态结论）。~~E9 快照/可选权限流程~~：D5 已实测 `optional_permissions:["downloads"]` 装载 + `permissions.contains` 路径（BiDi DOM 验证里 autoDownload=false 分支）；`permissions.request` 弹窗分支仍需真人点一次（自动化无法批准浏览器级权限弹窗）。
4. Phase 3 §12 开放问题：拖拽排序（D4 只做了键盘 ⌃⌘Alt+↑↓ 与右键菜单；拖拽路径未做，QBF 有 6px 阈值 ghost 拖拽）。

## 6. 硬约束（每个 diff 都适用）

- 只引用 QBF 行为，**不复刻其代码/算法文本**（上游 MIT、本仓库 Apache-2.0；推荐规则等新设计要注明不是 QBF 原算法）。
- Firefox 原生能力优先（TASK.md §4 删除清单不许复活）：不建持久书签索引/搜索引擎/事务框架；搜索顺序 = `bookmarks.search` → `getTree` 路径映射 → 轻量过滤排序。
- 每个 diff：单一目标 + 明确文件范围 + Deno 测试 + 测试结果 + lint + 冒烟安装；commit 后立即 push；有问题停下来问。
- 临时文件（XPI、profile、zip、实验 JSON）一律 `.tmp/`，删除走回收站（工作区规则）；不往用户机器装任何东西（临时 BiDi 安装随进程结束消失，不算安装）。

## 7. 快速自检（新会话开工第一条）

```bash
cd S:\apps\llm\agentwork\qbf-reimpl
git log --oneline -3        # 应为 cef52cb 开头；若 GitHub 更新过先 git pull
git status --porcelain      # 应为空
deno test reimpl/tests/     # 47 passed
deno lint reimpl/src/       # clean
```

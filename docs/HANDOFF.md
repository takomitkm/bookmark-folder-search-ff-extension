# HANDOFF — 延后项交接（2026-12-29，D9 完成后更新）

> 给下一个会话的开工包：当前状态、延后项清单（含 QBF 行为证据与验收标准）、本机验证环境与脚本配方、已知坑。
> 本文随仓库推送；工作现场（脚本/XPI/实验数据）在本地 `S:\apps\llm\agentwork\bookmark-folder-search-ff-extension\.tmp\`（gitignored，机器更换需按 §4 重建）。

## 1. 当前状态（接手前已核实）

- 仓库：https://github.com/takomitkm/bookmark-folder-search-ff-extension （public，Apache-2.0，`main`；旧名 `qbf-reimpl` 由 GitHub 重定向）
- 本地工作树：`S:\apps\llm\agentwork\bookmark-folder-search-ff-extension`，**干净**，远端 `main` = **`5bfb950`**（+ 本 docs 提交）。
- 已完成并推送：
  - 任务书 `docs/TASK.md`（用户原文）
  - Phase 1–5 报告：`docs/phase1…phase5-*.md`
  - Phase 6 实现：D1–D3（`04d9366` / `7bd7833` / `9c96268`）、HANDOFF 包（`0d9e86d`）、D4（`751fdc2` + `9538523`）、D5 快照（`cef52cb` + docs）、D6 批量保存（`3aea56a` + docs）、D7 Tabs 打磨（`8d8c4c7` + docs）、**D8 智能文件夹猜测**（`5bfb950`）。实现记录 `docs/phase6-implementation-notes.md`。
  - **D9 UI 点击级自检**：`.tmp/scripts/p6_d9_dom.py`（gitignored）四表面串联全 PASS——Quick Save 保存→复核→Undo、Find 删除/还原/重命名、Tabs 切换/关闭/重开、History 重开。§3 延后清单 **D4–D9 至此全部完成**。
- 验证状态：`deno test reimpl/tests/` → **60 passed / 0 failed**；`deno lint reimpl/src/` 干净；Firefox 162 BiDi 冒烟安装 OK。**D4–D9 均有 BiDi DOM 级验证 PASS**（`browsingContext.create` 空标签 + `navigate` 可达 `moz-extension://`；`.tmp/scripts/p6_d4_dom*.py`…`p6_d9_dom.py`）。QBF 原扩展 UI 仍未点击级走查（§5.1）。
- 样本：QBF **v11.8.1**，SHA-256 `d7aaedfd00324af60b275b6084853be1746b6156f27d8a1242756ffca0cd50ed`（AMO file 5465498）；下载/校验见 `samples/README.md`。原 XPI 与解压树在 `.tmp/dl-qbf-11.8.1/`、`.tmp/x-qbf-11.8.1/`（**不入库**；上游 MIT，只引用不复刻）。
- 用户口径（本任务线）：「自动继续后续任务，有问题再停下来」+「做一步推一步」（每个定义好的 diff 单独 commit + `env -u GITHUB_TOKEN git push`；GITHUB_TOKEN env 会 403）。

## 2. 重实现现状速览（`reimpl/`）

- **MV3**（`background.scripts` + `type:module`；Firefox 不支持 MV3 `service_worker`）、Firefox ≥142、零第三方运行时依赖。
- 入口：toolbar action → `quicksave.html`（Quick Save）；`toggle-qbf`（Ctrl+Shift+F）与工具栏右键菜单 → 单实例 `window.html`（Save/Find/Tabs/History/Settings 五视图）。
- 纯逻辑模块（Deno 可测）：`src/core/{util,paths,search,save,undo,store,history,settings,snapshot,recommend}.js`；打分/排序/推荐规则/Undo 语义的规格在 `docs/phase5-implementation-spec.md` §2；设置/带/pin 规格在 `docs/phase6-implementation-notes.md` D4 段，快照/批存在 D5/D6 段，内容信号在 D8 段。
- 存储键：`recentFolders, folderUsageCounts, homeFolder, homePinIndex, quickLinks, qbfWindowBounds, lastSave(session)` + 活设置键（`saveCloseDelay, qsCloseDelay, qsEnterAutoSave, suggestEnhanced, uiCornerStyle, showBorders, showModeEmojis, showButtonTooltips, themeMode, animationsDisabled, animationSpeed, snapshotSchedule, snapshotTime, snapshotRetention, snapshotBundleSettings, snapshotAutoDownload, snapshotLastRun`）+ D5 快照 `qbfSnapshot_<戳>.html`（可选 `qbfSnapshotSettings_<戳>.json`）+ D7 `windowCustomNames`。
- 撤销动作 kinds：`create/rename/move/move_rename/delete/delete_batch/close_tab` + D4 新增 `pins_reorder`（带 `quickLinks`+`homePinIndex` 快照）、`home_change`（带 `prevHome`）、`settings_reset`（带 `prev` 全量键快照）+ D6 新增 `multi_create`（带 `shots:[{bookmarkId,url,folderId}]`，逐个 remove）。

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
- 交付：`core/snapshot.js`（节奏闸 daily 23h / weekly 167h / monthly 671h、`nextAlarmTime`、`retentionClamp` 1–30、Netscape HTML、bundle base64 注释、`pruneKeys`）+ background 闹钟（install/startup 布防 + 页面加载兜底 + onAlarm 捕获 + 启动补跑）+ `captureSnapshotNow(force)`（存储 `qbfSnapshot_<戳>.html` + 可选 settings json + `snapshotLastRun`；auto-download 走 optional `downloads` 权限、无 DOM 时静默留存储；set 后全量 `get(null)` 裁剪）+ Settings「Snapshot now」「Bookmarks Export…」+ Schedule/Time 改动即重布闹钟。**无恢复导入代码**（与 QBF 一致，HTML 交给 Firefox 原生导入）。
- 证据：phase3 §8 全流程；`background.js:1584-1611`（rearm/catchUp）、`1628-1768`（capture/retention/下载兜底 `anchorDownload 52-56`）、`1650-1689`（HTML 格式）。
- 验证：Deno 单测 47 项全绿；BiDi DOM 验证捕获形状/保留裁剪/设置按钮/闹钟周期（daily→1440、off→清除）全 PASS；抓出并修复两个真 bug（裁剪漏算本次快照致总量多 1、`qbf:snapshotNow` 响应对象误当字符串拼状态条）。

### ~~D6 批量保存~~（✅ 完成，`3aea56a`）
- 交付：`decideMultiSave`（按 (url,folder) 去重、已含 URL 的目标跳过、`titleForUrl` 每标题）+ `applyMultiSave`（逐个 create，单目标失败不 reject 整批；一条 `multi_create` undo 只记落库项，失败项带 error 字段）+ undo 反向逐个 remove。Tabs 模式 ⌘-click/Space 多选、Shift↓ 扩选、Save 变「Save N tabs」写入猜测夹；Save 模式 ⌘-click 文件夹行标「Also save to」（**标记不动主选**），路径条变多 token 可×删除，一页写 主+额外 夹。**批存前 `loadIndex()`**（树可能已变，猜测不能指向已删夹）。
- 证据：phase3 §5.4 多选来源（`tabs.onHighlighted` → `tabsHighlightChanged`，`background.js:501-531`）、quicksave `doSaveTabs 3853-3938`、`multi_create` undo（`popup.js:12007,15257-15277`）；多目标 `popup.js:15796-15895`、token 条 `10683-10912`。
- 验证：Deno 单测 52 项全绿；`p6_d6_dom.py` BiDi DOM PASS（tabs 选2→存2→撤销0；also-save 标签/主选保 Alpha/token/存1-1-1/撤销0-0-0）；DOM 抓出「⌘-mark 会移动主选」真 bug 并修。

### ~~D7 Tabs 打磨~~（✅ 完成，`8d8c4c7`）
- 交付：`history.js` 的 `groupTabsByWindow` 增 `{customNames, currentWindowId}`（自定义名优先、当前窗口置顶、单窗口 "Window"+solo 不画头）+ `pruneWindowNames`（按存活窗口 id 清理）+ `decorateTabGroups`（按 `groupId` join 组标题/颜色）。`window.js`：`loadTabs` 读 tabGroups（API 守卫）、`windowCustomNames`（清理后回写）、当前窗口 id、每窗折叠态 `sessions.getWindowValue(wid, "qbfTabsFolded")`；查询态全展开（QBF V-07）；点头折叠/展开该窗（⌥-click 全部）、双击重命名（存 storage.local）；分组行 "▣ 组名 " + 彩色点（CSS 覆盖 Firefox 全组色）。manifest 加 `tabGroups` 权限（MV3 已验证：干净探针装 `browser.tabGroups.query` 可用；无权限则命名空间 undefined，故读取全 API 守卫）。
- 证据：phase3 §5.4、§11；`popup.js:14635-14660`（readTabFolds/loadTabGroups）、`quicksave.js:3268-3287`（solo/header 规则）；E6 已实测 `tabGroups.query` 可用。
- 验证：Deno 单测 55 全绿；`p6_d7_dom.py` BiDi DOM PASS（两头、组行 "▣ Research" + 色点、折叠缩行且 reload 后仍在、重命名 → "Work" 标签 + windowCustomNames 落库）。
- 注：QBF 的折叠态与 Quick Save Tabs 面板**共享**；reimpl 目前只在主窗口 Tabs 用该键（quicksave 未接入，见下"剩余"）。

### ~~D8 推荐增强~~（✅ 完成，`5bfb950`）
- 交付：`core/recommend.js`（纯，+5 测试）——**新设计非 QBF 原算法**（头注已标）：只取不需要 `folderWords` 学习库、也不需要页面正文的两条信号：domain（文件夹直属书签 host 与页面 host 重合率）+ name（页面标题/路径词与该夹及祖先名重合率），`score = 1.0*domain + 0.75*name × frecencyBoost`；`guessFolderEnhanced` 返回 `{folderId, source: existing|content|fallback|none}`。Settings > Saving 开关 `suggestEnhanced`（默认 on）可整体关闭。**范围=仅主窗口**（quicksave 的后台索引不带书签 URL，为其加内容信号违背 TASK.md §4 最小化；源码注释有取舍理由）。
- 验证：Deno 单测 60 全绿；`p6_d8_dom.py` BiDi DOM PASS（curl.se 页选 Curl 夹、开关 off 后不选）。DOM 抓出两真 bug：`loadContext` 被扩展自身标签污染猜测（过滤同来源 tab）、init 未把光标落到猜测行（`state.sel` 缺失，Enter/Save 忽略猜测）。

### ~~D9 UI 点击级验证~~（✅ 完成，`.tmp/scripts/p6_d9_dom.py`）
- 交付：一支脚本串联四表面（每步先播种再 reload，杜绝陈旧内存索引污染）：Quick Save（选夹→Shift+Enter 保存→`bookmarks.search` 复核→Ctrl+Z 归零+"Undone"）、Find（搜行→⌘⌫ 删→Ctrl+Z 还原→F2 重命名）、Tabs（Enter 切换、Close tab→Undo 重开、无误建书签）、History（访问+关标签→列出→Enter 重开）。**RESULT: PASS（4/4）**。
- 环境坑（脚本侧）：QS 默认带=Home+前 3 Recent，播种要把目标夹设成 `homeFolder` 才会出现在默认列表；**后台标签定时器被 Firefox 节流**，Find 防抖类交互前要 `tabs.update({active:true})`。
- 本任务线（HANDOFF §3）至此全部完成。剩余人工项见 §5。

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
2. **reimpl 自身可做点击级验证（已在 D4 落地并修正认知）**：BiDi **可以**驱动扩展自己的页面——`browsingContext.create` 先开空标签，再 `browsingContext.navigate` 到 `moz-extension://<uuid>/<page>`（create 时直接给扩展 URL 无效）；uuid 从 profile `prefs.js` 的 `extensions.webextensions.uuids` 读（注意值是转义 JSON，按 `user_pref("...uuids", "...")` 整段取出再反转义）。evaluate 的返回若不是页面侧 `JSON.stringify` 过的字符串，BiDi 会把它序列化成 pair-list——统一走 p4lib.evjson 的包裹姿势。配方见 `.tmp/scripts/p6_d4_dom*.py`。**D9 补充纪律**：每步检查要**先播种后 reload**（页面内存索引/存储是打开时的快照）；驱动防抖/定时类交互前把目标标签 `tabs.update({active:true})`——**后台标签定时器被 Firefox 节流**，不置前时 100ms 防抖永远不触发（`p6_d9_dom.py` 踩实）。完整串联示例见该脚本。
3. 未实测项（phase4 §5）：E4 `action.openPopup` 手势约束（FF<149）、E10 history/sessions 字段逐项、`storage.session` 跨 background 重载生命周期、多窗口 undo 不共享（静态结论）。~~E9 快照/可选权限流程~~：D5 已实测 `optional_permissions:["downloads"]` 装载 + `permissions.contains` 路径（BiDi DOM 验证里 autoDownload=false 分支）；`permissions.request` 弹窗分支仍需真人点一次（自动化无法批准浏览器级权限弹窗）。
4. Phase 3 §12 开放问题：拖拽排序（D4 只做了键盘 ⌃⌘Alt+↑↓ 与右键菜单；拖拽路径未做，QBF 有 6px 阈值 ghost 拖拽）。
5. D7 剩余：QBF 的折叠态与 Quick Save Tabs 面板**共享**（同一 sessions 键 `qbfTabsFolded`）；reimpl 只在主窗口读写该键，quicksave 的 Tabs 面板未接入（1:1 需同键同逻辑）。
6. D8 剩余：内容信号只做在主窗口；Quick Save 弹窗保留 D1 规则（取舍见 `core/recommend.js` 头注），若未来要弹窗版，得先解决 `qbf:getIndex` 不带书签 URL 的问题。

## 6. 硬约束（每个 diff 都适用）

- 只引用 QBF 行为，**不复刻其代码/算法文本**（上游 MIT、本仓库 Apache-2.0；推荐规则等新设计要注明不是 QBF 原算法）。
- Firefox 原生能力优先（TASK.md §4 删除清单不许复活）：不建持久书签索引/搜索引擎/事务框架；搜索顺序 = `bookmarks.search` → `getTree` 路径映射 → 轻量过滤排序。
- 每个 diff：单一目标 + 明确文件范围 + Deno 测试 + 测试结果 + lint + 冒烟安装；commit 后立即 push；有问题停下来问。
- 临时文件（XPI、profile、zip、实验 JSON）一律 `.tmp/`，删除走回收站（工作区规则）；不往用户机器装任何东西（临时 BiDi 安装随进程结束消失，不算安装）。

## 7. 快速自检（新会话开工第一条）

```bash
cd S:\apps\llm\agentwork\bookmark-folder-search-ff-extension
git log --oneline -3        # 应为 5bfb950 之后的 docs 提交；若 GitHub 更新过先 git pull
git status --porcelain      # 应为空
deno test reimpl/tests/     # 60 passed
deno lint reimpl/src/       # clean
```

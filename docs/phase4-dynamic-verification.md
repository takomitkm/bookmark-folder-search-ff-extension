# Phase 4：动态验证（Firefox 162.0.2 真机）

> 运行环境：Windows 11，Firefox **162.0.2**（`C:\Program Files\Mozilla Firefox\firefox.exe`），隔离临时 profile，不与用户日常 Firefox 共用。
> 被测样本：QBF 11.8.1（与 Phase 1 同一 XPI，SHA-256 `d7aaedfd…` 已核验）以已签名方式装进临时 profile（`extensions/quick-bookmark-filer@philip.com.xpi`，`signedState 2`）。
> 驱动：WebDriver BiDi（纯 Python 标准库 WebSocket 客户端，`.tmp/scripts/bidi.py`、`ffenv.py`、`p4lib.py`）。**实验对象**：一个自写的临时审计扩展 `qbf-audit-harness@local.invalid`（MV2，用 `webExtension.install` 临时装），它启动时自开 `harness.html`，我们在其 extension realm 里执行 `browser.*`。
> 原始数据：`.tmp/e1_native_search.json`、`.tmp/e2_perf_search.json`、`.tmp/e_misc.json`（本地保留；结论转录于下）。

## 0. 平台约束（踩到的坑，供复现）

1. Firefox BiDi **不允许** `browsingContext.navigate` 到 `moz-extension://` URL（`unsupported operation … is not allowed in this context`）→ 无法直接用 BiDi 打开 QBF 自己的页面；QBF **UI 级**动态验证因此未做（见 §5）。
2. `script.evaluate` 在扩展页 realm 需要启动环境变量 **`MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`**。
3. 一个 WebDriver session 同时只能有一个：每个脚本结束必须 `session.end`，否则下次 `session.new` 报 `Maximum number of active sessions`。
4. `webExtension.install` 的临时扩展不写 `extensions.json`；moz-extension UUID 从 `prefs.js` 的 `extensions.webextensions.uuids` 读（profile 装 xpi 的 `uuid` 字段可为 null）。
5. `Stop-Process -Force` 强杀后 profile 里残留 `parent.lock`，下次启动弹「Close Firefox」框且 BiDi 端口不开 → 启动前清掉锁文件（临时 profile 专属）。
6. **S: 盘上的 profile 写入极慢**：`bookmarks.create` ≈200ms/个；同样操作在 C: 盘 ≈4–6ms/个（I/O 差异）。性能实验放 C: 盘 profile，且该 profile **不装 QBF**（避免 QBF 自己的索引重建混入原生 API 基线）。

## 1. E1 — `bookmarks.search()` 语义实测（对应 Phase 2 §5 E1）

测试树（每项为 `type / title / url`）：文件夹 `Web Tools`→子 `Downloaders`、`中文收藏`→子 `技术文章`、`日本語ブックマーク`、`Work`×2（toolbar 与 unfiled 同名）、`Café Möller`、`a+b (test) &c`；书签含 `curl - the command line`、`Curl tutorial`、`wget manual`、`中文标题测试`、`深度学习笔记`、`日本語テスト`、`Timesheet Q3`×2、`Cafe note no accents`、`café Möller exact`、`plus plus`、`Same URL dup`×2、无标题书签（仅 URL）。

| 探测 | 命中数 | 结果 / 结论 |
|---|---|---|
| `'curl'` | 2 | title 子串；大小写不敏感（`'CURL'` 同样 2） |
| `'gnu.org'` | 1 | URL 子串有效 |
| `{url:'https://example.com/same-url'}` | 2 | **精确**匹配（两条同 URL 都返回） |
| `{title:'Curl tutorial'}` | 1 | 精确 |
| `{title:'curl tutorial'}` | 0 | **`title` 精确且区分大小写** |
| `'Downloaders'` | 1 | 文件夹自身 title 命中 |
| `'Web Tools'` | 1 | 只命中文件夹本身；**子节点不因祖先名被命中**（路径不参与） |
| `'the command line'` | 1 | 仅命中标题含此串的书签 |
| `'curl tutorial'` | 1 | 多词 **AND** |
| `'wget manual'` | 1 | 词可跨 title/URL（title 含 wget，URL 含 gnu.org） |
| `'中文'` / `'标题'` / `'中文标题测试'` | 2 / 1 / 1 | **CJK 普通子串即可**（无需分词） |
| `'日本語'` | 2 | 同上 |
| `'café'` | 3 | 命中 `Café Möller`、`Cafe note no accents`、`café Möller exact` → **重音不敏感** |
| `'cafe Möller'` | 2 | 同上（去掉重音也能匹配文件夹+书签） |
| `'a+b'` / `'&c'` | 2 / 1 | 特殊字符按字面匹配 |
| `{}` | 33 | 返回**全部节点**（含根文件夹 Bookmarks Menu / Toolbar / tags / Other Bookmarks / Mobile Bookmarks） |
| `'zzzz-not-present-zzzz'` | 0 | 空结果 |
| `'untitled-no-title'` | 1 | 无标题书签按 URL 命中 |
| `'Work'` | 2 | 同名文件夹都返回 |
| `{query:'curl'}` | 2 | 对象形态与字符串等价 |
| `{url:'not a url'}` | 抛错 | `TypeError: Type error for parameter query … .url must match the format "url"` |
| `12345` | 抛错 | `Incorrect argument types for bookmarks.search.` |
| 返回节点字段 | — | `["id","title","index","dateAdded","type","url","parentId"]`，**无 `children`**（与 MDN 一致） |

→ 结论：**原生 `bookmarks.search` 覆盖"标题/URL 子串 + 多词 AND + 大小写/重音不敏感 + CJK 子串"**；**不支持**祖先路径匹配、无 URL 前缀/域过滤（url 精确）、无排序权重、无结果上限/分页。**路径补全必须靠 `getTree()` 构造 `id→path` 映射**（Phase 5 采用）。

## 2. E2 — `bookmarks.search()` 规模性能实测

profile 在 C: 盘、不装 QBF；批量 `bookmarks.create` 灌入 `Bulk 000000 notes`…（URL `https://siteN.example.com/page/K?q=M`），逐步追加。查询各 15 次（`performance.now()` 计，含扩展 API 往返）。

| 规模 | 灌入耗时 | `Bulk`（全命中）p50 / p95（n） | `Bulk 0042` p50/p95（n） | `site42.example.com` p50/p95（n） | `zzzz-nothing` p50/p95 | `BulkTest`（folder）p50/p95 | `getTree()` |
|---|---|---|---|---|---|---|---|
| 1,000 | 2.9 s | 15 / 20 ms（1001） | 1 / 4 ms（11） | 1 / 2 ms（10） | 1 / 1 ms | 1 / 2 ms | 27 ms |
| 10,000 | 41.3 s（+9k） | 162 / 213 ms（10001） | 8 / 56 ms（111） | 8 / 9 ms（103） | 4 / 7 ms | 5 / 6 ms | 232 ms |
| 50,000 | 350.6 s（+40k） | 912 / 1104 ms（50001） | 35 / 50 ms（115） | 43 / 47 ms（516） | 28 / 37 ms | 29 / 39 ms | 1238 ms |

（灌入速率：1k≈2.9ms/条；10k 阶段≈4.6ms/条；50k 阶段≈8.8ms/条 → 随树增大变慢，Places 写是串行的。）

→ 结论：
- 小结果查询 ≤50ms（50k 下也 30–45ms）；**全命中/大结果查询随 n 线性增长**（10k→162ms，50k→912ms）。
- `getTree()` 1k 27ms / 10k 232ms / 50k 1238ms → 适合**按需**构建 `id→path` 映射并缓存，不要每次键入都调。
- 输入需防抖 + 结果上限（Phase 5：100ms 防抖、结果 200 上限、路径映射缓存）。
- 原生不够的地方（路径、排序、范围过滤）→ 在内存映射上做轻量过滤/打分；不建持久索引、不引第三方库（符合任务书 §3.2 的决策顺序）。

## 3. E3 — 书签事件语义实测

- 可用性：`onCreated` / `onChanged` / `onMoved` / `onRemoved` 均为 object；**`onChildrenReordered` / `onImportBegan` / `onImportEnded` 均为 `undefined`**（与 BCD `false`、Phase 2 一致）。
- 实际操作 → 收到事件：
  - `bookmarks.update(folderId, {title})`（**文件夹改名**）→ `onChanged {title}`（1 条）
  - `bookmarks.update(bmId, {title})` → `onChanged {title}`
  - `bookmarks.move(bmId, {parentId})` → `onMoved {parentId, index, oldParentId, oldIndex}`
  - `bookmarks.remove(bmId)` → `onRemoved {parentId, index, node:{id,parentId,index,type,url,title}}`
  - `bookmarks.removeTree(folderId)` → **单条** `onRemoved`（只有被删文件夹；子节点不再单发）
- → 结论：缓存失效挂 `onCreated/onChanged/onMoved/onRemoved` 即可（文件夹改名也走 `onChanged`）；批量导入只能用 `onCreated` 防抖（Firefox 没有 import 事件）。

## 4. 其它实测（E5 / E6 / E7 / E8）

| 实验 | 结果 |
|---|---|
| E5 `tabs.executeScript`（扩展页 realm，host `*://*/*`，目标 `http://127.0.0.1:8123/`） | 成功，返回 `["{title:'Probe Page Title', text:'hello probe …'}"]`（无 content_script 也能按需注入） |
| E6 `browser.tabGroups` | 存在；`query()` 可调用；无分组时返回 `[]`（结构验证需有真实分组，未造） |
| E7 `storage.session` | 存在；`set({probe:{a:1}})` → `get('probe')` 读回 `{a:1}` |
| E8 `browser.commands` | 存在；`getAll()` 见 `probe-cmd`（Alt+Shift+Y）；`update({name:'probe-cmd', shortcut:'Alt+Shift+Z'})` 成功；再 `getAll()` 为 Alt+Shift+Z（可改键） |

（E4 `browserAction.openPopup` 的用户手势约束**未实测**；E9 快照/`downloads` 可选权限未实测；E10 history/sessions 返回字段未逐项实测。）

## 5. 本次**未**做动态验证的内容（限制与原因）

- **QBF 自身 UI 流程**（Quick Save 保存/搜索/推荐/Undo/快照）：BiDi 无法导航到 `moz-extension://`，未改走 Marionette 自动化；这些结论来自 Phase 3 静态分析，**未经真机点击验证**。
- `browserAction.openPopup()` 在 FF 142–148 的用户手势限制（BCD note）未实测。
- `storage.session` 跨 background 重载/浏览器重启行为未实测（只验了存在与读写）。
- 推荐学习（`folderWords` 写入、页面文本 stems 的 effect）未实测。
- 多窗口/Tabs 高亮/快捷键触发路径未实测。
- QBF 快照的 HTML 产物未实际生成验证。

## 6. 对 Phase 5 的直接输入

1. 搜索实现：**`bookmarks.search(query)` 作为候选源**（语义已验证）＋ `getTree()` 路径映射做**路径匹配/范围过滤/排序**；不建持久索引，不引入第三方搜索库。
2. 变更缓存：挂 `onCreated/onChanged/onMoved/onRemoved`（500ms 防抖重建）；文件夹改名也会触发 `onChanged`。
3. 性能预算：输入防抖 100ms；结果上限 200；路径映射惰性构建并缓存；50k 全扫描查询 ~0.9s（可接受，界面上显示 "Indexing/Searching…"）。
4. 需要"精确 title 大小写敏感"的地方（如按 title 精确匹配）自行归一后再比较（原生 `{title}` 精确且区分大小写）。
5. `getTree()` 在 50k 上 ~1.2s → 不要每次按键都调用；启动/变更后建一次缓存。

---

*Phase 4 结束。*

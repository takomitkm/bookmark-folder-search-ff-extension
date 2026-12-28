# Phase 5：最终实现规格（Firefox 原生能力优先版）

> 输入：`docs/phase1`（样本）、`docs/phase2`（原生 API 覆盖）、`docs/phase3`（QBF 独有行为）、`docs/phase4`（真机实测）。
> 原则（任务书 §0/§11）：Firefox 提供基础设施，QBF 提供产品体验；不复刻 QBF 代码/算法/数据结构/架构，只还原用户可见行为与 Firefox 原生无法覆盖的逻辑。
> 目标平台：**Firefox 142+**（与 QBF 11.8.1 `strict_min_version` 一致）；manifest **MV3**（Firefox 不支持 MV3 `service_worker`（BCD `false`），使用 `background.scripts` + `"type":"module"`（FF 112+））。

## 1. 范围

### 1.1 本次实现（Phase 6）

| # | 功能 | 说明 |
|---|---|---|
| S1 | **Quick Save 弹窗**（`browser_action`/`action` default_popup） | 标题输入、文件夹搜索、路径条、默认列表（最近/推荐）、保存、重复安全、单步 Undo、`#tag` 标签、URL 保存（URL-as-Tab） |
| S2 | **QBF 主窗口**（`toggle-qbf` 命令打开的单实例 popup 窗口） | 四模式：**Save**（文件夹搜索/树/保存）、**Find**（书签搜索：范围/排序/重命名/删除）、**Tabs**（所有窗口标签页）、**History**（历史 + 最近关闭），共享 Undo |
| S3 | **文件夹搜索与排序** | 路径参与匹配；精确/前缀/词首/包含/仅路径五级；大小写与变音符归一；`folderUsageCounts` 频次加权（`1 + log2(count+1)*0.3`） |
| S4 | **推荐（guess）** | 简单可解释规则（不复制 QBF 六信号学习）：已存在书签的父文件夹 → 最近使用（`recentFolders` 按频次）→ `homeFolder` → 无 |
| S5 | **Undo** | 主窗口每窗口内存栈（≤20）；`storage.session.lastSave` 10 分钟 TTL 的单步跨打开取消；无 Redo |
| S6 | **入口/快捷键** | `_execute_action` → Quick Save；`toggle-qbf` → 主窗口开/关；工具栏按钮右键菜单「Open Quick Bookmark Filer」（可选） |

### 1.2 明确不做（架构约束，见 Phase 2 §3）

书签 CRUD/树/持久化/同步（`bookmarks.*`）、标签页/窗口管理（`tabs.*`/`windows.*`）、历史/最近关闭（`history.*`/`sessions.*`）、快捷键注册（`commands`）、菜单（`menus`）、存储（`storage.*`）、脚本注入（`scripting`）、标题抓取（`fetch` + host permission）、剪贴板（`paste` 事件 + `clipboardRead` 可选）。
不引入第三方库（无搜索库、无向量、无框架）；不做 i18n（硬编码英文，与 QBF 现状一致）；不做书签数据复制。

### 1.3 延后（已逆向、非本次实现）

- 快照备份（`alarms` 每日 + Netscape HTML + 保留策略）——Phase 3 §8。
- 设置页全量（87 键、导出/导入、外观色）——Phase 3 §9。
- 推荐学习（`folderWords` 页面文本 stems）与页面正文 `executeScript` 读取——Phase 3 §6。
- `pins`/`quickLinks`、Home 文件夹、Tabs 折叠、窗口自定义名、标签多选批量保存。
- `qbfFolderIndex` 持久化快照（仅当实测证明需要时）。

## 2. 功能规格（验收标准）

### S1 Quick Save（`quicksave.html` / `quicksave.js`）

1. 打开时读取**当前活动标签**（`tabs.query({active:true, currentWindow:true})`），标题预填；非 http(s)/about 可书签化 URL 时禁用保存。
2. **默认列表**（查询为空）：最近使用文件夹（`recentFolders` 前 8）→ 推荐文件夹（若不在最近里，选中它）→ 全部文件夹入口；当前选中项：推荐文件夹（如已有书签则其父文件夹）。
3. **文件夹搜索**：输入 50ms 防抖；分词 AND；每词须在**文件夹标题或其完整路径**（`A > B > C`）中命中（大小写/变音符归一）；排序级别 exact=5、前缀=4、词首=3、标题包含=2、仅路径=1，同级别按频次加权降序；最多 50 行；无结果给「No folders match」。
4. **路径条**：显示选中文件夹的祖先链（点击祖先可跳选）；`Clear` 回到搜索。
5. **保存**（Enter 或 Save 按钮；Shift+Enter = 保存但不关闭）：
   - 查同一 URL 既有书签 `bookmarks.search({url})`；
   - 已有书签且在本目录：标题相同 → no-op「Already saved」；标题不同 → `bookmarks.update(id,{title})`；
   - 已有书签在别处：`bookmarks.move(id,{parentId})`（+必要时 update 标题）；
   - 无书签：`bookmarks.create({parentId,title,url})`；
   - 成功后：`recentFolders`（去重前置，≤8）+ `folderUsageCounts[folderId]++` + 撤销记录入栈 + `storage.session.lastSave`；状态条显示「Saved in <path>」；默认关闭弹窗。
6. **Undo**（Ctrl/Cmd+Z 或 Undo 按钮）：对栈顶执行逆操作（`create`→`remove`、`rename`→`update(prevTitle)`、`move`→`move(prevParentId)`、`move_rename`→两步、`delete`→`create` 复原）；无记录时用 `storage.session.lastSave`（≤10 分钟）尝试一次；状态条「Undone」。
7. **标题标签**：标题末尾的 ` #tag` 用 `parseTitleTags`/`composeTitle` 往返（与 QBF 同存储形态，见 Phase 3 §2.3）。
8. **URL 保存（URL-as-Tab）**：按钮打开 URL 输入框；粘贴/输入 URL（`normalizeUrl` 补 `https://`）；标题通过 background `fetchPageTitle`（流式/超时）获得；保存走同一套 save 逻辑（字段 `url` 用输入 URL）。Esc 退出该模式。
9. **剪贴板**：`paste` 事件读文本；若为整条 URL 且不在字段内，可直接进入 URL 模式（可选）。

### S2 主窗口（`window.html` / `window.js`，单实例 `type:"popup"`）

1. 打开：`toggle-qbf` 命令 / 工具栏右键菜单；无窗口则 `windows.create({type:"popup", url:"window.html", width/height 记忆于 storage.local.qbfWindowBounds})`，已有则聚焦/最小化到后（简化：聚焦/关闭二态）。
2. **模式条**：Save / Find / Tabs / History（数字键 1–4；Ctrl/Cmd+Z Undo；Esc 返回/关闭）。
3. **Save 模式**：标题输入 + 标签 chips + 文件夹搜索 + 路径条 + 树/列表（树用 `getChildren` 懒加载，或从内存索引渲染缩进列表）；Save/Remove 按钮；保存逻辑同 S1；保存后窗口保持打开。
4. **Find 模式**：
   - 输入触发搜索（防抖 100ms）；**默认用 `bookmarks.search(query)`**，同时把查询词与**完整路径**（`getTree` 构建的 `id→path` 映射）做轻量过滤/打分，补齐原生不支持的路径匹配；
   - 字段前缀可选（简化为：普通查询）；
   - 范围：All / Bookmarks / Folders（按钮或菜单）；排序：Relevance / Name / Date；
   - 结果行：标题 + 路径（或域名）；动作：Enter 打开（`tabs.create`）、Remove（`bookmarks.remove` + Undo）、Rename（`bookmarks.update` + Undo）、双击打开；
   - 结果上限 200。
5. **Tabs 模式**：`tabs.query({})`（排除本窗口）；按窗口分组（"Window 1/2..."）；过滤（标题/URL）；Enter/双击 → `windows.update(wid,{focused:true})` + `tabs.update(id,{active:true})`；Close 按钮 → `tabs.remove(id)`；已书签标记（URL 集合来自 `getTree`）；
6. **History 模式**：
   - `history.search({text:"", startTime: now-range, maxResults:2000})` + `sessions.getRecentlyClosed({maxResults:25})`；
   - Range：1 / 7 / 30 天；Scope：Visited / Closed / Both；按天分组（Today / Yesterday / YYYY-MM-DD）；Enter 打开 URL。
7. **Undo**：同一套 `UndoStack`；`#undoBtn` 可见性由栈长度或 lastSave 决定；失败提示「Couldn't undo.」。
8. **设置（最小集）**：`storage.local.qbfWindowBounds`、`recentFolders`、`folderUsageCounts`、`homeFolder`（可选）；无 UI 设置页（延后）。

### S3/S4 详情

- **路径匹配**：任何节点/文件夹都可由 `getTree()` 构造 `pathParts`（含自身标题）与 `path`（` > ` 连接）。文件夹搜索对 `title` 与 `path` 归一后匹配。
- **归一**：`normalize("NFD").replace(/\p{Diacritic}/gu,"")` + 小写；`fallback` 先检查（参考 `search-shared.js:8-22` 行为）。
- **频次加权**：`frecency = 1 + Math.log2(count + 1) * 0.3`（与 Phase 3 §5.2 一致）。
- **推荐规则**（新实现、简单可解释，非 QBF 原算法）：
  1. 当前 URL 已有书签 → 其 `parentId`；
  2. 否则取 `recentFolders` 中按 `folderUsageCounts` 加权最高的现存文件夹；
  3. 否则 `homeFolder`；
  4. 否则 `null`。

## 3. API 复用清单

| 功能 | 使用的 Firefox API | 备注（Phase 2/4 证据） |
|---|---|---|
| 读书签树/子树/子节点 | `bookmarks.getTree` / `getSubTree` / `getChildren` / `get` | 全部 ≥45；`search` 返回节点**无 `children`**（E1 实测） |
| 搜索书签 | `bookmarks.search`（native）+ `getTree` 路径映射 | 原生：query=词 AND 子串(title/url)/大小写不敏感/CJK 子串已验证；`{url}` 精确、`{title}` 精确大小写敏感；不匹配祖先路径（E1）；10k 下 `Bulk` 全命中 p50≈162ms（E2）→ 路径补全用内存映射，不建持久索引 |
| 创建/改名/移动/删除 | `bookmarks.create` / `update` / `move` / `remove` / `removeTree` | 全部足够 |
| 变化监听 | `bookmarks.onCreated/onChanged/onMoved/onRemoved` | 支持；`onChildrenReordered`/`onImportBegan`/`onImportEnded` Firefox **不支持**（BCD false；Phase 2 §1.1）→ 变更用 500ms 防抖 + 重建索引 |
| 当前标签/标签列表/窗口 | `tabs.query/get/update/create/remove`、`windows.get/getCurrent/getAll/create/update/remove` | 足够 |
| 历史 | `history.search({text,startTime,maxResults})` | ≥49；`maxResults:2000`（QBF 同） |
| 最近关闭 | `sessions.getRecentlyClosed({maxResults:25})`、`sessions.restore` | 25 是 Firefox 上限（QBF 注释/源码） |
| 右键菜单 | `menus.create/onClicked`（contexts `action` 或 `browser_action`） | ≥55 |
| 快捷键 | `commands.getAll/update/onChanged`、`_execute_action` | `_execute_action` MV3 Firefox；`update` ≥60 |
| 存储 | `storage.local`、`storage.session`（≥115）、`storage.onChanged` | session 用于 lastSave/草稿 |
| 标题抓取 | `fetch(url)` + host permission `*://*/*` | 只取 `<title>`/`og:title`，8s 超时 |
| 页面文本（延后） | `scripting.executeScript`（MV3，102+）或 `tabs.executeScript`（MV2） | QBF 用 `tabs.executeScript`；本次延后 |
| 图标状态（可选） | `action.setTitle` / `setBadgeText` | 暂不做 canvas 绘制 |

## 4. 数据模型

### 4.1 `storage.local`（仅扩展自有数据）

| 键 | 类型 | 说明 |
|---|---|---|
| `recentFolders` | `[{id, path}]` ≤8 | 最近保存到的文件夹（去重前置） |
| `folderUsageCounts` | `{[folderId]: number}` | 保存计数（供频次加权/推荐） |
| `qbfWindowBounds` | `{width,height,left,top}` | 主窗口位置尺寸（可选） |
| `homeFolder` | `{id,path}` 或 null | 默认文件夹（可选） |
| `lastFilter` / `popupState` | 对象 | 主窗口上次状态（可选，简化为不存） |

**不存**：书签/文件夹副本、书签标题标签（在标题内 `#tag`）、历史。

### 4.2 `storage.session`

| 键 | 值 | 生命周期 |
|---|---|---|
| `lastSave` | `{bookmarkId, kind, parentId?, prevTitle?, prevParentId?, time}` | 10 分钟 TTL（`Date.now()-time <= 600000`）；浏览器重启清空 |

### 4.3 Undo 动作记录（内存，每窗口/每弹窗）

`{kind:"create", bookmarkId, parentId}` / `{kind:"rename", bookmarkId, prevTitle}` / `{kind:"move", bookmarkId, prevParentId, prevTitle?}` / `{kind:"move_rename", ...}` / `{kind:"delete", parentId, index, title, url}` / `{kind:"delete_batch", shots:[...]}`

## 5. UI 结构

### 5.1 共享

- 无框架，原生 DOM；`qbf.css` 少量变量（`--bg/--fg/--accent/--muted`），`prefers-color-scheme` 适配浅/深。
- 列表键盘模型：↑↓ 移动选中，Enter 激活，Esc 返回/关闭，`/` 或 Ctrl+F 聚焦搜索。
- 状态条一条文字 + 可选 Undo/Remove/Save 按钮。

### 5.2 Quick Save（`quicksave.html`）

```
[Title input ..................] [URL 按钮]
[Folder search ................]
[Path bar (可选) ..............]
[列表：最近 (最近/推荐) | 搜索/全部文件夹]
[状态条: 文本 | Undo | Remove | Save]
```

### 5.3 主窗口（`window.html`）

```
[Back] [模式: Save|Find|Tabs|History] [设置(占位)]
[slot1: 标题+tags (Save) | 搜索框 (Find/Tabs/History)]
[slot2: 文件夹搜索或路径条 (Save) | 范围/排序按钮 (Find/History)]
[列表区: 树/搜索结果/标签页/历史]
[状态条: 文本 | Undo | Remove | Save]
```

## 6. 依赖清单

- **运行时**：零第三方依赖（只用 WebExtension API + 标准 DOM）。
- **开发/测试**：Deno 2（本机已装）用于纯逻辑单元测试；不放运行时依赖。
- 每个「不引入」的决定：原生 `bookmarks.search` 满足基础搜索（Phase 4 E1/E2 实测），路径匹配用 `getTree` 内存映射即可，无需 FlexSearch/MiniSearch；无向量搜索。

## 7. 测试计划

### 7.1 单元测试（Deno，纯逻辑模块）

1. `paths`：`flattenTree` 路径拼接、根文件夹处理、缺失标题、深层嵌套。
2. `search`（folder）：精确/前缀/词首/包含/仅路径 五级排序；大小写/变音符归一；AND 分词；空查询；频次加权不跨级。
3. `search`（bookmarks）：范围过滤；排序 name/date/relevance；路径命中；URL 命中；空结果；上限。
4. `save`：`decideSave` 五种情形（create/noop/rename/move/move_rename）；`applySave` 调用的 api 序列。
5. `undo`：create→remove、rename→update、move→move 回、move_rename 两步、delete→create 复原；栈上限 20；`lastSave` TTL（10 分钟）边界。
6. `util`：`#tag` 解析/拼接往返；`normalizeUrl`（去空格、补 https、拒绝非法）；`frecencyBoost`；`dayLabel`/按天分组。

### 7.2 集成（手工/BiDi 验收清单）

1. 加载扩展（Firefox 142+，`webExtension.install` 临时装或 profile 装）。
2. Quick Save：打开 → 预填标题 → 搜文件夹 → Enter 保存 → 书签出现在正确文件夹（`bookmarks.search` 验证）；重复 URL → 移动而非复制；Undo → 复原。
3. 主窗口四模式各一次：Save 保存；Find 搜索/打开/删除/重命名；Tabs 切换/关闭；History 显示与打开。
4. 错误路径：无文件夹选定点 Save → 提示；保存失败（无效 URL）→ 提示。
5. 重启浏览器：撤销记录清空；设置/最近文件夹保留。

### 7.3 验收基线（来自 Phase 4 实测）

- 原生 `bookmarks.search` 语义：`query` 词级 AND/子串/不区分大小写/CJK 子串正常；`{url}` 精确；`{title}` 精确且**区分大小写**；结果**无 `children`**；路径不参与。
- 性能：10,000 书签 `Bulk`（全命中）p50≈162ms、p95≈213ms；`getTree()` ≈232ms；小结果查询 <10ms。→ 搜索输入防抖 + 结果上限 200 + 路径映射按需缓存即可。

## 8. 分批实施计划

| Diff | 目标 | 文件范围 | 测试 |
|---|---|---|---|
| **D1** | 骨架 + core 模块（paths/search/save/undo/util/store）+ background（动作/命令/消息/标题抓取/窗口管理）+ **Quick Save** UI | `reimpl/manifest.json`、`reimpl/src/core/*`、`reimpl/src/background.js`、`reimpl/quicksave.html`、`reimpl/src/quicksave.js`、`reimpl/src/qbf.css`、`reimpl/tests/core_test.js` | Deno 单测全绿；`manifest` 结构校验 |
| **D2** | 主窗口：**Save + Find** 模式 + 共享 Undo + 标题标签 | `reimpl/window.html`、`reimpl/src/window.js`、必要时 `src/core/*` 补充、tests | Deno 单测；新增 Find 搜索测试 |
| **D3** | 主窗口：**Tabs + History** 模式 | `reimpl/src/window.js`、新增 `src/core/history.js`（按天分组/范围）、tests | Deno 单测 |
| **D4（可选）** | URL-as-Tab 打磨、设置最小集（window bounds）、可访问性/样式 | 相应文件 | 视时间 |

每个 diff：单独 commit + push（`env -u GITHUB_TOKEN git push`），完成即停等下一次指令（按用户「自动继续、有问题才停」口径连续推进）。

---

*Phase 5 结束。*

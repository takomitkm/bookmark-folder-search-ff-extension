# QBF（Quick Bookmark Filer）逆向分析与重实现：Firefox 原生能力优先版

> 本文是项目任务书（2026-12-29 定稿，来自用户当次指令原文）。执行纪律见 §11。

## 0. 核心目标

目标是分析 Firefox 扩展 QBF（Quick Bookmark Filer），为其功能建立独立、可维护的重实现规格。

参考：

- AMO：https://addons.mozilla.org/en-US/firefox/addon/qbf/
- 版本历史：https://addons.mozilla.org/en-US/firefox/addon/qbf/versions/

本任务的最高原则：

**Firefox 已经提供的能力，不要重新实现；Firefox 没有提供的产品逻辑，才需要逆向。**

不追求复刻 QBF 内部代码、算法、数据结构或架构。只还原有实际价值的用户可见功能和 Firefox 原生能力无法覆盖的行为。

之前的逆向结论、技术选型和任务计划全部需要重新核验。不能把以前的假设当作事实。

---

# 1. 首先建立 Firefox WebExtensions 能力清单

先阅读 Mozilla 官方 API 文档，不要先分析 QBF 的算法。

官方 API 总览：

https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API

至少调查以下 API：

### 1.1 书签系统

https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/bookmarks

这是本项目最重要的原生能力。

必须调查：

- `bookmarks.create`
- `bookmarks.get`
- `bookmarks.getChildren`
- `bookmarks.getRecent`
- `bookmarks.getSubTree`
- `bookmarks.getTree`
- `bookmarks.move`
- `bookmarks.remove`
- `bookmarks.removeTree`
- `bookmarks.search`
- `bookmarks.update`

事件：

- `onCreated`
- `onChanged`
- `onMoved`
- `onRemoved`
- `onChildrenReordered`
- `onImportBegan`
- `onImportEnded`

这些 API 已经覆盖书签和文件夹的基本 CRUD、查询、树结构读取、移动、删除及变化监听。

因此，以下工作默认不需要逆向或自行实现：

- 书签创建。
- 书签保存。
- 书签标题和 URL 修改。
- 文件夹创建。
- 文件夹重命名。
- 文件夹移动。
- 书签移动。
- 书签删除。
- 空文件夹删除。
- 文件夹递归删除。
- 读取书签树。
- 读取文件夹子节点。
- 查询最近添加的书签。
- 监听外部书签变化。
- 书签导入事件处理的基础机制。

这些行为直接使用 Firefox API。

只有当 QBF 对这些原生操作增加了额外的用户可见语义时，才研究那部分额外逻辑。

特别注意：

`bookmarks.create({ parentId, title, url })` 可以直接在指定文件夹创建书签。

不需要自己实现书签存储、数据库、文件夹树持久化或书签同步。

**不要将书签 CRUD 包装成一个复杂的自建 Bookmark Engine。**

### 1.2 当前标签页和窗口

官方文档：

- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/windows

调查：

- `tabs.query`
- `tabs.get`
- `tabs.update`
- `tabs.create`
- `tabs.remove`
- `tabs.onActivated`
- `tabs.onUpdated`
- `tabs.onRemoved`
- `tabs.sendMessage`
- `windows.get`
- `windows.getCurrent`
- `windows.getAll`
- `windows.onFocusChanged`

默认复用：

- 获取当前活动标签页。
- 获取页面标题和 URL。
- 监听标签页切换。
- 监听页面导航和 URL 变化。
- 获取当前窗口。
- 创建、关闭和更新标签页。
- 获取窗口列表。

不要重新实现标签页管理系统。

注意权限差异：读取 `Tab.url`、`Tab.title` 等字段可能需要 `tabs` 权限或匹配的 host permission。必须根据目标 Firefox 版本核验实际权限需求。

### 1.3 历史记录和最近关闭

官方文档：

- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/history
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/sessions

默认复用：

- 历史记录查询。
- 历史记录搜索。
- 最近关闭标签页。
- 最近关闭窗口。
- 恢复关闭的标签页。
- 恢复关闭的窗口。
- 获取恢复会话的基础信息。

不要自行维护浏览历史数据库，也不要自行实现浏览器的会话恢复机制。

如果 QBF 提供额外的历史展示、过滤、收藏或排序行为，只逆向这些 UI 和业务规则。

### 1.4 浏览器 UI 集成

调查：

- `action`
- `browserAction`
- `pageAction`
- `sidebarAction`
- `menus`
- `commands`
- `omnibox`
- `notifications`

官方文档：

- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/action
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/browserAction
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/sidebarAction
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/menus
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/commands
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/omnibox

默认复用：

- 工具栏按钮。
- Popup 入口。
- 地址栏按钮（如果产品需要）。
- 扩展侧边栏。
- 浏览器上下文菜单。
- 快捷键注册。
- 地址栏关键词和建议。
- 系统通知。

不要重新实现浏览器入口、快捷键注册和上下文菜单系统。

但是，QBF 自己的 Popup、Sidebar、Options、Full UI 的布局、交互、状态和业务流程仍然需要分析。

特别区分：

- Firefox 原生 UI。
- 扩展自己提供的 UI。
- Firefox 提供的 API。
- QBF 自己的业务逻辑。

不要把这四种东西混为一谈。

### 1.5 页面内容和脚本注入

官方文档：

- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts

调查：

- `scripting.executeScript`
- `scripting.insertCSS`
- `scripting.registerContentScripts`
- `tabs.sendMessage`
- `runtime.sendMessage`
- `runtime.onMessage`

默认复用浏览器的脚本注入、内容脚本和消息通信能力。

如果 QBF 需要获取页面正文、选中文本、标题或其他 DOM 信息，调查它是否真正需要 content script，而不是默认给所有页面注入脚本。

权限应遵循最小化原则。

### 1.6 存储、权限与运行时

官方文档：

- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/permissions
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/runtime
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/alarms

默认复用：

- `storage.local`
- `storage.sync`（如果确有同步需求且适用）
- `storage.onChanged`
- `permissions.contains`
- `permissions.request`
- `permissions.onAdded`
- `permissions.onRemoved`
- `runtime.onMessage`
- `runtime.sendMessage`
- `runtime.getURL`
- `runtime.getPlatformInfo`
- `alarms`

不要自行实现通用消息传递机制、权限管理系统、定时器服务或配置存储系统。

但是，QBF 自己的数据 schema、迁移规则、配置含义和消息协议仍然需要分析。

### 1.7 其他可用原生 API

按 QBF 实际功能调查以下 API，不要无差别全部引入：

| API | 已有能力 | 处理原则 |
|---|---|---|
| `topSites` | 常访问网站 | 不自行建立常访问网站统计 |
| `search` | 获取搜索引擎并执行搜索 | 不自行实现浏览器搜索引擎管理 |
| `publicSuffix` | 公共后缀识别 | 不自行维护 PSL |
| `i18n` | 扩展国际化 | 不自行实现语言环境读取 |
| `theme` | 浏览器主题信息 | 不自行实现浏览器主题检测 |
| `contextualIdentities` | Firefox Containers | 只有产品涉及容器时才调查 |
| `tabGroups` | 标签页分组 | 只有产品涉及标签分组时才调查 |
| `webNavigation` | 导航生命周期事件 | 不自行重建导航事件系统 |
| `find` | 页面文字查找 | 不自行实现浏览器页面查找 |
| `downloads` | 下载管理 | 只有产品涉及下载时才调查 |
| `notifications` | 系统通知 | 不自行实现系统通知 |
| `idle` | 用户空闲状态 | 只有功能确实需要时才调查 |
| `management` | 扩展管理信息 | 只有功能确实需要时才调查 |
| `browserSettings` | 浏览器设置 | 不要无必要修改用户浏览器设置 |

完整 API 清单以 Mozilla 官方目录为准。不要把不相关 API 强行塞入项目。

---

# 2. 重要边界：Firefox 原生书签 UI 与书签 API

必须明确区分两件事。

## 2.1 直接调用 Firefox 书签系统

例如：

`browser.bookmarks.create({ parentId, title, url })`

这是扩展通过官方 API 创建书签的方式。

如果需求只是把当前页面保存到某个文件夹，这个 API 就完成了真正的保存操作。

当前页面的标题和 URL 可以通过 `tabs.query()` 获取。

## 2.2 调用 Firefox 自带的“添加书签”弹窗

不要假定 WebExtensions 提供了一个可以直接打开 Firefox 原生添加书签弹窗的公开 API。

必须确认：

- 是否有公开 API。
- 是否仅能通过浏览器自身快捷键或用户界面打开。
- 是否存在非公开内部接口。
- 非公开内部接口是否不稳定。

禁止依赖 Firefox 内部未公开接口来打开原生弹窗。

如果 QBF 有自己的文件夹选择界面，可以保留这部分 UI，因为它可能提供了比 Firefox 默认界面更适合快速归档的交互。

但保存操作仍然调用 `bookmarks.create()`。

**不要逆向保存操作本身，只研究保存前后的 QBF 独有交互。**

---

# 3. QBF 逆向范围重新划分

只分析真正需要分析的内容。

## 3.1 必须研究：QBF 自己的 UI 和交互

- Popup 的布局。
- Sidebar 的布局。
- Full UI 的布局。
- 搜索框的交互。
- 文件夹选择器。
- 键盘导航。
- 快捷操作。
- 最近使用文件夹的展示。
- 推荐文件夹的展示。
- 配置页面。
- 主题和外观。
- 交互反馈。
- 用户设置。

这些不是 Firefox 的通用书签 API 能替代的产品体验。

## 3.2 必须研究：QBF 独有搜索行为

不需要逆向通用全文检索算法。

只研究：

- 搜索入口。
- 输入和触发时机。
- 搜索结果展示。
- 结果分类。
- 搜索范围。
- 文件夹路径是否参与匹配。
- 搜索结果排序规则。
- 是否存在搜索历史。
- 键盘操作。
- 搜索与文件夹选择的联动。

搜索实现必须按以下顺序决策：

1. `bookmarks.search()`。
2. 必要时 `bookmarks.getTree()` / `getSubTree()` 补充路径信息。
3. 必要时对返回结果做轻量过滤或排序。
4. 只有证明原生搜索无法满足核心需求时，才评估独立索引。

不要预先指定 FlexSearch 或 MiniSearch。

不要做向量搜索、Embedding、HNSW 或语义模型。

## 3.3 必须研究：文件夹推荐的产品行为

不要求还原 QBF 内部推荐算法。

只研究：

- 推荐何时出现。
- 推荐展示几个结果。
- 推荐是否依赖当前页面。
- 是否使用页面标题、URL、域名。
- 是否读取页面正文。
- 是否使用用户历史保存位置。
- 是否保存用户的选择反馈。
- 用户修改目标文件夹后是否影响未来推荐。
- 是否能关闭推荐。
- 推荐数据存在哪里。
- 是否存在隐私和权限要求。

不要重建通用机器学习系统。

如果重实现需要推荐功能，采用简单、可解释的规则即可。

推荐逻辑属于新实现设计，不能伪称为 QBF 原始算法。

## 3.4 必须研究：Undo / Redo

Firefox Bookmarks API 提供创建、修改、移动、删除，但不能因此假设它提供了 QBF 所需的完整业务 Undo/Redo。

研究：

- 哪些用户操作可以撤销。
- 连续撤销行为。
- 是否跨重启持久化。
- 是否跨窗口共享。
- 删除和移动如何恢复。
- 原父文件夹已不存在怎么办。
- 操作部分失败怎么办。
- 外部书签变化如何影响撤销记录。
- 是否支持 Redo。
- Undo 记录的生命周期。

如果 QBF 没有提供 Undo/Redo，不要擅自添加复杂实现。

如果需要实现，使用简单的操作记录和补偿操作，不要引入通用事务框架。

## 3.5 必须研究：QBF 自有数据

只逆向 Firefox API 无法提供的数据：

- 最近使用文件夹记录。
- 用户固定文件夹。
- 推荐学习记录。
- 用户设置。
- 搜索历史（如果有）。
- 自定义排序。
- 自定义标签（如果有）。
- Undo/Redo 日志（如果有）。
- 缓存。
- schema 版本。
- 数据迁移。
- 导入导出（如果有）。

不要把 Firefox 已经存储的书签和文件夹再完整复制一遍。

---

# 4. 明确从逆向范围中删除的任务

除非静态分析发现 QBF 有明显的非标准实现，否则以下任务全部不再作为独立逆向项目：

- 自行实现书签 CRUD。
- 自行实现文件夹 CRUD。
- 自行实现书签树。
- 自行实现书签持久化。
- 自行实现浏览器历史数据库。
- 自行实现最近关闭标签页。
- 自行实现标签页管理。
- 自行实现快捷键系统。
- 自行实现上下文菜单系统。
- 自行实现扩展权限管理。
- 自行实现浏览器通知。
- 自行实现浏览器地址栏入口。
- 自行实现浏览器导航监听。
- 自行实现浏览器搜索引擎管理。
- 自行维护 Public Suffix List。
- 自行实现通用 URL 解析。
- 自行实现通用全文搜索引擎。
- 自行实现向量数据库。
- 自行实现通用树结构框架。
- 自行实现通用定时器服务。
- 自行实现通用消息通信框架。

这不代表不测试它们，而是代表不逆向 Firefox 已经实现的底层机制。

---

# 5. 搜索专项决策

先验证 Firefox 原生搜索能力：

`browser.bookmarks.search()`

测试：

- 书签标题。
- URL。
- 文件夹名称。
- 中文。
- 日文。
- 英文。
- 大小写。
- 特殊字符。
- 空结果。
- 同名文件夹。
- 大量书签。
- 大量文件夹。
- 文件夹路径搜索。

注意：

- 文件夹名称搜索不等于完整路径搜索。
- 搜索结果不等于文件夹范围过滤。
- 原生 API 不提供自定义字段权重。
- 不要未经测试声称支持模糊匹配或中文分词。

如果要补充完整路径搜索，优先使用 Firefox 书签树结果构造临时或轻量的 `id → path` 映射。

只有必要时才考虑第三方搜索库。

候选库：

- https://github.com/nextapps-de/flexsearch
- https://github.com/lucaong/minisearch

只有在原生 API 无法满足已证实的需求时才进行 benchmark。

基准数据：

- 1,000。
- 10,000。
- 50,000。
- 91,000。
- 100,000 条书签。

测量 p50、p95、内存和相关性。

不要仅凭宣传性能数据引入依赖。

---

# 6. 原生 API 覆盖矩阵

必须输出一张覆盖矩阵：

| 功能 | Firefox 原生 API | 原生是否足够 | QBF 是否有额外逻辑 | 需要逆向什么 |
|---|---|---|---|---|
| 保存当前页面 | bookmarks.create + tabs.query | 基础保存足够 | 待确认 | 仅独有交互 |
| 搜索书签 | bookmarks.search | 待实验 | 待确认 | 结果处理 |
| 搜索文件夹 | bookmarks.search | 待实验 | 待确认 | 路径和展示 |
| 文件夹树 | bookmarks.getTree | 基础能力足够 | 待确认 | UI |
| 创建文件夹 | bookmarks.create | 足够 | 待确认 | UI |
| 移动书签 | bookmarks.move | 足够 | 待确认 | 是否有额外规则 |
| 修改书签 | bookmarks.update | 足够 | 待确认 | 是否有额外规则 |
| 删除书签 | bookmarks.remove | 足够 | 待确认 | 是否有 Undo |
| 删除文件夹树 | bookmarks.removeTree | 足够 | 待确认 | 是否有 Undo |
| 获取当前标签页 | tabs.query | 足够 | 待确认 | 通常无需逆向 |
| 历史记录 | history | 足够提供基础数据 | 待确认 | 过滤和展示 |
| 最近关闭 | sessions | 足够提供基础数据 | 待确认 | 展示行为 |
| 快捷键 | commands | 足够注册 | 待确认 | 键位和动作 |
| 上下文菜单 | menus | 足够注册 | 待确认 | 菜单内容 |
| Popup | action/browserAction | 提供入口 | 不负责 UI 内容 | QBF UI |
| Sidebar | sidebarAction | 提供入口 | 不负责 UI 内容 | QBF UI |
| 持久化设置 | storage | 基础能力足够 | 有自有 schema | 数据结构 |

每一行必须附官方文档和 QBF 样本证据。

如果某个功能不在 QBF 中，不需要为了填满表格而研究它。

---

# 7. 样本分析要求

获取真实 XPI，核验：

- 版本。
- SHA-256。
- Manifest。
- 权限。
- 入口。
- JS 模块。
- HTML/CSS。
- 第三方依赖。
- 存储。
- 消息通信。
- API 调用。

重点从 manifest 的权限和入口反推实际功能。

对每项功能：

1. 找到对应入口。
2. 找到事件监听器。
3. 找到调用的 Firefox API。
4. 找到 QBF 自己的处理代码。
5. 找到状态和持久化位置。
6. 验证实际运行行为。

不要把调用 Firefox API 的包装函数误判为 QBF 自己实现了底层功能。

例如，封装 `bookmarks.create()` 的函数不等于 QBF 实现了一套书签存储系统。

---

# 8. 动态验证

在真实 Firefox 中安装原始 XPI。

验证：

- 工具栏按钮。
- Popup。
- Sidebar。
- 文件夹选择器。
- 搜索。
- 快速保存。
- 推荐。
- Undo/Redo（如果有）。
- 快捷键。
- 多窗口。
- 浏览器重启。
- 外部书签变化。

记录：

- 实际 API 调用。
- 调用参数。
- 返回值。
- 触发时机。
- 权限要求。
- UI 状态变化。
- 错误处理。

重点验证原生 API 是否足以满足需求，而不是测量自己重新实现的算法。

---

# 9. 最终报告

最终报告必须包含：

## A. Firefox API 覆盖审计

逐项列出原生 API 已经提供的能力。

## B. QBF 实际功能清单

只列出真实样本中存在的功能。

## C. 无需逆向的功能

明确列出哪些功能可以直接调用 Firefox API，不需要再投入算法逆向。

## D. 必须逆向的 QBF 独有逻辑

重点包括：

- UI。
- 文件夹选择交互。
- 搜索结果处理。
- 推荐触发和学习数据。
- Undo/Redo 业务语义。
- 用户设置。
- 数据迁移。
- QBF 特有的状态和行为。

## E. 新实现架构

要求尽可能简单：

- Firefox Bookmarks API 作为书签事实来源。
- Firefox Tabs API 获取当前页面。
- Firefox 原生搜索优先。
- Firefox Storage 保存扩展自己的设置。
- 必要时 IndexedDB 保存较大的扩展专属数据。
- UI 只实现 QBF 独有的体验。
- 不复制浏览器已经保存的书签数据。

## F. 依赖清单

每个第三方依赖必须解释：

- Firefox 原生 API 为什么不够。
- 使用它解决什么问题。
- 体积和维护成本。
- 是否可以不引入。

---

# 10. 执行阶段与停止条件

## Phase 1：样本与 Manifest 审计

交付：

- XPI 信息。
- 文件树。
- Manifest 权限。
- 入口和模块关系。
- 实际功能初步清单。

完成后停止，等待审查。

## Phase 2：Firefox 原生 API 覆盖审计

交付：

- 官方 API 能力表。
- QBF 功能与 API 对应关系。
- 原生 API 已经完全覆盖的功能清单。
- 原生 API 不足的功能清单。
- 需要实验验证的功能清单。

完成后停止，等待审查。

## Phase 3：QBF 独有行为逆向

只研究 Phase 2 认定需要逆向的内容。

重点：

- UI。
- 文件夹选择器。
- 搜索交互。
- 推荐。
- Undo/Redo。
- 自有数据。
- 消息协议。
- 状态管理。

完成后停止，等待审查。

## Phase 4：动态验证

验证前面得到的结论。

重点：

- Firefox API 实际行为。
- QBF 是否存在额外逻辑。
- 异常和边界条件。
- 多窗口。
- 重启。
- 数据迁移。

完成后停止，等待审查。

## Phase 5：最终实现规格

交付：

- 功能规格。
- API 复用清单。
- 数据模型。
- UI 结构。
- 依赖清单。
- 测试计划。
- 分批实施计划。

完成后停止，等待审查。

## Phase 6：分批实现

每次只提交一个经过定义的 diff：

- 明确修改目标。
- 明确文件范围。
- 提供测试。
- 提供测试结果。
- 不自动进入下一个 diff。
- 等待审查后再继续。

---

# 11. 最重要的执行纪律

1. 不要为了逆向而逆向。
2. 不要为了重实现而重实现。
3. 不要重新实现 Firefox 已经提供的书签系统。
4. 不要重新实现 Firefox 已经提供的标签页和窗口管理。
5. 不要重新实现 Firefox 已经提供的历史记录和会话恢复。
6. 不要重新实现 Firefox 已经提供的快捷键、菜单、通知和扩展入口。
7. 不要预设搜索引擎依赖。
8. 不要预设向量搜索。
9. 不要把 Firefox API 包装代码误认为 QBF 独有实现。
10. 不要把 QBF 的 UI 交互误认为 Firefox 原生功能。
11. 不要将未经验证的推断写成事实。
12. 不要在调查阶段开始大规模实现。
13. 不要未经审查自动进入下一阶段。

**最终原则：Firefox 提供基础设施，QBF 提供产品体验。逆向的重点是后者，而不是重新实现前者。**

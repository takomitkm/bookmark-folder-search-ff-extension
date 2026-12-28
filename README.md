# QBF: Quick Bookmark Filer — 逆向分析与重实现（Firefox 原生能力优先版）

目标：分析 Firefox 扩展 [QBF (Quick Bookmark Filer)](https://addons.mozilla.org/en-US/firefox/addon/qbf/)，
为其功能建立独立、可维护的重实现规格。

**最高原则**：Firefox 已经提供的能力不重新实现；Firefox 没有提供的产品逻辑才需要逆向。

- 书签 CRUD / 树 / 监听 → `browser.bookmarks.*`
- 标签页 / 窗口 → `browser.tabs.*` / `browser.windows.*`
- 历史 / 最近关闭 → `browser.history.*` / `browser.sessions.*`
- 入口 / 快捷键 / 菜单 → `browser.action` / `browser.commands` / `browser.menus`
- 扩展自身设置 → `browser.storage.local`

只逆向 QBF 独有的产品体验：UI 布局与交互、文件夹选择器、搜索行为、推荐逻辑、Undo/Redo 业务语义、自有数据 schema。

## 任务书与阶段

- 任务书全文：[docs/TASK.md](docs/TASK.md)
- 执行阶段与停止条件见任务书 §10：每阶段完成 → 推送 → 等待审查，不自动进入下一阶段。

| Phase | 内容 | 状态 |
|---|---|---|
| 1 | 样本与 Manifest 审计 | ✅ 完成 → [docs/phase1-sample-manifest-audit.md](docs/phase1-sample-manifest-audit.md) |
| 2 | Firefox 原生 API 覆盖审计 | ✅ 完成 → [docs/phase2-firefox-api-coverage.md](docs/phase2-firefox-api-coverage.md) |
| 3 | QBF 独有行为逆向 | ✅ 完成 → [docs/phase3-qbf-unique-behavior.md](docs/phase3-qbf-unique-behavior.md) |
| 4 | 动态验证 | ✅ 完成 → [docs/phase4-dynamic-verification.md](docs/phase4-dynamic-verification.md) |
| 5 | 最终实现规格 | ✅ 完成 → [docs/phase5-implementation-spec.md](docs/phase5-implementation-spec.md) |
| 6 | 分批实现 | ✅ D1–D3 已实现 → [reimpl/](reimpl/README.md) / [docs/phase6-implementation-notes.md](docs/phase6-implementation-notes.md) |

## 仓库结构

```
docs/       阶段报告与任务书
samples/    样本核验台账（不存放原扩展二进制与源码）
```

## 样本

被分析样本：QBF v11.8.1（AMO file 5465498，SHA-256 `d7aaedfd…0cd50ed`）。
核验信息与下载方式见 [samples/README.md](samples/README.md)。

## 版权

- 本仓库（分析文档、规格、后续重实现）以 **Apache-2.0** 发布，见 [LICENSE](LICENSE)。
- 被分析对象 QBF 版权归原作者 Philip，以 **MIT** 许可发布。本仓库只做分析引用，不复刻其源码。

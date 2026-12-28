# 样本核验台账（Samples）

本目录只保存**核验信息**，不保存原始 XPI 及其解压内容（避免把 MIT 许可的原扩展源码整份带入 Apache-2.0 仓库）。

## 被分析对象

- 名称：**QBF: Quick Bookmark Filer**
- 作者：Philip（AMO 用户 `anonymous-5aa5c17a9cbac0c7d14937c62aa79bbd`）
- GUID：`quick-bookmark-filer@philip.com`
- AMO 页面：<https://addons.mozilla.org/en-US/firefox/addon/qbf/>
- 版本历史：<https://addons.mozilla.org/en-US/firefox/addon/qbf/versions/>
- 许可证：**MIT**（AMO 元数据 `current_version.license.slug = MIT`，非本仓库的 Apache-2.0）
- AMO 创建时间：2026-03-06T15:51:49Z
- 版本区间（AMO API 拉取）：最早审核 5.9.2（2026-03-25），最新 11.8.1（2026-12-24 审核通过），共 71 个 listed 版本

## 本次审计样本

| 项 | 值 |
|---|---|
| 版本 | 11.8.1 |
| AMO file id | 5465498 |
| AMO version id | 6921489 |
| 文件 | `qbf-11.8.1.xpi`（524,668 字节） |
| 下载 URL | <https://addons.mozilla.org/firefox/downloads/file/5465498/qbf-11.8.1.xpi> |
| SHA-256 | `d7aaedfd00324af60b275b6084853be1746b6156f27d8a1242756ffca0cd50ed` |
| 与 AMO 声明 | 一致（AMO file.hash 前缀 `sha256:d7aaedfd…`） |
| 签名 | 含 META-INF/cose.manifest + cose.sig + mozilla.rsa + mozilla.sf（Mozilla 签名扩展为 false 指未用 addons.mozilla.org 之外的签名，XPI 本身是官方渠道发布） |
| Firefox 兼容 | `min 142.0 / max *`（strict_min_version 142.0） |

## 重新下载

```bash
curl -sSL -o qbf-11.8.1.xpi \
  "https://addons.mozilla.org/firefox/downloads/file/5465498/qbf-11.8.1.xpi"
sha256sum qbf-11.8.1.xpi   # 必须等于上表 SHA-256
```

## 解压文件树（20 个文件，1.6 MB）

```
META-INF/cose.manifest, cose.sig, manifest.mf, mozilla.rsa, mozilla.sf
background.html / background.js      ← 后台页（入口）
index-shared.js                      ← 书签索引（后台 + 前台共用？待 Phase 3 确认）
search-shared.js                     ← 搜索共用
utils-shared.js                      ← 工具共用
theme-loader.js                      ← 主题加载
qbf-icons.js                         ← 图标
qbf.css
popup.html / popup.js                ← QBF 主窗口（browser_action 之外的独立窗口，windows.create 打开）
quicksave.html / quicksave.js        ← browser_action default_popup（Quick Save）
manifest.json
icons/icon-48.svg, icon-96.svg
```

## 版权

QBF 及其 XPI 版权归原作者 Philip，以 MIT 许可发布。本仓库（Apache-2.0）对样本只做**分析引用**（manifest 字段、调用面统计等），不复刻其源码；分析结论均为本仓库自己的成果。

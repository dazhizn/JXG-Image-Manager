# 更新日志

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)：

- **Patch**：问题修复，例如 `3.0.2 → 3.0.3`
- **Minor**：向后兼容的新功能，例如 `3.0.2 → 3.1.0`
- **Major**：重大升级或不兼容变更，例如 `3.0.2 → 4.0.0`

每次正式发布需同步更新：`manifest.json`、`package.json`、`package-lock.json`、`versions.json`、`CHANGELOG.md`，并创建与版本号一致的 Git Tag（`3.0.2`）和 GitHub Release（`V3.0.2`）。

**JXG Image Manager** · JXG Image 管理  
开发者：JxgAI · 觉醒谷创始人：大智

## [3.0.6] - 2026-12-23

侧边栏头部间距与同工作区其他插件面板对齐。

### 修复

- **顶部品牌栏间距**：将 `.jxg-image-view` 的 padding 重置规则提升为 `.workspace-leaf-content .view-content.jxg-image-view`，覆盖 Obsidian 核心 `.workspace-leaf-content .view-content` 默认的 12px 内边距；品牌图标现在与相邻插件面板同为 14px 缩进与顶部留白。
- **版本**：`manifest.json`、`package.json`、`package-lock.json`、`versions.json` 与中英文 README 统一为 `3.0.6`。

## [3.0.5] - 2026-12-23

社区目录审核修复版：清除 CSS `:has` 警告并满足英文 README 要求。

### 修复

- **CSS 兼容性**：移除 `styles.css` 中的 4 处 `:has()` 选择器（社区审核 CSS Lint 警告），改为在弹窗打开时给弹窗容器添加 `jxg-dialog` 类，并用 `.modal.jxg-dialog` 设定宽度。
- **README 英文主页**：`README.md` 改为英文主页，中文版移至 `README.zh-CN.md`，满足 Obsidian 社区目录“README 必须包含英文说明”的要求；同步更新语言导航与校验脚本。
- **版本**：`manifest.json`、`package.json`、`package-lock.json`、`versions.json` 与中英文 README 统一为 `3.0.5`。

## [3.0.4] - 2026-12-23

上架前修复与规范版：修复设置页品牌卡片样式，统一界面显示名，规范命令 ID 与许可说明。

### 修复

- **设置页品牌卡片样式**：品牌样式改为不依赖旧版 `display()` 才添加的容器类，并新增声明式品牌行的 `.setting-item` 重置规则，修复 Obsidian 1.13+ 设置页品牌卡片退化为默认设置行的问题。
- **界面显示名统一**：新增 `JXG_PLUGIN_TITLE`（`JXG Image Manager`）与 `JXG_RIBBON_TITLE`（`JXG Image 管理`），统一 Ribbon、视图页签、面板标题、设置页卡片、品牌设置项与打开命令名。
- **命令 ID 规范**：移除命令 ID 中的插件 ID 字样（`open-jxg-image-manager` → `open-image-manager`、`add-jxg-image` → `add-image-meta`、`edit-current-jxg-image` → `edit-image-meta`、`rescan-jxg-image-consistency` → `rescan-consistency`、`copy-jxg-image-text` → `copy-image-text`），符合社区插件提交要求。

### 变更

- **许可说明**：`LICENSE-THIRD-PARTY-MIT` 版权人标注为 `JxgAI`（以项目方要求为准），同步更新 `NOTICE.md` 与 `scripts/verify-dist.mjs` 校验。
- **版本**：`manifest.json`、`package.json`、`package-lock.json`、`versions.json` 与中英文 README 统一为 `3.0.4`。

## [3.0.3] - 2026-12-23

社区插件市场上架对齐整改版：对齐 Obsidian 社区审核规范与参考项目结构，功能与数据结构不变。

### 变更

- **设置页声明式定义**：`JxgImageSettingTab` 实现 `getSettingDefinitions()`（分组、搜索别名），`display()` 仅作为 Obsidian 1.7.2–1.12 的兼容回退；分类增删改后通过 `update()` / `display()` 自动重建。
- **样式去除 `!important`**：拖拽预览与来源弱化改为高优先级选择器（`body > img.jxg-image-drag-ghost`、`body img.is-jxg-drag-source`）；拖拽预览克隆节点清除原图内联样式。
- **按钮兼容**：删除类按钮改用 `mod-warning` 类，替换已弃用的 `setWarning()`。
- **文档与资产**：默认 `README.md` 为中文（语言导航 `English · 简体中文`），英文版为 `README.en.md`（语言导航 `English · Chinese (Simplified)`），移除 `README.zh-CN.md`；截图迁移为 `assets/screenshots/sidebar-manager.png`、`assets/screenshots/image-parameters.png`，图标迁移为 `assets/logo.svg`。
- **命名统一**：图片块标记统一为 `data-jxg-image-src`；界面类名、命令 ID、视图类型统一为 `jxg-image-*`；数据文件名统一为 `_images/jxg_image.json`、`_images/jxg_image_index.json`；第三方许可文件更名为 `LICENSE-THIRD-PARTY-MIT`（第三方版权与许可声明按 MIT 要求原样保留）。
- **清单与工具链**：`manifest.json` 移除非标准 `license`、`authorUrl` 字段；`package.json` 补 `author`、`private`、`typecheck`、`verify`；新增 `.gitattributes`、`scripts/verify-dist.mjs`；`.gitignore` 补测试缓存项；`obsidian` 类型定义升级至 `^1.16.0`；`.npmrc` 的 `tag-version-prefix` 置空，后续 tag 统一无 `v` 前缀。
- **版本**：`manifest.json`、`package.json`、`package-lock.json`、`versions.json` 统一为 `3.0.3`。

### 兼容性说明

- 图片块属性与数据文件路径已统一为 `jxg-image` / `jxg_image*`，旧版属性标记的图片块与旧数据文件不再自动识别。

## [V3.0.2] - 2026-12-23

独立项目整理版：以 V3.0.2 为正式版本，统一品牌、插件 ID 与界面视觉，补齐侧边栏、参数设置与设置页的交互细节。核心功能、用户配置与数据结构保持不变；插件 ID 统一为 `jxg-image-manager`。

### 新增

- **两级分类文件夹视图**：外层分类文件夹卡片（封面、名称、图片数量），点击进入分类图片列表，支持返回分类；搜索跨分类展示结果。
- **固定顶部操作栏**：品牌头部、搜索框、关键词下拉、刷新/新建分类/批量操作固定顶部；分割线长度与正文对齐。
- **笔记图片联动高亮**：点击笔记图片或光标进入图片引用时，右侧自动定位并高亮所属分类与图片卡片，带序号守卫、串行渲染与路径容错匹配。
- **图片参数设置与参数记忆**：弹窗两栏布局（参数字段 / 即时预览与 HTML 输出），底栏实时摘要、标题栏拖动、条件置灰；宽高与间距支持单位智能补全（只输入数字即可），外边距/内边距拆为「上下 / 左右」；再次点击「添加」回填最近一次完整参数并原位替换 HTML 块，参数按路径持久化并在移动/重命名时迁移。
- **拖拽移动 HTML 图片块**：拖动笔记中已渲染图片时整体移动 HTML 块，保留全部样式；支持边缘自动滚动与拖拽中滚轮滚动，不新增原始图片嵌入。
- **关键词自动多色标签**：卡片内关键词按内容稳定分配 7 色（类 HTML 语法高亮），同一卡片内自动避让已用色，深浅主题自适应。
- **设置页品牌卡片**：设置页顶部新增 48px 渐变图标、标题、副标题、版本/作者与「本地运行」标识；分组标题「元数据」参数与参考插件对齐。
- **HTML 输出着色**：参数弹窗中的 HTML 输出按编辑器源码模式着色，按词换行、左对齐。
- **文件夹删除联动分类**：左侧文件列表删除文件夹时同步移除对应分类及其子分类。
- **右上角设置入口**：侧边栏顶部齿轮按钮可直接打开本插件设置页。

### 修复

- 修复笔记图片与右侧高亮只生效一次、异步旧请求覆盖新状态的问题。
- 修复手动插入图片后需回车才渲染的问题：按独立 HTML 块插入，光标移至块下一行行首。
- 修复拖动图片时意外新增 `![[xx.png]]` 原始嵌入的问题。
- 修复无打开笔记导致「添加」按钮与参数弹窗无响应的问题（单笔记自动回退与启动上下文捕获）。
- 修复弹窗默认聚焦对齐方式下拉框、输入框 focus 3px 粗边、按钮 hover 上侧边框被裁、按钮白边及分割线不对齐等视觉问题。
- 修复已删除分类文件夹被元数据回写重新创建，以及路径编码、大小写、分类切换后搜索残留等定位失败问题。

### 变更

- 中文产品名称统一为 **觉醒谷 Image 管理助手**，英文产品名称统一为 **JXG Image Manager**，开发者为 **JxgAI**。
- 关键词筛选改为下拉选择；分类文件夹名称直接读取分类名，新建/改名实时同步。
- 卡片按钮与弹窗提交按钮文案统一为「添加」，新增模式弹窗标题为「图片参数设置」；修改模式保持「修改图片格式」/「更新」。
- 视觉样式收敛为 Obsidian 原生主题变量，跟随默认与第三方主题及深浅色自动切换。
- `manifest.json` 最低 Obsidian 版本为 `1.7.2`；插件 ID 保持不变，已有配置与数据路径兼容。
- 移除生产构建中的调试日志写入（不再创建 `drag-debug.log`）。
- 插件 ID 统一为 `jxg-image-manager`。

### 升级说明

- 从旧版升级无需迁移数据；原有分类、元数据与图片参数继续有效。
- 旧版残留的 `drag-debug.log` 可直接删除，新版本不再写入。

## [2.0.5] - 2026-12-22

首个独立发布版本，完成品牌化重构与基础功能整合。

### 新增

- 独立仓库与版本管理体系：`CHANGELOG.md`、`versions.json`、`package.json`、`manifest.json` 统一版本号。
- 自定义品牌 Ribbon 图标（单色线条遮罩，跟随 Obsidian 主题），视图标签页使用同一图标。
- 侧边栏管理视图品牌化：视图标签、视图内标题、设置页标题统一命名。
- 中英文名称体系：中文 **觉醒谷 Image 管理助手**（原名「觉醒谷图片管理助手」），英文 **JXG Image Manager**。

### 变更

- 视觉样式收敛为 Obsidian 原生主题变量，移除硬编码品牌色。
- 插件 ID 为 `jxg-image-manager`。
- 新增 `NOTICE.md` 说明许可与第三方声明。

### 保留的核心功能

- 多分类管理、独立图片文件夹与 JSON 元数据存储。
- 新图片自动捕获、分类选择、元数据编辑、自动移动。
- 侧边栏图片浏览、搜索、关键词筛选、编辑、移动、删除、批量操作。
- HTML+CSS 图片插入格式配置与已插入图片格式修改。
- 数据库索引、一致性扫描、元数据复制/导出。

### 已知限制

- 移动端未实机验证（`isDesktopOnly: false`）。
- 当前不支持破坏性图片裁剪；拖入笔记的图片按 Obsidian 默认嵌入方式渲染。
- 未提供自动化单元测试，以 `npm run build`、`npm run lint` 与 Vault 实机验证为准。

[2.0.5]: https://github.com/dazhizn/JXG-Image-Manager/releases/tag/v2.0.5
[V3.0.2]: https://github.com/dazhizn/JXG-Image-Manager/releases/tag/v3.0.2

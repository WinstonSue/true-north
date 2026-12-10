# Agent Note: 产品自有画布组件分发

Status: implemented

[English](2026-11-14-product-owned-canvas-distribution.md) | 中文

## 问题

知止在成长脑图和 Workflow 编辑中嵌入原有画布引擎。已安装的 `@sue/board-*` 包的 npm 元数据没有声明许可证，其 Schema 依赖声明 `UNLICENSED`。仓库的 MIT 许可证不构成这些独立自有组件的再分发授权。

## 决策

产品所有者于 2026-11-14 明确授权这些组件按专有组件保留并随知止分发：“按自有专有组件保留，允许随产品分发”。该授权覆盖 `@sue/board-common`、`@sue/board-core`、`@sue/board-layouts`、`@sue/board-mind`、`@sue/board-workflow`、`@sue/board-react`、`@sue/board-react-text`、`@sue/board-react-mind` 和 `@sue/board-react-workflow`，每个包仅限精确版本 `2.0.0`。

所有者于 2026-12-01 授权知止适配 VerdScrolls 当前版本，并通过 VerdScrolls 的发布流程发布这些版本。当前专有组件分发授权覆盖 `@sue/board-common`、`@sue/board-layouts` 和 `@sue/board-react-actions` 的精确版本 `0.2.0`，`@sue/board-core`、`@sue/board-mind` 和 `@sue/board-workflow` 的精确版本 `0.2.1`，以及 `@sue/board-react`、`@sue/board-react-text`、`@sue/board-react-mind` 和 `@sue/board-react-workflow` 的精确版本 `0.2.2`。

所有者于 2026-12-01 要求本次交付同时包含 Schema，将专有组件分发授权扩展至其完整安装依赖闭包：`@sue/schema-core`、`@sue/schema-core-engine`、`@sue/schema-core-path`、`@sue/schema-core-reactive`、`@sue/schema-core-schema`、`@sue/schema-core-shared`、`@sue/schema-core-validator`、`@sue/schema-settings-core`、`@sue/schema-settings-react`、`@sue/schema-view-grid` 和 `@sue/schema-view-react`，每个包仅限精确版本 `0.0.1`。这些包保留已声明的 `UNLICENSED` 条款；该授权允许它们随知止分发，不授予一般复用许可。

当已发布元数据缺少许可证时，[声明生成器](../../../../scripts/gen-third-party-notices.ts) 为画布引擎身份记录 `LicenseRef-True-North-Owned-Proprietary`。该标识记录产品所有者的分发授权，不授予一般复用许可，也不把组件归为宽松许可证。分发保留适用的组件声明和条款。

生成器在 [THIRD_PARTY_NOTICES.md](../../../../THIRD_PARTY_NOTICES.md) 中单独披露自有画布和 Schema 依赖闭包，保留 Schema 的 `UNLICENSED` 声明。Schema 已发布包的清单缺少仓库字段，因此其包链接指向私有 registry 元数据。生成器拒绝未知自有包身份、版本变化、非精确自有依赖声明及其他非宽松许可证声明。组件身份、版本或许可变化需要再次评审分发许可。

通用[生成声明策略](2026-07-30-generated-third-party-notices.zh.md) 继续有效。本决策仅加入精确的专有画布和 Schema 授权，不扩展 Claude SDK 或 LibreOffice 的例外。

## 考虑过的替代方案

**沿用宿主仓库的 MIT，或从声明中省略组件。** 两者都不能保留宿主许可证与组件所有者授权的区别。缺失的上游元数据不能构成宽松许可证。

**替换原有引擎。** 已批准的产品迁移要求保留两个原有画布模型和引擎。所有者明确的专有分发授权允许继续满足该要求。

## 后果

产品可嵌入自有画布组件，无需虚构上游许可授权。源码适配层保留自身包声明，嵌入组件条款保持独立。组件今后升级不能默默继承这项限定版本的授权。

[生成器测试](../../../../scripts/gen-third-party-notices.spec.ts) 接受精确授权的身份与版本组合，并拒绝相邻身份、变更或缺失版本、其他非宽松许可及未经授权的自有依赖声明。

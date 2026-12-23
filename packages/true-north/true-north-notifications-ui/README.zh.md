---
description: "在原生共享收件箱中阅读提醒和月度账单。打开目标与标为已读相互独立。明确忽略可静音同一来源组，也可以将全部通知标为已读。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-notifications-ui

[English](README.md) | 中文

## 概述

在原生共享收件箱中阅读提醒和月度账单。打开目标与标为已读相互独立。明确忽略可静音同一来源组，也可以将全部通知标为已读。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

主设备可在远程访问设置中配置入口、导出公开根证书和管理浏览器授权。已登录的浏览器可退出当前会话。仅主设备显示 iPhone 设置。

在可信网络中打开设置 → 日历与通知。仅传输下载目录里的公开证书，核对指纹后在 iPhone 上启用信任。在日历中用私人链接添加订阅。使用推送时，在 iOS 16.4 及以上系统用 Safari 扫码，将网页添加到主屏幕并打开，输入电脑上的配对码并授权。回到电脑端刷新并确认。任务推送默认开启，待办推送默认关闭。日历变更在局域网内成功刷新后生效。彻底停用时请移除订阅日历、主屏幕应用和证书描述文件。

True North 客户端组合在通知 Remote、资源、原生布局及产品导航服务之后挂载本包。侧栏底部的铃铛实时显示全局未读数，超过 99 条时显示 99+，无障碍描述保留完整数量。收件箱按有界分页读取，将成长和资产的来源名称本地化，并显示加载和读取失败状态。

已读、全部已读及忽略操作在响应结果不确定后，将精确重试标识保留在渲染器拥有的根 Store 中。重试控件重新发送同一操作；导航不会确认领域写入，也不会隐式改变已读状态。忽略操作在提交前解释持久抑制的作用。

来源通过 `trueNorthNotificationPresentation.register(source, present)` 注册本地化标题、正文及来源名称，返回的释放函数由该来源的 Cordis effect 拥有。渲染器读取当前语言，不修改持久记录；来源卸载后回退到已保存文本。已读、静音及导航字段始终使用原通知记录。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节，点击展开</summary>

原生资源拥有通知记录。根 Store 仅持有分页导航和未完成的用户意图。实体目标使用产品导航；面板目标要求存在活跃 main 注册。注册和命令排空共同遵循原生 slot 生命周期。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [通知子系统](../../../docs/subsystems/true-north-notifications.zh.md)
- [Growth](../true-north-growth/README.zh.md)
- [Expense](../true-north-expense/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，因为收件箱展示和原生导航不注册模型可见输入。

#### KV 缓存影响

收件箱更新不改变模型请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 本界面的静音是永久操作。已卸载领域提供的目标仍然显示，只有恢复原生注册后才能打开。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文，点击展开</summary>

无。

</details>

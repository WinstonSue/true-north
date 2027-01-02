# 知止移动伴侣端（`apps/mobile`）

[English](README.md) | 中文

知止移动伴侣端是手机网页版和基于 Tauri v2 构建的 iOS 和 Android 子设备应用，通过 HTTPS + WebSocket 连接到运行中的知止桌面主设备。

iOS 应用包和可执行文件使用英文名 `TrueNorth`，避免 WebView 启动时 CoreFoundation 崩溃。主屏幕名称由 `src-tauri/Info.ios.plist` 的 `CFBundleDisplayName` 指定，仍显示为「知止」。

个人正式版在干净的工作区执行 `pnpm run release:dsh x.y.z`，统一提交工作区版本、Tauri 与 Cargo 配置、网页回退版本和安卓内部版本号。执行 `node scripts/release/product-version.ts` 核对版本。安卓内部版本号额外加一，以便从旧测试签名迁移。发布密钥和签名轮换证明保存在私有构建机。

首次手动安装后，原生应用在启动、回到前台和前台每十分钟检查 [GitHub 正式版](../desktop/README.zh.md#updates)，也可在设置中检查更新，无需连接主设备。Android 点击下载后校验 SHA-256、包名、签名和版本，再请求系统安装。iPhone 点击请求安装后在应用容器保存目标版本。签名 Mac 通过 Xcode 读取已登记手机的请求，重新连接后仅安装匹配的新版。未确认的手机继续使用部署时存档的原版 IPA 续签。

在可信局域网中打开桌面端「设置 → 远程访问」，启用访问并点「复制一次性链接」。在 iPhone 或 Android 设备上点「扫描配对二维码」，允许相机访问并对准电脑上的二维码，核对主设备地址后点「立即配对」。如用拍照识别，请将完整的二维码放在画面中央。手机会先按原始分辨率识别中央区域，再检查整张照片，全程在本地处理。也可选择「复制移动端配对码」并粘贴到手机。

在「成长 → 习惯」中选择「每周任选」，设置每周 1 至 7 天。主机按自身时区统计周一到周日的打卡天数，同一天只计一次。可从习惯页或今天的日程打卡，选过去的日期补打，选已打卡的日期撤销。原习惯改为每周任选时，保留已有打卡并撤下未完成的固定待办。保存前请先更新主机和所有客户端。

成长默认打开「待办 → 日程」。选日后新增待办会沿用该日期，切换月历和周历也会保留日期。再点一次「日程」回到今天。日历圆点仅标示含未完成待办或进行中任务排期的日期，空闲时的专注入口收拢在顶栏，计时中仅展示紧凑单行状态条。任务默认按目标分组。其他模块支持调整预算和资金账户、预览账单后导入、管理多级位置、编辑行程明细、清空找回提示、编辑规则和整理资料目录。可主动保存文稿正文供离线阅读，移除主机时清除对应副本。远程采集需要配对的新版桌面端。审阅文章或视频后选择保存或丢弃。外部服务凭据由电脑端管理。

## 架构约束

- **UI 层与 PC 彻底隔离、主题令牌同源共享**：`apps/mobile` 采用独立移动端 UI（底部 5-Tab 导航栏：首页、功能、会话、通知、设置；栈式详情页；BottomSheet；安全区与触控尺寸令牌），绝不引入任何 PC 桌面 UI 组件或脚本（`dsh-client-web`、`dsh-client-modules`、除纯类型契约 `dsh-client-ui-slots` 与 `dsh-client-ui-theme/src/styles/` 的 5 个纯 CSS 令牌表外的 `dsh-client-ui-*`、`dsh-true-north-*-ui`、`@sue/board-*` 或 `apps/desktop*`），由 `tests/ui-isolation.spec.ts` 与 `vite.config.ts` 中的 `mobileUiIsolationPlugin()` 双重强制把关。
- **与 PC 共享业务逻辑**：复用无 UI 的 DSH 客户端运行时包与共享业务核心包 `@deepseek-ai/dsh-true-north-client-core`。
- **仅作为子设备运行（`ownsHost: false`）**：不含 Node.js、SQLite、Cordis Host、本地模型执行或主设备管理设置。
- **原生 Rust 传输桥与局域网 CA 指纹固定（`src-tauri/`）**：负责一次性配对码（`truenorth-pair://v1?...` 或 HTTPS 邀请链接）兑换、iOS Keychain 凭证托管，以及基于 `rustls` + `rustls-webpki` 的主设备 Root CA SHA-256 指纹固定，支持 365 天叶子证书自动续期而无需重新配对。

## 常用命令

```sh
pnpm run dev:mobile
pnpm run build:mobile:web
pnpm run test:mobile
pnpm run test:mobile:e2e
pnpm --filter @deepseek-ai/dsh-mobile run icons:ios
pnpm --filter @deepseek-ai/dsh-mobile run tauri:ios:init
pnpm run build:mobile:ios:unsigned
pnpm run build:mobile:ios
```

## 手机网页版与个人 iOS 续签

运行 `pnpm run build:desktop-renderer` 构建含手机版的桌面端。在「设置 → 远程访问」生成邀请，用信任主设备 HTTPS 证书的浏览器打开手机网页链接。桌面网页、手机网页和 iOS 配对码共用一次授权，登录后可将 `/m/` 添加到主屏幕。它和同一浏览器的 `/` 共用授权，仅缓存公共资源和离线重试页。

在签名 Mac 安装含 iOS 支持的完整 Xcode，登录原签名团队，开启手机开发者模式，逐台配对并允许使用登录钥匙串中的开发签名。开发机的 Tauri arm64 构建目录中需有已签名的 TrueNorth.ipa。在仓库根目录执行 `sh apps/mobile/scripts/ios-refresh/deploy.sh user@mac`，加 `--build` 可先重新构建再传输。脚本不复制签名私钥。

用户登录期间，LaunchAgent 每五分钟检查一次。首次以安装包有效期估算，安装验证成功后按设备记录到期日。剩余不足 48 小时时，为已登记且可连接的 iPhone 申请更晚到期的描述文件，重签临时副本并核验安装。Xcode 可能复用旧文件或要求交互。可在签名机查看 `~/.true-north/ios-refresh/refresh.log`，运行 `python3 ~/.true-north/ios-refresh/refresh.py --check` 只检查状态。停用时执行 `launchctl bootout gui/$(id -u)/ai.truenorth.mobile.refresh` 并将对应 plist 移出 `~/Library/LaunchAgents`。

## Android APK

Android 10（API 29）及以上设备沿用桌面端配对流程。允许相机权限后扫码，也可直接粘贴配对码。Android 应用窗口宽度达到 540 CSS 像素时，五个导航入口移至左侧。达到 840 CSS 像素时，功能和会话页同时显示列表和详情。调整窗口大小时保留当前详情。Android Keystore 保护设备凭据的本地加密密钥，移除主机时清除对应凭据。

准备 JDK 21、Tauri CLI 2.13.1、Android SDK 36、Build Tools 36 和 NDK 27.2.12479018，设置 `JAVA_HOME`、`ANDROID_HOME` 和 `NDK_HOME`。安装 arm64、armv7、x86 和 x86_64 对应的 Rust 目标。在仓库根目录运行 `pnpm run build:mobile:android`。脚本初始化被 Git 忽略的 Android 工程并复制 `apps/mobile/android` 下的原生源码，请直接修改该目录的源码。调试包可用 `pnpm run build:mobile:android --debug -t aarch64` 构建。

APK 位于 `apps/mobile/src-tauri/gen/android/app/build/outputs/apk/` 下。使用 `apksigner sign --ks /path/to/release.jks --out TrueNorth.apk /path/to/unsigned.apk` 签署发布包，随后运行 `apksigner verify --verbose TrueNorth.apk`。签名密钥应保存在仓库外。升级时使用同一密钥并提高版本号。调试签名无法覆盖已安装的正式版。

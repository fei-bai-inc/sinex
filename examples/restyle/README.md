# Stride · 训练日志

这个示例复用 Shopify Restyle 2.4.5 和一组 React Native 组件。业务界面只从 React、Restyle、react-native 和本地数据文件引入代码。Sinex 负责把同一份布局交给 Web、原生 GPU 或小程序宿主。

## 运行

如果拿到的是独立的 sinex-restyle 压缩包，解压后进入项目目录。使用 Node.js 22.13 或更新版本。

```sh
npm ci
npm run dev
```

如果使用完整工作区，在仓库根目录运行 `npm ci` 和 `npm run restyle -- dev`。下面的命令在示例目录或独立项目中执行。

```sh
npm run build
npm run sinex -- build wechat
npm run sinex -- verify
npm run sinex -- build macos
npm run sinex -- build ios
npm run sinex -- build android
```

Web 和小程序只需 Node 工具链。原生构建另需 Rust 和目标 SDK。iOS 默认产物用于模拟器，Android 默认生成 ARM64 调试 APK。微信默认使用占位 AppID，可在构建前设置 `SINEX_WECHAT_APPID`。这些命令不会上传应用。

## 可以试什么

- 点击右上角 KM，把本周合计从 36.4 km 切换为 22.6 mi。每条记录同时换算，图表的相对高度保持不变。
- 输入 `tempo`，84 条示例记录中会留下 28 条。清空后可继续滚动。所有数据均为本地样例。
- 将窗口宽度在 640 逻辑像素上下调整，观察 Restyle 断点如何改变留白。

在 [src/App.tsx](src/App.tsx) 查看界面和交互，[src/training.ts](src/training.ts) 包含主题、数据、按行查询的位置和样式。单位由专用 Context 提供，行内只有距离标签订阅它。距离使用固定高度的单行裁切，切换单位时无需重新布局列表。

## 兼容边界

`react-native` 是指向 Sinex 适配包的本地文件依赖。普通 React Native 项目应把这份示例作为独立移植入口。避免用它覆盖现有 Metro 项目中的 React Native 运行时。原生模块、Animated、任意 Yoga 布局、完整事件对象和命令式视图引用尚未支持。此示例在 src/env.d.ts 内补全 Restyle 2.4.5 的 BaseTheme 类型引用，保留严格类型检查。

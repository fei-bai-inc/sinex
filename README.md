# Sinex

用一份 React 组件树开发移动、桌面、网页和小程序应用。Sinex 统一测量、换行、布局、绘制顺序和事件语义。原生端使用 Rust + wgpu 自绘，应用里没有 WebView 或 Electron。

**0.1.0 实验版** 提供 11 个内置目标。下表中的“支持”范围以[实际构建与测试矩阵](docs/targets.md)为准。现有测量覆盖本仓库的工作负载，尚不足以得出行业性能排名。

| 宿主   | 构建目标                                | 页面如何显示                                                               |
| ------ | --------------------------------------- | -------------------------------------------------------------------------- |
| 原生   | ios、android、macos、windows、linux     | 独立 QuickJS 工作线程运行 React，Rust 保存场景，GPU 复用网格并处理滚动位移 |
| 浏览器 | web                                     | 同一份布局输出定位后的 DOM 元素，保留浏览器输入法和辅助功能                |
| 小程序 | wechat、douyin、alipay、baidu、kuaishou | 构建期生成各平台页面和模板，运行时复用槽位和样式，按字段更新               |

| 快速入口                                     | 内容                                                          |
| -------------------------------------------- | ------------------------------------------------------------- |
| [共享应用](examples/studio/src/App.tsx)      | React + Zustand，中英文、主题、受控输入、多行清单与十万行列表 |
| [训练日志](examples/restyle/README.md)       | 复用 Shopify Restyle 主题、响应式断点和 React Native 常用组件 |
| [色谱小程序](examples/mini-pages/README.md)  | 宿主多页面、路由参数、不等高列表与五端剪贴板适配              |
| [运行和打包](docs/targets.md)                | 原生工具链、构建产物、发布边界                                |
| [公共 API](docs/api.md)                      | 控件、布局、资源、平台能力、无界面测试                        |
| [渲染与扩展](docs/architecture.md)           | 新小程序、新渲染器、构建插件与二进制协议                      |
| [性能与验证](docs/performance.md)            | 测量方法、原始样本、设备覆盖范围、回归测试                    |
| [复杂场景门禁](docs/complex-ui-gates.md)     | 11 条可复跑轨迹、三态基线与真机放行条件                       |
| [框架性能对照](docs/results/peers/README.md) | Flutter、React Native、Android 原生及微信和抖音原生小程序     |

## 性能对照

运行 `npm run report` 后打开 `dist/sinex-peers.html`。可以比较四个独立 Android 发布包的滚动、点击、进程 CPU、内存和包体，查看逐轮呈现间隔和原图。小程序在微信和抖音开发者工具里对比手写原生与 Sinex 的数字网格和十万行虚拟列表，另测了绕过 React 直接驱动生成模板的成本。

运行 `npm run bench:peers:summary` 可从本地原始样本重算表格。独立的[性能复测包](tests/peers/README.md)包含 9 个 ARM64 测试 APK、离线采集脚本和 5 种小程序各 6 个可导入项目。每个平台有两组网格对照、两组十万行列表对照，以及独立的原生与 Sinex 示例。构建测试 APK 后用 `npm run bench:peers:kit` 打包，分发时可用 `npm run package:local -- --apps --bench` 将已有复测包加入校验清单。

在同一台 60 Hz 模拟器上，Sinex 的十万行列表滚动 P95 较低，内存少于 Flutter 和 RN，但高于系统列表。进程 CPU 时间在四组中最高，合并所有间隔后的 P99 也高于 RN 和系统列表。两种小程序工具上的手写原生更新均更快。十万行列表前进 12 行时，可选行模板在复测中把 P95 从 12.60 降到 5.00 ms（微信），从 14.10 降到 8.60 ms（抖音）。计时截至 `setData` 回调，尚缺真机呈现时间。[结果、复测命令和适用范围](docs/results/peers/README.md)。

## 跨端截图

![微信和抖音开发者工具、Chromium、iOS 与 Android 模拟器的中文首页](docs/results/screens/hosts-zh.png)

运行 `npm run report`，打开 `dist/sinex-screens.html`。可以看 13 组状态、拖动分隔线比对两端，或下载带系统区域的完整截图。加 `-- --originals` 可一次导出 68 张原图到系统临时目录。[查看量测与修复前后](docs/results/mini-hosts.md)。

微信和抖音各有 13 张开发者工具模拟器主对照截图。另有两张微信[同尺寸屏幕对照](docs/results/screens/hosts-equal.png)、[macOS 原生窗口对照](docs/results/screens/hosts-desktop.png)和[桌面响应式布局](docs/results/screens/hosts-resize.png)。支付宝、百度、快手已检查生成脚本和页面数据，尚缺宿主截图。小程序尚未测量真机。

从[完整中文首页](docs/results/screens/hosts-full.png)和[深色画面](docs/results/screens/hosts-full-dark.png)可以核对每个平台的系统区域。另附[小程序修复前后](docs/results/screens/hosts-fixes.png)与[移动端系统栏修复前后](docs/results/screens/hosts-bars.png)。完整离线报告 `dist/sinex-report.html` 另含 GPU 提交间隔、系统 ListView 的呈现时间与内存、WebKit 和 Canvas 对照。

## 本地启动

使用 Node.js 22.13 及以上版本和 npm。在仓库根目录运行以下命令。

```sh
npm ci
npm run dev
```

打开 [共享跨端应用](http://127.0.0.1:5173/app.html) 查看各平台共用的组件树。[Studio](http://127.0.0.1:5173/) 是单独的 Web 开发工作台，演示浏览器组件、离线缓存和 React DOM 生态。

[Canvas 2D 示例](http://127.0.0.1:5173/canvas.html) 用同一个 App 演示画布适配。要接入只提供画布和输入事件的设备，参见[画布宿主指南](docs/architecture.md#只有画布的宿主)。这个入口由宿主处理字体、输入法、图片和无障碍。

```sh
npm run sinex -- doctor
npm run sinex -- targets
npm run build
npm run sinex -- build wechat
npm run sinex -- verify wechat
npm run sinex -- probe wechat
npm run sinex -- dev wechat
```

在另一个终端可构建原生端和示例插件。

```sh
npm run sinex -- build macos
npm run sinex -- build snapshot
npm run sinex -- build panel
npm run mini -- build wechat
npm run restyle -- dev
```

Studio 产物写入 `examples/studio/dist/<target>/`。色谱、训练日志分别使用 `examples/mini-pages`、`examples/restyle` 下的 `dist/`。在 macOS 上，构建完成后可打开 `examples/studio/dist/macos/Sinex Studio.app`。其他桌面平台通常在对应系统上构建。原生构建依赖 Rust 和目标平台的 SDK，纯 Web 和小程序构建仅需 Node 工具链。

## 创建独立应用

首次公开发布前，使用 `--local` 将 SDK 和 CLI 打包到新项目的 `vendor/`，生成的项目不依赖 monorepo 链接。待两个包公开发布后，可改用 `npm exec --package=@sinex/cli@0.1.0 -- sinex create my-app`，生成项目会精确匹配 SDK 和 CLI 版本。

```sh
npm run create -- ../my-app --local
cd ../my-app
npm install
npm run dev
```

编辑 `App.tsx` 并在 `sinex.config.ts` 设置应用标识。跨端入口是默认导出的普通 React 组件。

```tsx
import { useState } from 'react'
import { Button, Text, View, useViewport } from 'sinex'

export default function App() {
  const [count, setCount] = useState(0)
  const { height } = useViewport()
  return (
    <View style={{ minHeight: height, padding: 24, gap: 12, background: '#f5f7fb' }}>
      <Text style={{ fontSize: 28, weight: 'bold' }}>{count}</Text>
      <Button onPress={() => setCount((n) => n + 1)}>Add one</Button>
    </View>
  )
}
```

### React 兼容范围

- `sinex` 使用 React 19 和自定义 reconciler。可复用 Hooks、Context、Suspense、无 DOM 依赖的组件和状态库。仓库中有 [Zustand](examples/studio/src/App.tsx)、[React Hook Form 受控表单](tests/fixtures/Form.tsx)、[React Router 内存路由](tests/fixtures/Router.tsx) 和 [TanStack Query 请求](tests/fixtures/Query.tsx) 的实际用例。
- `npm run create -- ../my-rn-app --local --react-native` 为独立项目启用[React Native 组件适配](docs/react-native.md)。支持常用的 View、Text、Pressable、TextInput、FlatList 和 StyleSheet 等。可用[训练日志](examples/restyle/src/App.tsx)验证第三方设计系统。依赖原生模块、完整 Yoga 布局或命令式视图引用的代码仍需移植。
- `sinex/dom` 面向 React DOM，提供表单、对话框、虚拟列表、导航等浏览器组件。依赖 HTML、CSS 选择器、DOM 测量、React DOM portal 或浏览器专属 API 的库需要 Web 入口或独立适配。
- 原生端提供定时器、微任务和性能时钟。CLI 为可移植模块提供按需的 URL 和取消信号兼容。跨端网络使用 `useRuntime().invoke('http.request', …)`，在原生端需显式启用 `nativeHttp: true`。小程序受对应宿主模板、主包和 API 约束。

### 接入新平台

| 需求                                | 接入方式                                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 为某个目标复用一份专用 React 组件   | 统一引入 `./Share`，让打包器[按目标选择](docs/targets.md#共用业务代码分别打包宿主实现) `Share.web.tsx`、`Share.mini.tsx`、`Share.ios.tsx` 等实现 |
| 新增一个使用模板和 setData 的小程序 | 在 `miniPrograms` 声明模板语法、事件、API 名和扩展名                                                                                             |
| 只给某个平台接入扫码、分享等 API    | 用 `mini[目标名].extension` 注册该平台专有的类型化方法和页面生命周期                                                                             |
| 接入自己的游戏引擎、终端或图形设备  | 用 `TargetPlugin` 生成入口，在 `Adapter.commit(frame)` 消费布局结果                                                                              |

小程序可用 `npm run sinex -- verify` 检查全部内置和自定义目标，运行页面事件回放与包体预算检查。通用适配层用 `verifyAdapter` 回放输入、重排、缩放和长列表事务，定位与参考场景不同的第一个字段。参见[扩展示例和协议](docs/architecture.md)与[可运行的构建插件](examples/studio/targets/snapshot.ts)。

`npm run sinex -- probe` 为每种小程序生成[独立设备测试页](docs/performance.md#在小程序宿主中测量回调)。将 `examples/studio/dist/_probe/<目标>` 导入对应的开发者工具，点击 Run test，即可检查单值与批量更新、回调耗时和数据正确性。离线报告的“小程序”一节支持粘贴多轮控制台结果做本地比较。

### 验证

```sh
npm run check
npm test
npm run test:pack
npx playwright install chromium webkit
npm run test:report
npm run test:dev
npm run test:restyle
npm run test:restyle:parity -- --web
npm run test:e2e
npm run test:parity -- --web
npm run test:parity -- --canvas
npm run bench:mini
npm run test:network -- --web-only
npm run test:rust
npm run test:gpu
npm run bench -- --headless
```

`npm run bench -- --compare --runs=6` 会交替运行 GPU 几何复用与强制重绘，打开真实桌面窗口并在跑完后退出。其余命令和原始结果见[验证说明](docs/performance.md)。

### 公开 npm 发布

`npm run release:check` 检查类型、普通与 React Native 两种独立安装、双包名称和版本、模板依赖、锁文件、导出文件和 MIT 许可。根目录与两个包的 `LICENSE` 必须一致。预检对两个实际 tarball 执行 `npm publish --dry-run`，CI 不会发布。

确认拥有 `sinex` 和 `@sinex/cli` 的公开发布权限、登录 npm 并配置双因素认证后，从通过验收的干净提交执行 `npm run release:public`。该命令会实际公开发布，先 SDK 后 CLI。两个包无法原子发布。中断后仅当已发布 tarball 的完整性摘要匹配才会跳过该包，否则停止。发布后用 `npm view sinex@0.1.0 dist.integrity` 和 `npm view @sinex/cli@0.1.0 dist.integrity` 对照预检输出。

### 导出给其他开发者

使用安装了 `zip` 和 `unzip` 的 macOS 或 Linux 主机，运行 `npm run package:local`。`dist/` 包含完整工作区 `sinex-source.zip`、普通起步项目 `sinex-starter.zip`、带 Restyle 的独立应用 `sinex-restyle.zip`、离线测试报告和校验清单 `SHA256SUMS`。两个独立项目都包含本地 SDK 和 CLI，解压后进入项目运行 `npm ci` 和 `npm run dev`。首次安装需要 npm 依赖源。

`sinex-sdk-<版本>-<提交前缀>.zip` 提供配套的 SDK 和 CLI 本地包、`manifest.json`、Rust 工具链和 Cargo 锁文件。先通过可信渠道核对 `SHA256SUMS`，再校验清单里的 npm SHA-512。首次安装仍需第三方依赖源。升级时把两个包一起放进新版本目录，更新项目中对应的 `file:` 依赖，保留上一版清单、包和锁文件以便用 `npm ci` 回退。PR 的 `test:distribution` 会从基线起步应用试装候选双包并回退。版本号相同时用提交与完整性摘要区分构建。

`npm run test:orders` 在 Chromium 和 WebKit 上运行 [Dispatch 工单示例](examples/orders/main.tsx)。从仓库根目录运行 `npm run build:lib`，再进入 `examples/orders` 执行 `node ../../packages/cli/bin.mjs dev`。本机 SQLite 服务仅用于验收，未接用户认证，请保持回环地址。版本迁移、真机边界和签名步骤见[目标说明](docs/targets.md#候选版本验收)。

在 Mac 上构建完示例和检测页后，运行 `npm run package:local -- --apps` 可附上已检查的示例应用。`sinex-mini-programs.zip` 包含三个示例各五套目录，另有五个独立检测页。每个 `dist/<目标>` 或 `dist/_probe/<目标>` 都是独立导入的项目。`sinex-stride.zip` 包含训练日志的 Web、macOS、iOS 和 Android 产物。iOS 应用用于模拟器，Android APK 使用调试签名，macOS 应用是 Apple Silicon 本地构建。脚本不会上传或发布任何内容。

安装 Playwright Chromium 后，用 `npm run test:distribution` 对本机刚生成的包做校验。它会解压并运行所含代码，在空目录安装三个项目，打开开发服务器实际操作两个独立应用，再复核源码测试与报告。对照本次截图使用的项目时，可以在带应用的分发包上运行 `npm run test:distribution -- --verify-files`，逐个核对微信和抖音六个示例目录里的文件名和 SHA-256。请只对可信的本地构建运行。

### 许可

Sinex 自有代码、SDK、CLI 和起步模板采用 [MIT 许可](LICENSE)，允许商用、修改和再分发。软件副本或实质性部分须保留版权声明和许可声明。`sinex create` 在新项目中附带 `LICENSE` 并默认声明 `MIT`。应用作者可为自己的新增代码选择条款。

第三方依赖和字体沿用各自的许可。Manrope、Noto Emoji 和 Noto Sans SC 的声明见[字体目录](packages/cli/templates/fonts)。分发前按[目标说明](docs/targets.md#分发许可)复核实际包含的依赖和资源。

### 工程结构

- `packages/sinex` 包含组件、React 渲染器、布局、二进制编码、各宿主适配层和测试接口。
- `packages/cli` 包含 Vite、esbuild、打包命令、应用模板与平台配置。
- `packages/cli/native` 包含 Rust 原生宿主、QuickJS、GPU 绘制、滚动、图片、辅助功能与存储。
- `examples/studio` 同时包含跨端应用、Web 工作台和可运行的独立构建插件。
- `examples/mini-pages` 包含使用小程序页面栈的色谱示例。
- `examples/restyle` 包含使用 Shopify Restyle 的训练日志。
- `tests` 和 `scripts` 包含协议、交互、跨端像素对照、打包和性能检查。

当前支持等高列表、预先测量的不等高列表、单行受控编辑、纯文本段落和本地 PNG。复杂文字排版、多行编辑、桌面读屏、完整系统插件、不同档位真机性能和小程序实机体验仍需验证或扩展。项目没有包含开发者账号、应用商店签名或已审核的小程序 ID。

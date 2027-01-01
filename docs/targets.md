# 构建与宿主

以下命令从仓库根目录运行。使用脚手架生成的项目里同样可以运行 `npm run sinex -- …`，输出目录改为该项目自己的 `dist/`。CLI 从当前项目读取 `sinex.config.ts`，也接受 .mts、.js 和 .mjs。

工作区内 `npm run sinex -- …` 操作 Studio，`npm run mini -- …` 操作[多页面色谱](../examples/mini-pages/README.md)，`npm run restyle -- …` 操作[训练日志](../examples/restyle/README.md)。例如 `npm run restyle -- build douyin` 输出到 `examples/restyle/dist/douyin/`。下表中的构建范围以 Studio 为准。训练日志另外验证了 Web、macOS、iOS 模拟器、Android 模拟器和五套小程序脚本，色谱测试覆盖五套小程序脚本。

## 选目标

```sh
npm ci
npm run sinex -- doctor
npm run sinex -- targets
```

| 目标              | 命令参数                  | Studio 中的输出                           | 本地验证范围                                        |
| ----------------- | ------------------------- | ----------------------------------------- | --------------------------------------------------- |
| 浏览器            | `build web`               | `dist/web`                                | Chromium、WebKit 自动交互、离线重载                 |
| iPhone 模拟器     | `build ios`               | `dist/ios/App.app`                        | iOS 模拟器运行、XCUITest 与截图                     |
| iOS ARM64         | `build ios --release`     | `dist/ios/App-device.app`                 | 真机架构编译，未签名                                |
| Android ARM64     | `build android`           | `dist/android/Sinex-debug.apk`            | API 36 模拟器安装、系统控件树、交互和重启           |
| Android 发布包    | `build android --release` | `dist/android/Sinex-release-unsigned.apk` | 构建未签名 APK，需自行管理发行密钥                  |
| macOS             | `build macos`             | `dist/macos/Sinex Studio.app`             | Apple Silicon 窗口、Metal 滚动与原生宿主压测        |
| Linux             | `build linux`             | `dist/linux/`                             | x64 交叉编译、容器内无窗口执行和 Xvfb 软件绘制      |
| Windows           | `build windows`           | `dist/windows/`                           | x64 交叉编译、PE 产物检查                           |
| 微信              | `build wechat`            | `dist/wechat/`                            | 模拟器 13 个状态、2 张同尺寸补充图和 WCC/WCSC 模板  |
| 抖音              | `build douyin`            | `dist/douyin/`                            | 开发者工具模拟器交互、13 张截图与配套页面数据       |
| 支付宝            | `build alipay`            | `dist/alipay/`                            | 产物生成和模拟 Page API 的脚本测试                  |
| 百度              | `build baidu`             | `dist/baidu/`                             | SWAN 产物和模拟 Page API 的脚本测试                 |
| 快手              | `build kuaishou`          | `dist/kuaishou/`                          | KSML 产物和模拟 Page API 的脚本测试                 |
| Studio 自定义插件 | `build snapshot`          | `dist/snapshot/`                          | 两种宽度的 JSON 与 SVG                              |
| 画布插件          | `build panel`             | `dist/panel/panel.js`                     | 无 DOM 环境的模拟宿主，真实浏览器画布见 canvas.html |

构建原生目标时，Rust 引擎使用 release 优化。移动端命令的 `--release` 用于选择设备包或发行变体。仅需 JS 与资源时用 `npm run sinex -- sync android` 等命令，无需安装对应的原生工具链。

## 项目配置

```ts
import { defineConfig } from '@sinex/cli'

export default defineConfig({
  name: 'Example',
  id: 'app.example.client',
  version: '1.0.0',
  buildNumber: 1,
  entry: 'src/App.tsx',
  assets: { mark: 'assets/mark.png' },
  fontPreset: 'zh-Hans',
  nativeHttp: true,
  mini: {
    wechat: { window: { navigationBarTitleText: '示例' } },
    alipay: { window: { defaultTitle: '示例' }, inlineFallback: false },
  },
  web: { base: '/demo/', offline: true, themeColor: '#f5f7fb' },
})
```

仅 `name` 和 `id` 必填。图片和字体路径指向项目自己的文件。默认入口为 `src/App.tsx`，新建应用模板将它显式设为根目录的 `App.tsx`。Web 入口由项目的 HTML 和 Vite 选项控制。CLI 在打包时提供 `import.meta.env.SINEX_TARGET`，组件运行时可用 `usePlatform()`。

示例显式开启原生网络和简体中文字体。两者均为可选项。自有字体请用 `fallbackFont` 和 `fallbackFontLicense` 替换 `fontPreset`。详见[字体与通信约定](api.md)。

### 共用业务代码，分别打包宿主实现

在项目源文件里写 `import { Share } from './Share'`。可以为少数平台提供单独实现，页面本身不需要判断宿主。以下示例中的每一行按从左到右的次序查找，找到后停止。

| 构建目标                       | 查找文件的顺序                                  |
| ------------------------------ | ----------------------------------------------- |
| ios                            | Share.ios.tsx → Share.native.tsx → Share.tsx    |
| android、macos、windows、linux | Share.目标名.tsx → Share.native.tsx → Share.tsx |
| wechat                         | Share.wechat.tsx → Share.mini.tsx → Share.tsx   |
| 其他小程序，包括自定义方言     | Share.目标名.tsx → Share.mini.tsx → Share.tsx   |
| web                            | Share.web.tsx → Share.tsx                       |
| 插件 kiosk 通过 bundle 打包    | Share.kiosk.tsx → Share.tsx                     |

每个后缀按 tsx、ts、jsx、js、mts、mjs 查找，最后交回打包器默认解析。仅匹配项目内的相对路径、无扩展名的文件引用。显式写出扩展名、带查询参数的资源和 node_modules 内部导入沿用原解析。可以把依赖 DOM 的组件放进 `Share.web.tsx`，并在共享 `Share.tsx` 提供符合相同接口的组件。TypeScript 默认按共享文件检查调用方，建议所有变体导出相同的显式类型，并使 tsconfig 包含所有变体。配置中的 entry 仍指向单独的应用入口。

可复用包可以用 package.json 的条件导出。构建器启用 `sinex-目标名`、所属的 `sinex-native` 或 `sinex-mini`、以及 `sinex`，由包作者把最具体的匹配写在前面。

```json
{
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "sinex-wechat": "./dist/wechat.js",
      "sinex-mini": "./dist/mini.js",
      "sinex-native": "./dist/native.js",
      "sinex-web": "./dist/web.js",
      "sinex": "./dist/shared.js",
      "default": "./dist/index.js"
    }
  }
}
```

[解析测试](../tests/variants.test.mjs)在 Vite 和 esbuild 上执行产物并断言其他平台的实现没有进入包内。为已有模块增加覆盖文件时，`sinex dev wechat` 等构建监听会自动选择新文件。Web 新增或删除变体时可重启开发服务器重新解析模块图。

### 增量开发

浏览器使用 Vite 的 React Fast Refresh。用 `npm run sinex -- dev wechat` 监听共享组件、配置、导入的源文件、资源和插件额外声明的文件。开发者工具可一直打开同一个 `dist/wechat/`。编译阶段先写入临时目录，成功后按文件更新，入口脚本最后替换。源码出错时会继续监听，保留上次成功的结果。

将目标换成 `snapshot` 可自动更新示意图。换成 `android`、`ios` 或桌面目标时只更新独立 JS 和资源，不会修改已签名或已安装的应用。重新打包使用 `build`。

### Web

`npm run dev` 启动仅监听 127.0.0.1 的开发服务器。可指定 `--port` 和 `--host`。构建后执行 `npm run sinex -- preview` 检查生产资源。

开启 `web.offline` 后生成 manifest、服务工作线程及注册脚本。注册脚本出现在主入口 index.html。首次在线访问完成预缓存后可离线启动，缓存仅包括当前构建产物，跳过来源映射、非 GET 请求和 Range 请求。需要 localhost 或 HTTPS。更新时只清理对应应用标识和路径的旧缓存。

### 桌面

先安装稳定版 Rust、Cargo 和本机 C/C++ 工具链。Linux 编译/运行需要相应的 X11 或 Wayland 支持与可用的图形驱动。macOS 需要 Xcode 命令行工具。Windows 推荐本机 MSVC 工具链。首次运行 Cargo 需要下载锁文件所列依赖。

macOS 使用 ad hoc 签名，本机可打开生成的 .app。Windows 与 Linux 应保留整个目标目录，包括 `app.js`、`sinex.id`、字体、许可文件和 `sinex-assets`。单独复制可执行文件会丢失应用载荷。跨项目可以用 `SINEX_CARGO_TARGET_DIR` 指定 Cargo 缓存目录。

本仓库还带有从 Unix 环境交叉编译到 Linux/Windows x64 的开发脚本。它们针对锁定的依赖和 Zig 0.14.1 验证，不参与默认的各平台原生构建。

```sh
rustup target add x86_64-unknown-linux-gnu x86_64-pc-windows-gnu
python3 -m pip install --target test-results/toolchain ziglang==0.14.1
npm run cross -- linux
npm run cross -- windows
```

如使用其他交叉链接器，可自行设置 `SINEX_RUST_TARGET` 及对应的 CC、AR 与 Cargo 链接器环境变量。

### iOS

需要 macOS、完整 Xcode、已安装的 iOS SDK、XcodeGen、Rust 和 libclang。Apple Silicon 使用下列目标。

```sh
rustup target add aarch64-apple-ios-sim aarch64-apple-ios
npm run sinex -- build ios
npm run sinex -- build ios --release
```

Intel Mac 的模拟器使用 `x86_64-apple-ios`。默认最低系统版本为 iOS 16。生成的 Xcode 工程分别放在 `.sinex/gpu/ios/simulator` 和 `.sinex/gpu/ios/device`。真机部署仍需开发团队、签名和配置描述文件。App-device.app 不能直接用于商店提交。

### Android

需要 JDK 17 或 21、Android SDK 36、NDK、可用的 libclang、Gradle 8.14.3 和 Rust。设置 `ANDROID_HOME`，可选 `ANDROID_NDK_HOME`、`LIBCLANG_PATH` 及 `SINEX_GRADLE`。CLI 会尝试已安装的 Gradle 8.14.3 wrapper 缓存和受支持的 JDK。依赖已缓存时可用 `SINEX_GRADLE_OFFLINE=1`。

```sh
rustup target add aarch64-linux-android
npm run sinex -- build android
npm run sinex -- build android --release
```

当前 ABI 为 arm64-v8a，minSdk 为 28，原生链接器最大页大小设为 16 KiB。生成工程放在 `.sinex/gpu/android`。应用使用 NativeActivity 和原生 Surface，Java 层负责窗口安全区、输入法和虚拟无障碍节点。默认模板没有网络权限。启用 `nativeHttp` 后才加入 INTERNET 权限和客户端。

### 分发许可

分发含有 Sinex 自有代码副本或实质性部分的应用时，随产品保留 [MIT 版权和许可声明](../LICENSE)。源码包、SDK 压缩包、两个 npm 包以及 `sinex create` 生成的项目均附带 `LICENSE`。打包最终应用时，请确认用户能在发行文件或应用内的许可页面查看这些声明。

第三方 npm 和 Cargo 依赖分别适用上游条款。SDK 的 `manifest.json` 记录 npm 锁文件中的许可元数据，分发方还需按实际打包的依赖核对原始声明、许可全文和其他义务。

字体单独遵循 SIL Open Font License 1.1。请按实际包含的字体保留 [Manrope](../packages/cli/templates/fonts/Manrope-OFL.txt)、[Noto Emoji](../packages/cli/templates/fonts/NotoEmoji-OFL.txt) 和 [Noto Sans SC](../packages/cli/templates/fonts/NotoSansSC-OFL.txt) 的原始声明。自定义字体需提供对应的 `fallbackFontLicense`，并确认嵌入和再分发权限。

### 候选版本验收

仓库通过 `rust-toolchain.toml` 固定 Rust 1.94.1、Clippy 和 rustfmt。周一的独立任务检查最新 stable。PR 的 `release-gate` 汇总应用、Web、桌面、移动构建与 React 检查，离线报告单独运行。由仓库管理员将 `release-gate` 设为 main 必需检查。以下命令在应用根目录运行，密钥由发布方在受控构建机注入，不要写入仓库、命令参数或公开产物。

- `sinex build android --distribute` 读取 `SINEX_KEYSTORE`、`SINEX_KEY_ALIAS`、`SINEX_STORE_PASSWORD`、`SINEX_KEY_PASSWORD`。默认输出签名 APK，设置 `androidFormat: 'aab'` 输出签名 AAB。CI 使用临时密钥验签，商店升级必须沿用正确的发布身份。
- `sinex build ios --distribute` 用 `SINEX_XCCONFIG` 指向包含 Team、签名方式和描述文件配置的 xcconfig，`SINEX_EXPORT_OPTIONS` 指向本地导出用的 ExportOptions.plist。生成私有 xcarchive，导出 IPA。需要与应用 ID 匹配的账号、证书和描述文件。
- `sinex build macos --distribute` 读取钥匙串中的 `SINEX_APP_IDENTITY`、`SINEX_INSTALLER_IDENTITY` 和 `SINEX_NOTARY_PROFILE`。签署应用与 PKG，提交 Apple 公证，装订并验证票据。此命令会将 PKG 发给 Apple。
- `sinex build windows --distribute` 需要 Windows SDK SignTool、Inno Setup 6 的 `iscc`、证书库指纹 `SINEX_CERT_SHA1` 和 RFC 3161 地址 `SINEX_TIMESTAMP_URL`。应用和安装程序均使用 SHA-256 签名并验签。
- `sinex build linux --distribute` 在 Debian x64 或 arm64 主机上用 `dpkg-deb` 制包，用 `SINEX_GPG_KEY` 指定的密钥生成并验证独立 `.asc` 签名。`SINEX_MAINTAINER` 为维护人和邮箱。安装前用可信公钥核对签名。

只分发 CLI 最后打印的安装产物，Linux 同时提供签名。`--distribute` 在 `dist/distribution/<目标>/<构建标识>/` 生成独立候选版本。`--release` 可单独用于无发行凭据的构建。两者都把版本、构建号和唯一后缀组成的标识注入 `import.meta.env.SINEX_RELEASE`，并将源码映射和符号保存在 `.sinex/releases/<目标>/<构建标识>/`。只将此目录备份到限制访问的符号库。Web 映射按资源路径存放，原生用 `app.js.map`。小程序单页用 `app.js.map`，多页用 `sinex-pages.js.map`。JS 行列转为零基后传给 Node `SourceMap.findEntry`。原生崩溃报告按模块标识和地址用 dSYM、PDB 或未剥离 ELF 解析。保留相同标识的安装包和源码提交。

原生宿主的 `sinex::set_error_hook` 接收脱敏 JSON。缺省输出到标准错误，事件只含平台、版本标识、故障类型、动作和可用的脚本行列。GPU 初始化失败尝试一次备用适配器。首帧提交后的终止性脚本错误最多重启一次工作线程，清空交互状态，不重放写入。启动错误、帧损坏、内存耗尽和再次失败停止运行。Rust panic 仍终止进程，依赖系统崩溃报告。遇到重复故障应暂停渠道放量，恢复上一版 Web 资源或用原签名和递增构建号重发上一版应用，保留用户数据。

首发候选为 Web。`npm run test:orders` 使用 Playwright 自带的 Chromium、WebKit 和 390 × 844 视口，检查两个示例版本的存储迁移、断网重载、弱网写入、去重、键盘焦点、语义树和重新打开页面，并在 Chromium 冻结及恢复页面。示例仅允许一条待提交工单。编译目标 Chrome 105、Safari 16、Firefox 109 不代表实测最低版本。尚未认定任何手机型号或小程序基础库版本具备生产支持。iOS 16+ ARM64、Android API 28+ arm64-v8a 为构建边界。放量前需确定目标机型与系统、真实 AppID、基础库和客户端渠道，记录安装来源、构建标识、系统回收后恢复、输入法、VoiceOver 或 TalkBack、弱网写入和覆盖安装结果。偏好存储只适用于非敏感数据。

### 小程序

运行 `npm run sinex -- verify` 在临时目录编译所有小程序，显示每个目标的页面数、总字节数、脚本与样式大小，再运行标准页面的交互检查。可以指定一个目标，例如 `npm run sinex -- verify douyin`。配置 `mini[目标].maxBytes` 可在超出目录预算时使 CI 失败。见[验证接口](architecture.md#接入后先跑验证)。本地文案固定时可用[预设字库裁剪](api.md#图片和字体)降低包体。

`npm run sinex -- probe douyin` 在 `examples/studio/dist/_probe/douyin/` 生成独立小程序，供[宿主设备回调测试](performance.md#在小程序宿主中测量回调)。省略目标会按配置生成全部内置和自定义小程序的测试页。它们与 `dist/douyin/` 分开，使用相同的平台模板语法和数据格式。

将上表中的任意小程序目标目录导入对应开发者工具。[本次采集](results/mini-hosts.md)覆盖微信和抖音开发者工具的模拟器。微信默认使用 `touristappid`，自动化 CLI 查询权限时返回 `APPID_ERROR`。已在工具打开的模拟器窗口内完成交互和截图，未做扫码预览或真机验证。可在 `mini.wechat.project.appid` 配置可用的测试 AppID。Studio 与新建项目也可从环境变量取值。

```sh
SINEX_WECHAT_APPID=你的测试AppID npm run sinex -- build wechat
```

这里只使用公开的 AppID，请勿传入 AppSecret。各平台接受 `mini[名称]` 中的 `project`、`app`、`window`、`page` 对象，分别配置项目元数据、应用、窗口和每个页面的默认值。配置按顶层字段合并。页面列表和入口由编译器生成，默认只有一个宿主页面，内部可用 React 内存路由。

- `dataFormat` 默认为 `indexed`，模板使用数组下标和共享样式表。调试时或平台不支持嵌套数组路径时设为 `plain`，模板和写入端会同时切换为可读字段。
- 以数值更新为主且结构稳定的页面可试用 `mini.wechat.dataFormat: 'rows'`。模板按绘制顺序直接绑定对象，普通编辑只发送变化字段。增删和重排时会重发整个可见节点数组，长列表或频繁切换布局的页面建议保留默认值。设置作用于该目标全部生成页面。
- 样式一致的只读列表可在对应目标的 `mini` 配置中设置 `{ wechat: { rowTemplate: ['view', 'text', 'text'] } }`。保留默认 `indexed`，不能同时启用 `rows` 或 `plain`。数组按一行的实际绘制顺序描述 1 到 16 个 `view` 或 `text`。这里是一张背景卡片加两段文字。编译器生成对应的静态模板，运行时只压缩绘制序列末尾至少 3 组样式、相对纵坐标均匹配的元素。页头、按钮、输入框、图片、自定义无障碍名称、动画及其他不匹配内容沿用普通模板。稳定行可单独更新字段，行成员变化会重发压缩后的行数组。参阅[复测与截图](results/peers/README.md#重复样式的行模板)。
- `safeBottom` 默认为 `true`。按宿主报告的屏幕、窗口和安全区计算需避让的底部高度。滚动内容会增加相同的距离，使最后一行能移出手势区域。若应用或宿主已管理底部，设为 `false` 可关闭。缺少有效安全区时保留原窗口尺寸。
- `inlineFallback: false` 可独立关闭该目标的附加内嵌字体。字体缺失时由宿主系统选择字体，字形可能与原生端不同。
- `extension` 指向[仅在此目标打包的能力与生命周期模块](architecture.md#小程序专有能力)，路径相对于项目根目录。
- 生成器使用百度的 `s-for` 和快手的 `ks:for`。配置可参考[百度模板](https://smartprogram.baidu.com/docs/develop/framework/dev/)、[百度项目配置](https://smartprogram.baidu.com/docs/develop/devtools/projectconfig/)、[快手 KSML](https://open.kuaishou.com/docs/develop/frame/page/dev_ksml.html) 与[快手页面配置](https://open.kuaishou.com/docs/develop/frame/config/conf_appjson)。

发布前请在相应开发者工具配置真实 AppID、网络域名、隐私与权限声明，再按目标基础库检查包大小、字体、输入法、长列表和 API。可参考[抖音 API 指南](https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/develop/tutorial/beginner/js-api-guide/)。本地测试没有使用开发者账号上传或发布。各厂商真机验证仍待完成。

### 多页面小程序

需要用宿主的页面栈、返回手势和独立页面入口时，追加页面配置。主页面始终为 `pages/home/index`。

```ts
import { defineConfig } from '@sinex/cli'

export default defineConfig({
  id: 'dev.example.palette',
  name: 'Palette',
  miniPages: [{ path: 'pages/color/index', entry: 'src/Color.tsx' }],
  mini: {
    wechat: {
      pages: [{ path: 'pages/about/index', config: { navigationBarTitleText: '关于' } }],
      extension: 'src/clipboard.ts',
    },
  },
})
```

每个 `path` 必须在 pages 目录内，不带起始斜杠和文件扩展名，忽略大小写后不得重复。路径段允许英文字母、数字、连字符和下划线。entry 相对于项目根目录，默认复用 App。config 覆盖当前页的 JSON 配置。通用的 miniPages 后追加目标专属的 pages。

单页面使用独立入口。多页面按包生成 `sinex-pages.js`，页面入口按需初始化，React、渲染器和公共依赖共享，每个页面实例拥有独立 Hooks 状态。所有页面共用全局字体样式。各页面保留注册脚本、模板、样式和配置。微信启用分包时，模块丢失或注册脚本与模块版本不一致会显示重新打开首页的入口。单包的注册脚本和模块一起交付。

微信在所有附加页均有独立 `entry` 且位于 `pages/<目录>/…`、目录与首页不同、未指定 tabBar 或分包时，默认按首级目录分包。`mini.wechat.splitPages: false` 保持单包。若有共用 App 的页面，如上方示例，可在 `mini.wechat.pages` 的私有页面上显式设置 `subpackage: 'pages/color'`。显式指定后未分配的页面归主包。分包根不可嵌套或重叠。其他方言保留单包。

`sinex verify wechat --json` 的 `packageBytes` 按 `main` 和分包根统计本地文件字节。用 `mini.wechat.packageBudgets` 对各包单独设限，`maxBytes` 仍限制整个输出目录。厂商实际计量须在对应客户端复核。分包源映射保存在私有发布目录的同名子目录，共享模块在 `sinex-shared` 下。

[色谱示例](../examples/mini-pages/README.md)展示路由、参数与按宿主选择的剪贴板扩展。`.sinex` 和 `dist` 都是可重新生成的目录。将持久修改留在源代码或配置中。

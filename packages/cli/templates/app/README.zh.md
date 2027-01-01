# 开始使用 Sinex

使用 Node.js 22.13 或更高版本。从源码创建的本地版包含两个 vendor 压缩包，请保留它们。首次安装还需从 npm 下载 React 和构建依赖。

```sh
npm install
npm run dev
```

修改 `App.tsx`，浏览器会更新共享组件。应用标识、入口和目标配置在 `sinex.config.ts` 中。使用中文时可在配置里加上 `fontPreset: 'zh-Hans'`，避免使用未包含中文字形的默认字体。新建源文件时，记得把它们列入 tsconfig 的 include。

| 命令                             | 用途                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------- |
| `npm run sinex -- doctor`        | 检查当前电脑的工具链                                                                   |
| `npm run sinex -- verify`        | 临时构建所有小程序，检查包体并模拟页面交互。末尾加目标名可只检查一个平台               |
| `npm run sinex -- probe wechat`  | 生成独立测试页，导入 dist/_probe/wechat 后点击 Run test，检查 setData 回调和页面数据   |
| `npm run build`                  | 类型检查并构建 Web                                                                     |
| `npm run sinex -- dev wechat`    | 监听文件并生成微信页面                                                                 |
| `npm run sinex -- build douyin`  | 生成抖音小程序，可换成 wechat、alipay、baidu、kuaishou                                 |
| `npm run sinex -- sync android`  | 只打包原生端 React 代码、字体与图片                                                    |
| `npm run sinex -- build macos`   | 在本机用 Rust 和 C 工具链构建 Mac 应用，Windows 与 Linux 对应的目标名为 windows、linux |
| `npm run sinex -- build ios`     | 在配备 Rust、Xcode 和 XcodeGen 的 Mac 上构建模拟器应用                                 |
| `npm run sinex -- build android` | 用 Rust、JDK 17、Android SDK 36、NDK、libclang、Gradle 8.14.3 构建 ARM64 调试 APK      |

产物在 `dist/目标名`。移动端 `--release` 生成未签名的设备构建。微信默认 AppID 是占位符，请在环境变量 `SINEX_WECHAT_APPID` 中设置公开测试 ID。不要把密钥写进客户端。

## 组件与平台

若创建时带有 `--react-native`，请额外保留 `vendor/react-native`。这种项目中的 `react-native` 会指向 Sinex 组件子集，包括 View、Text、Pressable、TextInput 和 FlatList。FlatList 需提供 getItemLayout。普通项目可直接从 `sinex/react-native` 选择组件。这里不提供原生模块或完整 Yoga 布局。

- 跨端界面使用 `sinex` 导出的 View、Row、Text、Paragraph、Button、Checkbox、TextInput、Image 与 WindowList。根节点支持滚动。尺寸使用逻辑像素，颜色使用六位或八位十六进制。
- React 状态、Hooks、Context 与无 DOM 依赖的库可以复用。依赖浏览器的部分放在 `.web.tsx` 中。相对导入 `./Card` 会优先选择目标文件，例如 `Card.wechat.tsx`，再尝试 `Card.mini.tsx`，最后查找通用组件。原生平台的公共后缀是 `.native`。
- 在 React 组件中调用 `const runtime = useRuntime()` 获取设备能力。在事件回调里先检查 `runtime.supports('http.request')`，再使用 `runtime.invoke('http.request', { url })`。原生端需在项目配置显式设置 `nativeHttp: true`。小程序还受平台网络域名设置限制。
- 追加小程序页面可设置 `miniPages: [{ path: 'pages/detail/index', entry: 'Detail.tsx' }]`，并从 Detail.tsx 默认导出 React 组件。使用 `runtime.invoke('page.push', { path: '/pages/detail/index', query: { id: '2' } })` 跳转。在详情页用 `usePage().query.id` 读取参数。

这是实验版框架。请在目标设备上验证字体、系统交互、滚动、权限与网络，并为正式发布单独准备签名和平台配置。

## 许可

起步项目默认采用 [MIT 许可](LICENSE)。分发模板或 Sinex 的副本或实质性部分时，请保留版权声明和许可声明。你可以为自己的新增代码选择条款。第三方依赖和字体的许可声明需按各自条款保留。

# 如何阅读原始数据

完整测量方法见[性能与一致性验证](../performance.md)。在源码根目录运行 `npm run report` 会检查样本，生成跨框架性能对照 `dist/sinex-peers.html`、离线截图页 `dist/sinex-screens.html` 和综合报告 `dist/sinex-report.html`。生成过程不会访问设备，也不会改动本目录。

| 目录或文件 | 内容 |
| --- | --- |
| [复杂界面基线](complex/README.md) | 11 条场景的三态判定、原始轨迹、命令、子进程输出和浏览器截图。[验收规程](../complex-ui-gates.md)列出门禁和复跑方式 |
| [框架与原生对照](peers/README.md) | 2026-12-30，Android 上 Sinex、Flutter、React Native 和系统原生的独立发布包。另含微信、抖音原生小程序时序和模板对照 |
| [小程序跨端截图与修复前后](mini-hosts.md) | 微信、抖音、Web、iOS、Android 的配对样本、方法与未覆盖范围 |
| [mini-captures.json](mini-captures.json) 与 [mini-visual.json](mini-visual.json) | 26 张小程序模拟器截图和 3 张修复前截图的 PNG 数据，以及含浏览器、移动原生和修复前画面在内的 61 张截图摘要和量测 |
| [desktop-visual.json](desktop-visual.json) 与 [桌面原图](screens/desktop/) | macOS 五张单独统计的原生窗口截图，包含三组同宽微信对照 |
| [same-width.json](same-width.json) 与 [两张微信补充图](screens/widths/) | 393 × 852 与抖音、402 × 874 与原生 iOS 的同屏幕尺寸对照。对应的抖音和 iOS 图已在主对照中 |
| [mini-resize.json](mini-resize.json) | 3 个示例在 19 种模拟窗口下的布局数据摘要。5 份目标脚本逐个验证，共 285 次变化 |
| [mini-pixels.json](mini-pixels.json) 与 [等尺寸对照](screens/matched/) | 微信和抖音各 9 个状态与同尺寸 Web 的逐像素差异统计，18 张 Web 参考图和对应的差异分布图 |
| [mini-runtime.json](mini-runtime.json)、[mini-scenes.json](mini-scenes.json) 与 [mini-builds.json](mini-builds.json) | 抖音模拟器截图对应的页面数据，15 个新生成的小程序在模拟 API 下回放的结果，以及 6 个已截图项目的文件摘要 |
| [profile](profile/) | 12 月 29 日采集，早于原生系统栏配色修复。原生连续滚动和强制重绘按轮次交替运行，另有固定序列的大幅跳转、移动端投影参数对照、Android 系统时间戳和浏览器局部更新 |
| [uniform](uniform/) | 引入内联投影前，按平台分开运行的旧版本。保留使用缓冲区时 Android 命令总耗时变高的记录 |
| [hosts-active](hosts-active/) | 同一缓冲区实现，多个模拟器同时在线。含 Android 跳转时 140.673 ms 的提交间隔以及系统对照里 130.574 ms 的呈现间隔 |
| [context](context/) | 早期使用 egui 上下文的原生渲染器记录 |
| [screens](screens/) | 界面对照、系统 ListView 对照及色谱小程序投影示例 |
| [projection.json](projection.json) | 同一 Metal 离屏纹理上逐帧交替写入 push constants 和 uniform 的配对数据，单位为纳秒 |
| [android-projection.json](android-projection.json) | 修复 Gradle 增量 APK 空洞前的首轮投影实验。最终同等打包条件的数据在 profile 中 |
| [shape.json](shape.json) | 文字排版缓存与每次重新准备的对照 |
| [parity.json](parity.json) 与 [canvas-parity.json](canvas-parity.json) | 原生、浏览器 DOM、画布的矩形边缘、颜色、可见字形、输入和换行检查 |
| [restyle.json](restyle.json) | 训练日志的两种组件写法在同一 QuickJS 宿主上切换单位，六轮配对，时间单位为微秒 |
| [restyle-views.json](restyle-views.json) 与 [verify-restyle.json](verify-restyle.json) | 五个模拟 Page、两个生产浏览器、一个开发浏览器的节点比较及小程序构建验证 |
| [restyle-parity.json](restyle-parity.json) 与 [训练日志截图](screens/stride/) | 四个宿主在初始、切换单位、筛选后三组画面的实测偏差 |
| [mini-transport.json](mini-transport.json) | 模拟延迟确认的 setData，比较逐次发送和合并待发画面 |
| [wechat-view.json](wechat-view.json)、[restyle-wechat.json](restyle-wechat.json) 与 [mini-pages.json](mini-pages.json) | 三个示例的微信本地编译器产物在浏览器中投影的对照，未测量微信客户端 |
| [artifacts.json](artifacts.json) | 构建输出大小与摘要。应用示例的文件校验清单在导出目录中单独生成 |

原生记录的 `intervalsUs` 单位为微秒，`firstSubmitMs` 为毫秒。Android 系统呈现时刻 `actualNs` 保留原始纳秒值，按相邻时间戳之差换算。两种时钟不能混用。

同一实验的较早记录用于追溯。文件名中的 `final`、`current` 对应当时的版本。请以 profile 目录、离线报告和文档明确引用的对照组为准。模拟器、容器及开发机的测量无法推断手机真机功耗、低端设备表现或其他框架的行业排名。

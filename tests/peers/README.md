# Sinex 跨框架性能复测包

解压后在 `sinex-bench-arm64` 内运行下面的命令。需要 Node.js 22.13 或更高版本。Android 采集还要把 Android SDK 的 `adb` 加入 PATH。无需下载 Flutter、React Native 或 Gradle。源码工程内用 `npm run bench:peers:kit` 在构建四组发布包后生成此目录的压缩包。

## 先核对文件

双击 `sinex-peers.html` 可离线浏览本次记录的图表、逐次点击、截图和边界条件，无需启动服务器。以下命令用来校验和重新统计。

```sh
node verify.mjs
node summary.mjs
node summary.mjs docs/results/peers/confirm/android.json docs/results/peers/confirm/touch.json
```

第一条命令检查本地清单中的每个文件。如果附带 `apk-sources.json`，还会逐一比对 9 个 APK 与原始记录的 SHA-256。第二条命令默认读取随包存档的 Android 模拟器、微信和抖音开发者工具数据。第三条显示独立复测。它们均不会连接设备。附加 `--json` 可输出未舍入的统计结果。存档只代表此前的实验，自己重新构建的 APK 可能与存档不同。

滚动测试的 JSON 中，`withoutRound` 会逐次扣除同一轮的全部四个实现，再合并剩下的帧间隔计算 P99。可据此检查单轮波动对结果的影响。主表保留全部轮次。

## Android 复测

仅在专用、已授权的 ARM64 测试设备上运行。请保持竖屏、前台解锁、固定 60 Hz 和默认字号，关闭会遮挡画面的浮窗。双应用、侧边系统栏、可变刷新率或厂商裁剪系统接口均可能使检查失败。测试要求读取目标进程计数器、SurfaceFlinger 实际呈现列和内存信息。请保留系统权限设置。系统不提供记录时不要拿空值或估算数填补。

- 每项测试会安装、启动并停止自己的 `dev.sinex.peer.*` 测试应用，测试结束后保留安装。使用本地测试签名，切勿作为生产包分发。
- 列表应用会自动滚动。点击应用仅在测试 Activity 有焦点时注入按钮事件和核验截图。测试期间不要操作设备或展示个人信息。每组首轮保留整屏截图，包括系统栏。脚本写入本地 `test-results/peers`。
- 先运行 `adb devices` 核对目标。把下方的序列号替换成这台专用设备对应的值。下方命令不会选择其他设备。首轮用新输出名，多次复测时更换 `--output`。

```sh
export SINEX_ANDROID_DEVICE=YOUR_DEVICE_SERIAL
node android.mjs --device --apks=apks --rounds=12 --keep-screens --output=scroll-01
node touch.mjs --device --apks=apks --rounds=8 --compare-release --keep-screens --output=touch-01
node summary.mjs test-results/peers/scroll-01/android.json test-results/peers/touch-01/touch.json
```

上面的 `--keep-screens` 保留每一轮的终点整屏文件，便于区分系统栏和应用内容的变化。去掉它只保留第一轮整屏图。对外分享前请检查整屏中的信息。

在只读 ARM64 模拟器上复测时改用 `SINEX_ANDROID_EMULATOR`，例如 `emulator-5554`，并去掉两个采集命令的 `--device`。正式复测前可先用以下命令验证环境。预跑不进入正式数据。

```sh
export SINEX_ANDROID_EMULATOR=emulator-5554
node android.mjs --apks=apks --pilot=sinex,nativeview,flutter,reactnative --rounds=1 --output=scroll-pilot
node touch.mjs --apks=apks --pilot=sinex,nativeview,flutter,reactnative --output=touch-pilot
```

列表共 10 万行，每次滚动 330 个位置。统计首次呈现后 0.75 到 5.25 秒内相邻呈现间隔。慢帧阈值为 1.5 个刷新周期。CPU 秒包含启动到停稳的本进程开销，PSS 为停止滚动后读数。首窗时间可能比内容可交互时间早。避免仅凭 FPS 排名。

点击每组每轮先预热 4 次，再分别记录 16 次单格和 16 次全量更新。计时从发出抬起事件之前到下一次按下前目标图层的首帧和末帧。它不能精确定位数字首次改变的一帧。两种 Sinex 实现使用相同的包名，复测时按轮次交换安装顺序。如果只测默认实现，可省略 `--compare-release`。

## 抽查滚动中的内容

此项与计时分开。仅支持独立指定的 Android 16 ARM64 模拟器，1080 × 2424、420 dpi，内容区域从第 142 像素到第 2361 像素之前。使用没有个人数据的实验环境。采集命令会核对四个 APK 的摘要，安装并依次启动它们，确认测试应用在前台后保存带系统栏的整屏 PNG。使用本地 Tesseract 英文模型或相同版本的可执行文件进行 OCR。随包采样使用 5.5.3。

```sh
export SINEX_ANDROID_EMULATOR=emulator-5554
node capture-motion.mjs --apks=apks --output=motion-a
node capture-motion.mjs --apks=apks --output=motion-b --reverse
node motion.mjs test-results/peers/motion-a test-results/peers/motion-b --ocr
node motion.mjs test-results/peers/motion-a test-results/peers/motion-b
```

首次加 `--ocr` 为每个目录生成 `audit.json`，之后加同一选项会复核已有结果。最后一行只读之前的识别文本，对照 PNG 重新检查卡片几何、步数和两列编号，无需 OCR。保留未完成的尝试，另选输出目录重跑。报告的「核对画面和滚动位置」中可拖动查看归档原图，选择正序及反序重跑，另有一次未完成采集的首末图和记录。不同步的抽帧不能用来比较 FPS。

## 手写原生小程序对照

`mini` 目录下的五个项目都可单独导入相应的开发者工具，项目根据本次源码重新生成，没有测试结果回传地址。部分宿主可能要求自己的开发者账号和测试应用 ID。启动后保持前台，等待 Complete，切换原生页和 Sinex 页查看网格。每轮预热 12 次、计时 100 次，6 轮 × 2 种更新量 × 3 条路径共 3,600 个样本。第三条路径直接提交给生成模板，便于区分框架计算和宿主更新。

在支持该接口的调试上下文中，读取 `getCurrentPages().slice(-1)[0].data.result`，将结果内容保存为 JSON 对象，用 `node summary.mjs my-samples.json` 汇总。各个宿主应独立比较。小程序时间从开始更新到 setData 回调，不代表屏幕呈现时间。随包存档仅在微信和抖音开发者工具上计时。

`rows/<宿主>` 是另一套同页复测。第三条路径运行完整的 Sinex React 渲染，改用按顺序直接绑定节点的可选模板。结束后可切换 rows 与原生网格。用下面的命令重算存档，两批微信和两批抖音的结果分开显示。

```sh
node summary.mjs docs/results/peers/probes/wx-7.json docs/results/peers/probes/wx-8.json
node summary.mjs docs/results/peers/probes/dy-1.json docs/results/peers/probes/dy-2.json
node summary.mjs docs/results/peers/probes/wechat-list-1.json docs/results/peers/probes/wechat-list-2.json
node summary.mjs docs/results/peers/probes/douyin-list-1.json docs/results/peers/probes/douyin-list-2.json
node summary.mjs docs/results/peers/probes/wechat-template-1.json docs/results/peers/probes/wechat-template-2.json
node summary.mjs docs/results/peers/probes/douyin-template-1.json docs/results/peers/probes/douyin-template-2.json
node summary.mjs docs/results/peers/probes/pace.json
```

最后一条仅汇总滚动调度实验，该实验的 APK 未放入复测包。

`list/<宿主>` 在十万行虚拟列表上比较手写原生、默认 Sinex 和可选 rows。导入后保持前台，等待 Complete。每个组合预热 8 次、计时 50 次，6 轮共 1,800 个样本。每次前进 12 行或跳转 1,212 行，分别更新 12 行或全部 28 行。计时后切换手写原生和 Sinex，可核对第 70,297 至 70,304 行。用上面相同的方式保存当前页的 `data.result`。每条样本的第四项是以逻辑像素计的裁剪位置。结果衡量窗口更新到回调的延迟，不能据此推算手指滑动的帧率。

`template/<宿主>` 使用相同的列表、采样次数和滚动位置。第三条路径使用 Sinex 的 `rowTemplate: ['view', 'text', 'text']`，生成静态的卡片和两列文字。完成后可以切换原生和行模板，核对相同的 8 条记录。报告使用每一批自己的原生对照，避免把开发者工具负载变化当成优化收益。

## 两个独立项目的体积

`grid/<宿主>/native` 与 `grid/<宿主>/sinex` 可分开导入。两份页面使用相同的字体和按钮。先点 Update 1，再点 Update 24，首格应为 0002，第二格应为 0201。这些独立页面没有测试计时和上传逻辑。文件字节数与摘要在 `grid/sizes.json`。统计包括 JS、模板、样式、应用和页面配置、字体许可，排除开发工具的项目配置。这些是编译前交给开发工具的文件体积。

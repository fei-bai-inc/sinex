# 性能与一致性验证

## 2026-12-30 框架与宿主原生对照

查看[四组 Android 发布包与两种小程序的对照记录](results/peers/README.md)。滚动测试使用相同的 100,000 行虚拟列表、行高、字体、步长和终点。点击测试在四个独立的数字网格应用上运行。小程序测试在微信和抖音各自的开发者工具里，比较手写原生和 Sinex。

| 同一台 60 Hz Android 模拟器 | 各轮 P95 的中位数 | 合并所有间隔的 P99 | 慢帧比例 | 进程 CPU 时间 |  停稳 PSS |
| --------------------------- | ----------------: | -----------------: | -------: | ------------: | --------: |
| Sinex                       |          17.68 ms |           49.43 ms |    2.72% |        1.69 s | 36.92 MiB |
| Flutter                     |          19.10 ms |           55.27 ms |    4.18% |        1.43 s | 66.57 MiB |
| React Native                |          19.43 ms |           34.86 ms |    2.25% |        1.48 s | 75.81 MiB |
| 系统 ListView               |          19.69 ms |           36.89 ms |    4.23% |        0.72 s | 20.35 MiB |

四组各 12 轮。慢帧指测量窗口内超过 1.5 个刷新周期的呈现间隔。CPU 包含启动、330 步滚动和停稳，PSS 是停稳后的快照。每组都出现过明显波动。单项优势不能外推到其他任务或硬件。

用同一批 APK 独立做[滚动途中抽查](results/peers/README.md#滚动途中有没有空行或错位)。正序、反序重跑共 93 张途中截图，1,418 张完整卡片的文字与编号均匹配，边缘最大误差 0.5 个物理像素。另一次 RN 自动滚动未启动，保留了首屏和 60 次采样记录。这些视觉样本与帧耗时分开，无法证明每一帧的显示都正确。

点击更新 24 个数字，按发出抬手事件到下次按下前最后一个呈现时间戳计算，Sinex、Flutter、React Native、Android Views 的 P50 依次为 20.91、29.54、44.85、30.33 ms。Sinex 在 8 轮新旧版同轮比较中，末帧中位数都更低，但 P95 为 62.10 ms，高于 Flutter 的 41.31 ms。原生有一轮恰逢整台主机 CPU 占用 98.52%，不宜用这批结果给真机排名。[逐次点击数据](results/peers/touch.json)包含每次校验、对应图层、抬手和按下时间。屏幕首次显示新文字的精确时刻未知。

小程序在每次更新开始和进入 `setData` 回调时读时钟，确认 24 个字段再继续。每个组合 600 次。更新 1 / 24 格时，微信的 Sinex P95 为 3.10 / 3.50 ms，手写原生为 1.40 / 1.70 ms。抖音的 Sinex P95 为 0.60 / 1.30 ms，手写原生为 0.50 / 0.90 ms。回调和屏幕呈现是两个不同的测量终点。

结构稳定的微信页面可按目标试用 `dataFormat: 'rows'`。两次同页复测中，改 1 格的中位数分别从 2.1、2.2 ms 降至 1.3、1.4 ms。抖音的网格没有测到同样收益。详见[同页复测与补丁体积](results/peers/README.md#完整模板的同页复测)。

[十万行列表](results/peers/README.md#十万行列表在小程序里换一批内容要多久)在两个开发者工具各测两批，共 7,200 个样本。每次前进 12 行时，微信默认 Sinex 的回调 P95 为 10.5、11.3 ms，手写原生为 2.6、3.0 ms。抖音分别为 11.9、13.0 ms 和 3.8、4.8 ms。rows 在前进 12 行时更快，跳转并替换 28 行时 P95 更高，传输量也更大。真实页面需根据滚动方式复测。这个实验没有测触控或屏幕帧率。

又做了四批[行模板对照](results/peers/README.md#重复样式的行模板)，共 7,200 个独立样本。第二批每次前进 12 行时，微信原生、默认、行模板的 P95 分别为 3.30、12.60、5.00 ms，抖音为 3.90、14.10、8.60 ms。对默认模板的降幅分别为 60% 和 39%。换掉 28 行时降幅缩小至 23% 和 13%。该优化仅用于满足样式和内容约束的重复行，需要[显式配置](targets.md)。两次采集期间电脑负载均很高，数据只用于同批对照。

运行 `npm run report` 生成离线对照报告 `dist/sinex-peers.html`。对照报告与以下早期内部基线分开保存，不能混合样本。

## 早期基线与回归验证

2026-12-29 UTC 的测试集中在三件事。滚动时要交给 React 多少工作，优化有没有引入错行或视觉偏移，在系统原生列表面前有什么实际代价。跨平台排名还需要可复现的真机横向评测。

2026-12-30 调整了原生安全区绘制，移除了额外的白色网格。以下各节中的帧耗时是 12 月 29 日采集的历史基线。变更后重新执行了 GPU 回读、原生界面测试和[跨端截图检查](results/mini-hosts.md)。

在仓库根目录运行 `npm run report`。用浏览器打开 `dist/sinex-screens.html` 可直接核对小程序、Web 与原生画面。综合报告 `dist/sinex-report.html` 还内嵌[三批原始帧时间](results/README.md)，可切换环境、平台、轮次和滚动方式，拖动或用方向键逐帧检查。两份文件都可离线使用。安装 Chromium 与 WebKit 后运行 `npm run test:report` 检查报告本身。

[统计与原始样本校验](../scripts/report/build.mjs)会从[当前采样目录](results/profile/)重算分位数，验证各轮总耗时、覆盖计数以及 Android 的系统时间戳。帧间隔分位数取升序数组的第 `ceil(p × n)` 项。原生无窗口探针直接记录各轮统计，使用从零开始的下标 `floor(p × n)`。报告使用随仓库保存的数据，日常测试写入 `test-results/`，不会悄悄改写历史记录。下文标明的早期实验和目录外同名旧结果仅用于追溯。

## Android 系统呈现与原生对照

[对照脚本](../scripts/bench-android.mjs)在同一个 Android 16 ARM64 模拟器中交替运行两个 Activity。一个为 Sinex Studio，另一个用[系统 ListView](../tests/native/ListActivity.java)及可回收的行视图。它们在同一个调试签名 APK 里，Rust 为 release，JS 为生产模式。模拟器以 Vulkan 使用宿主 M2 Max，刷新周期约 16.67 ms。

两边各有 100,000 行，每行高 52 个逻辑像素，卡片高 50，显示相同的两段文字和 Manrope 字体。Sinex 随交换链垂直同步，ListView 由 Choreographer 推进，各滚动 330 步。检查结束状态时，[Sinex](results/screens/Sinex.png) 和 [ListView](results/screens/ListView.png) 画面中 15 张完整卡片的[上下边缘](results/profile/android-geometry.json)在物理像素上全部对齐。卡片的圆角、字形和合成方式仍可能不同。

| 每组 5 轮，共 600 个有效间隔 |       P50 |       P95 |       P99 |      最长 | 超过 25 ms | 滚动后 PSS 中位数 |
| ---------------------------- | --------: | --------: | --------: | --------: | ---------: | ----------------: |
| Sinex                        | 16.672 ms | 17.896 ms | 23.001 ms | 53.911 ms |          4 |         50.72 MiB |
| ListView                     | 16.659 ms | 19.243 ms | 23.237 ms | 24.607 ms |          0 |         32.00 MiB |

- 每轮结束后从目标图层的 `dumpsys SurfaceFlinger --latency` 环形记录取最后 121 个有效呈现时间，计算 120 个相邻间隔。使用 [Android FrameTracker 的实际呈现列](https://android.googlesource.com/platform/frameworks/native/+/refs/heads/main/services/surfaceflinger/FrameTracker.cpp)，保留[纳秒时间戳与全部派生间隔](results/profile/android-frames.json)。这些样本只覆盖滚动尾段，无法排除前段卡顿。
- 每轮滚动结束后采一次 [dumpsys meminfo](https://developer.android.com/tools/dumpsys) 的总 PSS。PSS 按比例计入共享内存。本轮 Sinex 的 P95 较低，但出现 4 个超过 25 ms 的间隔，PSS 中位数高出 18.72 MiB。PSS 快照不能代表峰值，也不能将两组差额全部归因于单一组件。
- 在 App Summary 中，差额最大的两项是 Native Heap 和 Code。原生堆中位数为 20.64 / 9.31 MiB，代码为 7.09 / 0.66 MiB。模拟器未单列有效的 Graphics 占用。离线报告中可以展开查看各分项。各项独立取中位数，不能相加还原总量中位数。
- [缓冲区基线](results/uniform/android-frames.json)中，P95 分别为 17.618 和 19.244 ms，超过 25 ms 的间隔各有 0 和 5 个。在[该版本的多模拟器测试](results/hosts-active/android-frames.json)中，P95 分别为 19.167 和 19.399 ms。Sinex 的 P99 为 26.786 ms，超过 25 ms 的间隔有 10 个，最长 130.574 ms。ListView 的 P99 为 21.509 ms，没有超过 25 ms 的间隔。两次尾部表现并不一致。测试没有严格控制主机调度、后台负载和温度，不能由此确定卡顿原因。
- 两种实现使用不同的帧调度和绘制路径，单项测试不代表完整应用的优劣。判断滚动是否流畅时要同时看长尾、慢帧次数和系统呈现间隔。

## 原生提交与网格复用

同一台 Apple M2 Max，macOS 窗口为 960 × 760 @2×，iPhone 17 模拟器为 iOS 26.5、402 × 778 @3×，Android 16 模拟器为 411 × 845 @2.625×。前两者使用 Metal。下表每格的两项依次为**网格复用 / 强制逐帧重绘**。各测 6 轮，每轮交换两种模式的先后顺序。预热 30 帧，每步滚动 32 个逻辑像素，记录每轮 300 个相邻提交间隔。每种模式的网格上传和命令耗时均为 1,800 帧之和。

| 系统与复用样本                                 |           间隔 P95 | 超过 25 ms |            网格上传 |                 命令耗时 | 重绘样本                                         |
| ---------------------------------------------- | -----------------: | ---------: | ------------------: | -----------------------: | ------------------------------------------------ |
| [macOS](results/profile/macos.json)            |   9.152 / 9.070 ms |      0 / 0 | 13.832 / 122.266 MB |     211.746 / 579.239 ms | [逐帧重绘](results/profile/macos-repaint.json)   |
| [Android 模拟器](results/profile/android.json) | 18.554 / 18.584 ms |    26 / 11 | 14.897 / 135.549 MB | 1,028.034 / 1,622.131 ms | [逐帧重绘](results/profile/android-repaint.json) |
| [iOS 模拟器](results/profile/ios.json)         | 17.146 / 17.332 ms |      0 / 0 | 14.008 / 125.102 MB |   528.521 / 1,673.936 ms | [逐帧重绘](results/profile/ios-repaint.json)     |

三个目标每轮 300 帧均有 285 帧复用网格，React 提交 15 次。macOS、Android、iOS 的网格上传分别减少 88.7%、89.0%、88.8%，命令总耗时分别减少 63.4%、36.6%、68.4%。逐轮比较时，macOS 有 5 轮命令耗时较低，移动端各有 6 轮。

**这些数字只表示上传和命令处理工作量的变化。** macOS 两组 1,800 个间隔的总时长为 15.000 和 14.997 秒，均受垂直同步限制。两组分别有 924 和 921 个间隔超过 8.333 ms。复用组间隔 P95 略高，无法保证每一帧都满足 120 Hz 的预算。

Android 在复用时也有代价。P99 从 23.475 ms 升至 27.940 ms，最长间隔从 68.461 ms 升至 106.965 ms。此前的[缓冲区版本交替对照](results/uniform/android-pairs.json)还有 5 轮复用比重绘慢，命令总耗时为 1,891.397 和 1,572.429 ms。下面单独比较传递投影参数的两种方法。

- `interval` 从上次 present 返回计到本次 present 返回，包含等候垂直同步。与上节系统呈现的时钟、样本集合不同。
- `draw` 包含获取交换链纹理、绘制和提交。`commands` 从拿到纹理到 GPU 队列提交返回。两者都没有测量 GPU 完成时间或输入到屏幕发光的延迟。
- `mesh_bytes` 只计算新上传的顶点与索引字节，不含投影常量、字形和图片。MB 为 1,000,000 字节。
- [逐帧检查](../packages/cli/native/src/profile.rs)覆盖预热与采样。脚本检查每条完全可见的记录是否同时存在标题和编号。连续滚动中三端复用组共检查 176,424 个字段，缺失 0 个。对照组检查相同数量的字段，缺失也为 0 个。该检查关注提交给绘制器的场景，不能发现所有合成、显示或输入异常。

### 大幅跳转

每 12 帧跳转一次，在纵坐标 5,196,000、8、2,600,000、52,000 和 4,900,000 之间循环，其余步骤保持连续滚动。每端 3 轮，单独提取 75 个跳转间隔。每一轮有 30 次 React 场景提交，270 帧复用网格。下表是 75 次跳转中各段的 P95，独立的分位数不可直接相加。

| 目标                                                 | 请求到工作线程准备完成 | 交付和应用 | 跳转帧间隔 | 超过 25 ms | 缺失字段 |
| ---------------------------------------------------- | ---------------------: | ---------: | ---------: | ---------: | -------: |
| [macOS](results/profile/macos-jumps.json)            |              10.791 ms |   0.077 ms |  12.149 ms |          0 |        0 |
| [Android 模拟器](results/profile/android-jumps.json) |               4.994 ms |   0.148 ms |  19.029 ms |          0 |        0 |
| [iOS 模拟器](results/profile/ios-jumps.json)         |              13.083 ms |   0.117 ms |  17.751 ms |          0 |        0 |

Android 大幅跳转负载的 900 个间隔中有 2 个超过 25 ms，最长 50.528 ms，都出现在非跳转帧。macOS 第一轮的工作线程准备时间最长为 12.817 ms，后两轮最长分别为 3.662 和 3.657 ms。[多模拟器基线的 Android 第二轮](results/hosts-active/android-jumps.json)整体 P95 为 47.164 ms，300 个间隔中有 45 个超过 25 ms。25 个跳转帧中有 8 个超过 25 ms，工作线程准备时间 P95 为 33.697 ms。报告可按帧查看各批样本。

[加入覆盖区间之前](results/macos-jumps-before.json)，macOS 三轮分别出现 710、1,266、790 个缺失字段。现在 SX03 传递完整可见范围，极远跳转时保留前一张画面，等待对应的行准备好再提交。延迟会体现在上面的间隔中。iOS 的[早期样本](results/ios-final-jumps.json)有 18 个跳转间隔超过 25 ms。之后减少固定行高列表的预取量，并只在处理交互时临时提高工作线程优先级。[较长的预实验](results/ios-interaction-jumps.json)仍有一次超时。当前样本未超时无法排除长尾。

### 16 字节投影参数

两组均复用网格。使用 push constants 时将 16 字节内联到绘制命令中，使用 uniform 时将这组参数写入缓冲区。每轮交换两种构建的顺序，分别预热 30 帧，测量 300 帧。下表合并 6 轮，每格依次为**内联 / 缓冲区**。

| 目标                                                      |           每帧命令均值 |           间隔 P95 | 超过 25 ms | 内联命令较快的轮数 | 逐对耗时降幅中位数 |
| --------------------------------------------------------- | ---------------------: | -----------------: | ---------: | -----------------: | -----------------: |
| [Android 模拟器](results/profile/android-projection.json) | 578.911 / 1,073.401 µs | 18.281 / 18.746 ms |    24 / 35 |              5 / 6 |              23.7% |
| [iOS 模拟器](results/profile/ios-projection.json)         |   335.677 / 712.468 µs | 17.322 / 17.258 ms |      0 / 0 |              6 / 6 |              51.8% |

逐轮以 1 减去内联耗时与缓冲区耗时之比，取六个结果中间两项的平均值。Android 第三轮缓冲区命令总耗时达 839.567 ms，第五轮内联慢了 25.4%。直接比较六轮的命令总耗时得到的 46.1% 降幅受异常轮次影响较大。[早期对照](results/android-projection.json)也曾出现内联组的 P95 间隔较高。本轮 iOS 的命令耗时下降，间隔 P95 也略高。

另用 `npm run bench:projection` 在 M2 Max 上向同一块 640 × 576 Metal 离屏纹理提交相同位移，比例为 2.625。每一对交替先后顺序，计时外等待 GPU 完成。每种方式 [1,800 次](results/projection.json)均命中缓存且不上传新网格。内联与缓冲区的中位数分别为 17.875 和 36.333 µs，P95 为 24.042 和 52.167 µs。只计绘制编码及提交，不包含显示器同步与等待 GPU 空闲的时间。

### 启动与局部更新

macOS 以独立进程运行生产构建，各项负载分开计时。下表列出六轮复用组的结果，单位为毫秒。

| 指标                         | 第 1 轮 | 第 2 轮 | 第 3 轮 | 第 4 轮 | 第 5 轮 | 第 6 轮 |
| ---------------------------- | ------: | ------: | ------: | ------: | ------: | ------: |
| 工作线程启动到首个场景       |  15.127 |  14.701 |  14.385 |  14.242 |  15.010 |  14.811 |
| 2,000 次局部按压更新 P95     |   0.181 |   0.184 |   0.190 |   0.250 |   0.361 |   0.193 |
| 250 次强制换块 P95           |   1.868 |   1.831 |   1.832 |   1.803 |   1.950 |   1.852 |
| 宿主 run 到首次 present 返回 | 103.710 |  92.161 |  93.493 |  98.695 |  94.826 |  91.220 |

`--probe` 以 390 × 844 @3× 运行嵌入式 QuickJS，逐次发送加一事件，等到 Rust 场景更新完毕。每次只改变一个绘制节点。时间包括线程调度、React、布局、编码和解码。`--probe-window` 每次跳过 12 行，强制更换一块。250 次共变更 9,000 个绘制节点，峰值保留 123 个。两项均不测量屏幕。

首次提交计时排除了创建进程、程序加载和部分平台初始化，异步图片可能稍后绘制。缓存状态不受控，不能用该数据保证冷启动时间。Linux 的 [Xvfb 滚动](results/linux-xvfb.json)、[重绘](results/linux-xvfb-repaint.json)和[跳转](results/linux-xvfb-jumps.json)使用容器内的软件渲染，仅用于验证行为。Windows 本轮只完成交叉构建和产物检查。

### 原生文字排版

运行 `npm run bench:text`。在 Apple M2 Max 上，用 Rust release 和简体中文预设，比较每次重新解析字体并建立排版方案的参考路径，以及使用有界缓存的生产路径。每条路径每轮先预热 100 条，计时 5,000 条不同编号的短文本，交替顺序跑 6 轮。表中数字取[每轮均摊耗时](results/shape.json)的中位数，即排好序的中间两项的平均值，单位为微秒。

| 排版内容        | 每次准备 |  复用 |  下降 |
| --------------- | -------: | ----: | ----: |
| Record 加编号   |    9.832 | 2.828 | 71.2% |
| 记录 No. 加编号 |   10.323 | 3.218 | 68.8% |

基准包括字符分段、字形与位置计算，排除了字形栅格化、GPU 上传和 React。对应[回归测试](../packages/cli/native/src/text/shape.rs)逐项比较字形编号、位置、文本簇索引、光标边界和行宽。两条路径在同一字体缺字时也可能得到相同结果，不能据此推断覆盖所有语种。

## 跨端画面

### 开发者工具模拟器与五端对照

[微信、抖音开发者工具截图](results/mini-hosts.md)各 13 张。另有 Chromium、iOS、Android 各 10 张对应状态。两个小程序模拟器的 116 个抽样矩形相对响应式规格最大边缘偏差约 0.24 逻辑像素，86 处文字与图标最大边界偏差 1.67 逻辑像素。该方法使用相邻颜色中点估算边缘。五端的窗口宽度、系统导航栏和键盘不同，见[完整截图](results/screens/hosts-full.png)及[应用内容对齐视图](results/screens/hosts-zh.png)。

另补拍微信 iPhone 16、iPhone 17 两张中文首页，与相同逻辑屏幕尺寸的抖音和原生 iOS 分别对照。每组直接比较 6 个矩形和 7 处文字与图标，[最大边缘差](results/screens/hosts-equal.png)分别是 0.612 和 0.651 个逻辑像素。该组单独统计，保留缩放取整、压缩和文字抗锯齿的影响。

`npm run test:mini:visual` 对保存的截图重新量测，`npm run test:mini:scenes` 重新生成五个目标的页面脚本，在统一的模拟 API 环境复验[抖音采集时的页面数据](results/mini-runtime.json)，并在 19 种[模拟窗口](results/mini-resize.json)中测试尺寸切换。两项均不会自动启动厂商客户端。

### 原生、浏览器 DOM 与 Canvas

[截图检查](../scripts/parity.mjs)按设备的安全区确定坐标原点。iPhone 17 顶部为 186 个物理像素，Pixel 9a 为 142 个物理像素。其他模拟器使用 `IOS_TOP_PX` 或 `ANDROID_TOP_PX` 提供实测顶部偏移，并设置对应的 `IOS_DPR` 或 `ANDROID_DPR`。iOS 与 Android 使用系统截屏，Web 用 Chromium 和 WebKit。[24 张截图](results/screens/)覆盖英文、简体中文、输入中和三行段落，按设备比例换算成逻辑像素。下表合并[原生与 DOM 的 16 张截图](results/parity.json)和[两种浏览器画布的 8 张截图](results/canvas-parity.json)。

| 抽查项                         |      允许偏差 |   实际最大偏差 |
| ------------------------------ | ------------: | -------------: |
| 计数卡、按钮、任务卡等矩形边缘 | 1.01 逻辑像素 | 0.667 逻辑像素 |
| 纯色填充的单通道值             |       2 / 255 |        0 / 255 |
| 文字和图标可见边界             | 2.01 逻辑像素 | 1.143 逻辑像素 |
| 三行段落的可见边界             | 2.01 逻辑像素 |     1 逻辑像素 |

这项检查还会核对文字的墨迹面积、输入内容和移动端光标。仅看原生与 DOM，矩形最大偏差为 0.476 逻辑像素。画布需要显式将两种字重绑定至同一中文字体资源，以免宿主合成粗体改变文字宽度。两种浏览器画布的文字、图标边界及三行段落最大偏差均为 1 逻辑像素。测试没有要求不同设备的整屏截图完全相同。系统的字体栅格化、圆角和输入法面板仍可能不同。

Linux Chromium 默认的字体微调会把字形前进宽度取整，误差在长行上累积。例如 `Entry for the mobile and desktop layout` 在 15px Manrope 下的共享排版宽度为 269.16 逻辑像素，Ubuntu 24.04 上 Chromium 145 的默认 DOM 和 Canvas 宽度均为 273。Web 节点及支持 `textRendering` 的 Canvas 上下文使用 `geometricPrecision` 保留小数精度，同一行分别测得 269.172 和 269.158。运行 `npm run test:e2e` 生成截图，再运行 `npm run test:parity -- --web` 与 `npm run test:parity -- --canvas` 检查文字边界。

在原生 GPU 上，`npm run test:gpu` 用 640 × 576 物理像素的 Metal 离屏纹理，比较 1、2、2.625、3 倍比例及超过五百万逻辑像素的列表坐标。[128 组读回](results/gpu-readback.json)中，使用相同缓存策略的 push constants 与 uniform 结果逐字节相同。再把启用缓存的路径和强制逐帧重绘比较，47,185,920 个像素中有 893 个不同，最大单通道偏差为 1 / 255。128 帧里有 76 帧实际复用了网格。另有[单通道与 RGBA 字形对照](results/glyph-format.json)，16 对读回共比较 23,592,960 字节，差异为 0。

## 第三方组件与列表更新

[训练日志](../examples/restyle/README.md)通过 [React Native 组件适配](react-native.md)复用 Shopify Restyle 2.4.5。比较[整行重渲染与段落换行](../tests/bench/stride.tsx)和[只订阅单位变化的单行标签](../examples/restyle/src/App.tsx)。两组使用同一份主题、数据、适配层和原生程序。测试同时改变订阅范围与单行排版，无法把收益完全归给其中一项。

[六轮配对](results/restyle.json)在 macOS M2 Max 上交替运行。每轮每组 200 次公里与英里切换。下表的每一列时间都是六个单轮分位数的中位数。视口为 390 × 844 @3×，计时起点是向 QuickJS 线程发送按压，终点是 Rust 应用增量场景，未包含 GPU 和屏幕呈现。右侧节点数来自独立的无界面回放。

| 写法         |       P50 |       P95 |       P99 | 重新测量 | 变更 | 保留 |
| ------------ | --------: | --------: | --------: | -------: | ---: | ---: |
| 整行更新     | 10.459 ms | 11.960 ms | 15.740 ms |      193 |   38 |  210 |
| 距离标签订阅 |  1.814 ms |  1.881 ms |  2.094 ms |        0 |   38 |  210 |

- [无界面回放](../tests/support/stride.mjs)在三种宽度下检查 18 个状态。去除分配的节点编号后，两版 3,003 个节点的字段与顺序、各次内容高度一致。
- [脚本和浏览器对照](results/restyle-views.json)运行首屏、切换、筛选、空结果、清空、平板、窄屏和滚动到底八个状态。五种模拟 Page、两个生产浏览器和 Chromium 开发版共 64 次采样。以模拟微信为参考，其余 56 组共比较 9,807 个节点。文字和占位符一致，内联坐标与尺寸最大偏差约 0.000375 逻辑像素，包含浏览器 CSS 数值序列化的舍入。
- [12 张截图](results/screens/stride/)来自 Chromium、WebKit、iOS 模拟器和 Android 模拟器的初始、切换单位和筛选状态。[实测](results/restyle-parity.json)每张图 11 个矩形和 4 个文字区域。矩形边缘相对布局的最大偏差为 0.5 逻辑像素，填充色采样最大偏差 0 / 255，文字可见边界相对 Chromium 最大偏差 0.833 逻辑像素。

## 小程序的模板与传输量

微信工具提供的 WCC 和 WCSC 在本机编译模板与样式。测试在受控环境运行页面脚本，用模拟的宿主 API 捕获 setData。下表为 JSON 编码后的 UTF-8 字节数，未测量宿主序列化、通信和视图更新时间。

| 步骤           | [早期对象格式与窗口策略](results/wechat-before.json) | [当前索引格式与窗口策略](results/wechat.json) |
| -------------- | ---------------------------------------------------: | --------------------------------------------: |
| 首次挂载       |                                                6,355 |                                         4,650 |
| 计数加一       |                                                   21 |                                            19 |
| 打开十万行列表 |                                               24,685 |                                         6,075 |
| 连续换块平均   |                                                7,720 |                                         2,561 |
| 连续换块最大值 |                                                7,766 |                                         2,599 |
| 跳到末尾       |                                               18,356 |                                         4,149 |
| 26 次更新合计  |                                              178,464 |                                        59,093 |

两版之间同时改过样式复用、字段编码、虚拟窗口和示例功能，合计下降 66.9% 反映整体变动。当前单页 JS 文件为 210,592 字节，另有字体样式和资源。[Studio 的五个构建](results/verify-studio.json)保留整套中文预设，允许自由输入。上表的模拟窗口不带底部避让量，未计入启用时的安全区字段。

[色谱多页面](results/mini-pages.json)的共享脚本为 179,079 字节，两页各有一个 73 字节的注册入口。此应用文案固定，启用 `miniFontSubset` 后，公共字体样式表从 [1,370,076 字节](results/mini-pages-full.json) 缩小到 87,776 字节。微信输出目录从 [1,562,192](results/verify-pages-full.json) 减到 [279,892 字节](results/verify-pages.json)，少了 82.1%。按未压缩文件计算，不能直接推断下载时间。

使用编译后的微信模板，在 Chromium 与 WebKit 分别投影首页、深色筛选、复制反馈和全部 12 个详情页。每个引擎比较字库裁剪前后的 15 对画面。39,499,200 个像素没有差异。此结果仅覆盖所测文案，服务端数据与用户输入可能需要其他字形。

使用[投影测试](../scripts/test-wechat-view.mjs)将已编译的模板树和样式放到与 Web 入口相同尺寸的浏览器视口，比较属性、形状、文字和颜色。Chromium 与 WebKit 在三组宽度与缩放下共 [42 组对照](results/wechat-view.json)，1,858 个节点无属性不一致，72,005,220 个比较像素的最大单通道差异为 0 / 255。早期的[输入框字体偏差](results/wechat-view-before.json)也保留在仓库中。

训练日志复用同一投影测试，在两种浏览器、三种视口下对比首屏、切换单位、筛选、空结果、清空和滚动到底。[36 组对照](results/restyle-wechat.json)包含 5,826 个节点，未发现布局和样式差异，61,718,760 个像素的最大单通道差异为 1 / 255。[五套小程序构建](results/verify-restyle.json)记录了包体与参考页交互。

上述投影未经过微信客户端合成器。两组测试每次都会把各状态的 Web 与 WCC 配对 PNG 写入 `test-results/wechat-view/` 和 `test-results/restyle-wechat/`。另行采集的微信和抖音开发者工具画面见[宿主截图记录](results/mini-hosts.md)。快手、百度和支付宝只有构建、模板和模拟运行检查。没有小程序真机测试结果。

### 小程序视图回调积压

在 `npm run bench:mini` 中，用两套生产构建的 Studio 页面重放相同的操作。模拟宿主将每次 `setData` 立即序列化，等一组操作完成，再开始处理补丁和回调。两种模式在每组结束时检查完整的有序节点、样式、语义和高度。测试 1、2、4、8 次一组，共 [360 组](results/mini-transport.json)界面相同。

| 一组 8 次     |  逐次发送 | 合并待发画面 | 单次最大字节数变化 |
| ------------- | --------: | -----------: | -----------------: |
| 128 次计数    |   2,580 B |        644 B |            21 → 21 |
| 64 次列表换块 | 167,168 B |     74,247 B |      2,636 → 6,728 |

两种场景中，等待确认的补丁峰值从 8 变成 1。点击仍执行 128 次。1 或 2 次一组时，两种模式的总传输量相同。测试排除了初次加载和打开列表。不保证实际宿主按相同频率确认，也没有测量事件到呈现的延时。设置条件和失败行为见[接入说明](architecture.md#限制积压的画面)。

### 在小程序宿主中测量回调

运行 `npm run sinex -- probe wechat`，或把 wechat 替换为任何已配置的小程序目标。将 `examples/studio/dist/_probe/wechat` 导入对应开发者工具，并按目标平台设置有效的项目 ID。独立应用的路径为 `dist/_probe/wechat`。它沿用平台方言、project 字段和 dataFormat。测试页使用独立入口和默认字体，不加载业务页面、应用权限声明、设备扩展或应用资源。

1. 查看[测试页初始画面](results/screens/probe.png)，点击 Run test。保持前台和方向不变。测试会先修改一个数字，再同时修改 24 个，使用同一套组件、布局和小程序增量适配器。
2. 每组预热 12 次，再记录 100 次。整个测试用 direct 模式。一次只发一个补丁，每次回调后从页面 data 重读 24 个值与顺序，之后才发下一次。切到后台、改变视口、数据不符、回调抛错或 3 秒未确认都会中断。卸载会释放定时器并忽略迟到的回调。失败的轮次不会产生成功记录。
3. 从本机控制台复制以 `SINEX_PROBE` 开头的完整 JSON 记录。打开离线报告，展开“小程序等待回调时”下的“比较自己的小程序测试结果”，每行粘贴一条，可比较 32 轮。数据仅在当前页面处理。建议另行记下设备、系统、客户端、基础库版本和运行方式，开发者工具与真机分开比较。

React 列从调用渲染前计时到调用 setData 前，包含 React、布局和补丁生成。setData 列从调用前计时到回调入口。总耗时先逐次相加再计算分位数。每列单独按升序取第 `ceil(p × 100)` 项，各列分位数不能直接相加。补丁只改变 ASCII 数字，JSON 长度在计时结束后计算，未包含宿主封装。优先使用 performance.now，回退至 Date.now 时，短操作可能记录为 0 ms。

该方法只能测到逻辑层收到回调的时刻。页面 data 一致并不证明像素已经显示，也不能保证所有负载下回调都可靠。这里没有填入任何小程序真机数值。[模拟时钟测试](../tests/device-probe.test.mjs)覆盖五个目标和一个自定义方言、同步和重复回调、超时、数据丢失和生命周期中断。`npm run test:probe` 还会在本机编译微信模板，通过浏览器检查三种宽度下的初始、运行、完成和超时四个状态。

## 浏览器局部更新

[同一计数负载](../tests/bench/browser.tsx)使用生产模式 React。React DOM 通过 flushSync 提交，sinex/web 同步处理按压。计数器之外保留 1,000 个固定兄弟节点。每次挂载先预热 5 批，再记录 25 批，每批合成点击 500 次。顺序为 Sinex、React DOM、React DOM、Sinex。每种组合共记录 25,000 次。下表是 [50 个批次平均用时的 P95](results/profile/web.json)，单位为微秒。

| 浏览器       | 更新后同步读取布局 | React DOM | sinex/web |
| ------------ | ------------------ | --------: | --------: |
| Chromium 145 | 否                 |      11.8 |      10.8 |
| Chromium 145 | 是                 |      27.8 |      29.4 |
| WebKit 26.0  | 否                 |        12 |        10 |
| WebKit 26.0  | 是                 |        26 |        28 |

同步读取布局时，Sinex 在两个浏览器中都略慢。该负载排除了真实用户输入、网络、动画和屏幕合成，不适合推断整个应用的延迟。

## 在本地复现

先运行 `npm ci`。原生、移动和小程序的 SDK 要求见[各端工具链](targets.md)。

```sh
npm run check
npm test
npm run test:pack
npm run test:pack -- --react-native
npm run test:rust
npm run test:gpu
npm run bench:text
npm run bench:projection
npm run bench -- --headless
npm run bench:restyle -- --no-build
npm run bench -- --compare --runs=6
npm run bench -- --jumps --runs=3
```

- `test:pack` 在临时项目安装 SDK 和 CLI 的真实 npm 包，检查类型并构建 Web、微信和 Android 载荷。加 `-- --native` 还会编译和执行本机桌面应用。
- `test:rust` 需要 rustfmt 与 Clippy。GPU 测试需要图形设备。桌面 benchmark 除 `--headless` 外会短暂打开窗口。桌面 `--compare` 每轮交替两组的先后顺序。可用 `--no-build` 重用同一个本机产物。
- `npm run test:artifacts` 需要在 Mac 上构建 Studio 的全部内置目标、snapshot 和 panel 插件、两套移动端产物，色谱的五个小程序，训练日志的 Web、macOS、iOS 模拟器、Android 调试包和五个小程序，并运行 `npm run sinex -- probe` 生成五套检测页。使用 Xcode 命令行工具、Android SDK Build Tools 36.0.0 中的 aapt、file 和 unzip 核对[最终资源、架构与二进制摘要](results/artifacts.json)。
- `npm run package:local` 后执行 `npm run test:distribution`，用本机 Chromium 检查刚打出的源码包和两个独立项目。完整构建可加 `-- --apps`，在 Apple Silicon 上额外验证两个 macOS 包的签名与操作。该测试会执行包内代码，仅适用于可信的本地构建。

```sh
npx playwright install chromium webkit
npm run test:report
npm run test:mini:scenes
npm run test:mini:visual
npm run test:mini:pixels
npm run test:dev
npm run test:e2e
npm run test:parity -- --web
npm run test:parity -- --canvas
npm run test:restyle
npm run test:restyle:parity -- --web
npm run test:restyle:wechat
npm run test:probe
npm run test:network -- --web-only
npm run bench:web
npm run bench:mini
npm run test:wechat:view
npm run test:wechat:pages -- --view
npm run test:wechat:pages -- --full
```

- `test:e2e` 检查三套入口和断开源站后的离线重载。微信测试需要本机的微信开发者工具，可用 `SINEX_WCC_DIR` 指定 wcc、wcsc 所在目录。
- 移动测试会安装专用应用并操作界面。使用已启动的独立测试模拟器，设置 `SINEX_IOS_SIMULATOR` 为 UUID，`SINEX_ANDROID_EMULATOR` 为 adb 模拟器序列号。iOS 需要 Xcode UI 测试组件。Android 使用 UI Automator。
- 移动端不同负载的二进制分别缓存。下面在测量前用 `--build-only` 统一编译，随后指定 `--no-build`。更新引擎、项目或 SDK 后需重新编译。普通单次执行可省略两个开关，直接构建并运行。`--projection` 同时构建常规复用和强制缓冲区两种实现，这组对照要求设备支持 16 字节的 push constants。

```sh
npm run sinex -- build ios
npm run sinex -- build android
npm run test:ios
npm run test:android
npm run test:parity
npm run restyle -- build ios
npm run restyle -- build android
npm run test:ios -- --restyle
npm run test:android -- --restyle
npm run test:restyle:parity
for platform in ios android; do
  npm run bench:mobile -- "$platform" --build-only --projection
  npm run bench:mobile -- "$platform" --build-only --repaint
  npm run bench:mobile -- "$platform" --build-only --jumps
done
for platform in ios android; do
  npm run bench:mobile -- "$platform" --no-build --runs=6 --compare
  npm run bench:mobile -- "$platform" --no-build --runs=3 --jumps
  npm run bench:mobile -- "$platform" --no-build --runs=6 --projection
done
npm run bench:android -- --build-only
npm run bench:android -- --no-build --runs=5
```

`test:parity` 要求先生成 Web 与两端移动截图，默认使用 iPhone 17 的 3× 和 Android 420 dpi 的 2.625×，比例可用 `IOS_DPR` 与 `ANDROID_DPR` 覆盖。Android 物理设备可以设置 `SINEX_ANDROID_DEVICE` 并给 `bench:mobile -- android` 或 `bench:android --` 追加 `--device`，需要 arm64、已解锁且允许 adb 调试的专用测试设备。系统对照还依赖图层时间戳可读以及与测试脚本匹配的视口。

## 仍需验证

要验证是否达到同类最佳水平，需在相同中低端及高端实体设备下固定系统版本、刷新率、温度、亮度、资源和交互。让系统原生、Flutter、React Native 及 Sinex 的发行构建运行相同的滚动、混合文本、编辑、动画和图片密集负载，记录冷启动至完整可交互、输入到显示、持续滚动 P99、峰值内存、热降频和能耗。小程序需要在各宿主客户端追加加载、通信延迟、视图刷新及包体检查。

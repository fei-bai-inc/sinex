# Sinex 复杂商业界面能力评估与验收路线

## 1. 能否承接复杂业务

**目前不能承诺覆盖所有商业场景。** [PR #2][ref003] 的 P0 工程修复已合入 [主线 6ceea7c601][ref001]。五种小程序有独立 Page 回放，微信模板测试能从筛选列表进入详情、替换详情再返回。Web 除了浏览器后退和弹窗焦点，还测过订单断网提交、重载、恢复同步与详情返回。10 万行列表也有跨端实测。但没有一条发布包证据同时覆盖深链进入、跨页编辑、弹层返回、后台回收、异步写入和原页恢复。对首屏很重、同屏同时挂载上万节点的项目，也给不出可靠的设备上限。

| 业务决策   | 可以据以试点的证据                                               | 承诺上线前的缺口                                                    |
| ---------- | ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| 多界面跳转 | Web hash、内存栈、React Router 和小程序宿主栈分别有用例          | 统一处理系统返回、冷暖深链、嵌套栈、重复事件与权限跳转              |
| 界面交错   | 小程序保留筛选，按实例取消。Web 订单恢复焦点和待发单             | 同路径多实例、跨页草稿与滚动恢复、弹层抢占、跨页结果和进程重建      |
| 海量元素   | 固定和已知混合行高的 10 万行窗口，Web 千个静态兄弟节点的局部更新 | 万级常驻混合节点、未知行高、重排大帧、组合压力和真机尾延迟          |
| 大界面加载 | Web 延迟模块与预缓存、基础占位和请求取消、小程序字体裁剪         | 非 Web 按路由拆包、大数据分批可交互、超限恢复、长任务与峰值内存门禁 |

**建议决策。** 先批准一条可反复验收的订单路径和首发设备矩阵。可以复用现有渲染与虚拟化能力。新增投入优先用于宿主返回与状态所有权、跨层时序测试、负载边界测量。支持承诺写成“哪些版本、哪些宿主、什么负载、满足什么预算”。第 5 节给出验收方法，第 6 节映射迁移顺序。

### 口径与版本

- 只读复核 [主线 6ceea7c601][ref001] 的源码、测试、GitHub Actions 与入库样本。[PR #2][ref003] 于 2027-01-01 06:25 UTC 合入，末次提交 [49e8583f][ref014] 与合并提交的文件树相同。第 3 节分列主线与合并前的 CI 记录。[架构 PR #1 · 152efbc9][ref002] 仅作设计对照。上轮 Orca #419 临时报告已确认存在并查阅，仅沿用优先级定义。复核没有重跑应用、设备或性能基准。
- **已覆盖** 表示有针对该行为的断言或带测量值的记录，后文注明环境。**有实现但无测试** 表示有明确代码分支，未找到该分支的直接断言。**未实现** 限于基线内置 SDK、CLI 或宿主尚未提供相应机制，应用和插件仍可自行实现。**未验证** 表示现有证据不足以判断指定平台、负载或组合是否达标。某次 CI 是否执行另列，脚本存在不等于执行通过。
- 行号链接固定到对应提交。下文 SDK、CLI、原生宿主分别指 `packages/sinex/src/`、`packages/cli/src/`、`packages/cli/native/src/`。[目标定义][ref004] 与 [CLI/index.ts L74–129][ref050] 合计 Web、5 个原生、5 个小程序目标。DOM、Canvas 与共享渲染路径分别取证。

## 2. 逐项核查主线

### 2.1 多界面跳转、返回与深链

**已覆盖 · Web 和内存。** [SDK/navigation.ts L12–76][ref051] 只接收本地路径，默认读 hash，浏览器通过 pushState、replaceState、popstate、hashchange 与 history.back 联动。内存模式保存路径数组，根页 back 不动，同一路径会短路。[tests/dom.test.mjs L49–64][ref052] 的 `memory navigation isolates roots and validates local paths` 实际在一个实例上检查 push、replace、两次 back、通知次数、退订与非法路径。[tests/e2e/studio.spec.ts L14–28][ref053] 运行计时器、打开独立页、调用浏览器后退并操作计时器，[tests/e2e/studio.spec.ts L65–81][ref054] 另测组件页和文档页。**有实现但无测试** 的是 hash 模式的 replaceState 分支，未找到替换、后退、再前进后核对历史长度和路径的直接断言。内存 replace 的断言不能覆盖浏览器历史。

**已覆盖 · 应用路由。** [tests/fixtures/Router.tsx L12–46][ref055] 用 MemoryRouter 从首页到 `/items/42`，读取路径 ID、带中文和表情的编码查询及 `state.from`，再 `navigate(-1)`。[tests/router.test.mjs L9–59][ref056] 的 `React Router navigates, decodes params and restores memory history in DOM-free mini hosts` 在自定义模拟 Page 有无宿主 URL 支持两种环境断言 `Home → Item 42 → Router ready`。返回标志 `visited` 在路由外层保存，未检验卸载前的 Home 局部状态。[scripts/test-network.mjs L75–107][ref057] 另将路由、受控表单和查询串在同一应用里。

**已覆盖 · 宿主 Page。** [CLI/miniprogram.ts L127–141][ref058] 和 [CLI/miniprogram.ts L215–275][ref059] 构建路由表和页面注册入口。[SDK/mini.ts L313–317][ref060]、[SDK/mini.ts L367–375][ref061] 将 `page.push/replace/back` 交给 navigateTo、redirectTo、navigateBack。[tests/minipages.test.mjs L45–148][ref062] 的 `shared runtime and independent host pages` 在五端与自定义方言构建和打开三个页面，断言带保留字符的中文参数、独立计数、关闭一个实例后另一个仍有效。[tests/minipages.test.mjs L151–214][ref063] 另测非法路径、SDK 拒绝、回退步数、成功与卸载竞争。这里只模拟 SDK 调用，真实栈深、tabBar 和页面类型限制仍由厂商决定，见 [docs/api.md L212–216][ref064]。

**未实现 · 默认原生入口的系统导航。** [SDK/native.ts L18–30][ref065] 和 [SDK/native.ts L67–95][ref066] 为一次 runNative 装配一个 Surface，内置能力含存储及可选 HTTP。[原生/worker.rs L11–21][ref067] 的消息有尺寸、输入、滚动、暂停、恢复、回复和关闭，未定义系统返回、手势进度、启动 URL 或运行中链接事件。应用能换内容，但缺少把这些宿主事件接到路由的默认桥，也没有内置多标签独立栈或跨端守卫。**未验证** 的是外部链接冷启动与已打开时重入、未授权跳转后恢复、浏览器直接定位详情后返回、Android 系统返回与 iOS 侧滑取消。只把字符串传给内部路由不足以证明这些能力。

### 2.2 A → B → A、覆盖层与跨页数据

**最接近真实往返的证据是色谱。** [examples/mini-pages/src/App.tsx L5–24][ref068] 保留筛选并传颜色 ID，[examples/mini-pages/src/Color.tsx L5–31][ref069] 从 `usePage().query` 取 ID（[SDK/portable/components.tsx L38–42][ref070]），支持换色和返回。[scripts/test-minipages.mjs L173–201][ref071] 断言从 12 色筛为 6 色，打开 ID 2、复制、替换成 ID 3、后退一步，重新显示原首页仍有 6 色。[docs/results/mini-pages.json L2–31][ref072] 保存 push、copy、replace、back 的顺序。这里使用真实编译模板和模拟 wx API，脚本自己执行 hide、close、show（[scripts/test-minipages.mjs L42–90][ref073]）。证明的是同一首页实例保活。返回失败时改用 replace 回首页的应用分支**有实现但无测试**，未见拒绝后再核对筛选的断言。

- **已覆盖 · 生命周期交错。** [SDK/mini.ts L393–479][ref074] 用 WeakMap 按 Page 挂载，复制冻结入口参数，显示和隐藏转发扩展钩子，卸载移除实例并清理自有资源。[tests/extensions.test.mjs L60–115][ref075] 的 `mini extensions are isolated per page, forward events and cancel pending calls on unload` 执行 A 显示、B 显示、A 隐藏、A 发请求、重复卸载、迟到 show，检查 A 取消和释放一次、B 可用、外部 Runtime 未被销毁。隐藏时 A 仍可调用方法。[tests/minipages.test.mjs L195–214][ref076] 分别断言已成功的返回保留成功、未决 push 拒绝为 `ABORTED`。
- **已覆盖 · 局部状态与弹窗。** Studio 通过外部状态库共享计时和设置（[examples/studio/src/state.ts L78–129][ref077]），切路由时显式滚到顶并按路径选择组件（[examples/studio/src/main.tsx L35–53][ref078]、[examples/studio/src/main.tsx L104–118][ref079]）。[SDK/ui.tsx L125–155][ref080] 的 DOM Dialog 使用 showModal 与 cancel。`navigation, dialog keyboard handling and lazy sources` 断言 Enter 打开、Esc 关闭、焦点回到触发器。[tests/renderer.test.mjs L241–280][ref081] 防止迟到偏好读取覆盖新选择。[tests/native/StudioUITests.swift L58–78][ref082] 和 [scripts/test-android.mjs L160–193][ref083] 的重启断言针对语言，随后打开并滚动列表。
- **已覆盖 · Web 订单。** [examples/orders/main.tsx L18–110][ref173] 保存草稿和至多一条待发订单，按 ID 重试。[本地验收服务 L9–45][ref199] 用 SQLite 主键去重。[scripts/test-orders.mjs L50–123][ref174] 在 Chromium、WebKit 验证 1.0 → 1.1 保留排序和草稿、断网提交后重载、恢复同步、重复 PUT 后重开仅一条记录，以及键盘进入详情、返回列表后焦点回到原按钮。Chromium 另测跨文档后退时恢复缓存页并刷新数据。[examples/orders/main.tsx L119–134][ref175] 在同一 DOM 应用内切换 `selected`，未经过系统导航栈。
- **已覆盖 · 原生工作线程故障恢复。** [原生/lib.rs L569–599][ref200] 在首帧提交后、GPU 可用时，对终止性脚本错误最多重启一次工作线程，重置场景、焦点和滚动位置。[scripts/test-recovery.mjs L15–52][ref201] 用最小空帧写入 `confirmed`，触发异常，重启后读回该值，再次异常退出。[PR #2 的 Ubuntu 作业][ref019] 记录了 `restart → exit`。这只验证已写入数据的恢复，进程回收后的路由栈、未提交草稿和滚动锚点仍未验证。
- **有实现但无测试 · 暂停时的积压。** Web 监听文档可见性和联网状态（[SDK/react.tsx L96–114][ref084]）。原生在窗口挂起和恢复时发 Pause、Resume，暂停期间暂存其他消息，Close 可结束，恢复后取出积压（[原生/lib.rs L476–539][ref085]、[原生/worker.rs L156–235][ref086]）。未发现把暂停、旧页回复、返回和新页同号输入交错回放的断言。由队列写入方式推断，长暂停需要额外测积压量和恢复时输入滞后。
- **未实现 · 共享契约。** [SDK/index.ts L1–31][ref087] 与 [SDK/portable/protocol.ts L103–127][ref088] 提供页面地址和输入等操作，没有可移植的模态栈、顶层返回仲裁、页面级焦点与失焦协议、按路由实例恢复或类型化返回结果。已有正向 query、Router state、共享 store 和请求缓存可供应用组合。**未验证** 的是详情写回后原页筛选、草稿、焦点和锚点一起恢复，叠加键盘、两层弹窗、重入同一路径、系统回收后仍不串页或重复写入。

### 2.3 海量元素与增量帧

先分清四个量。数据条数决定查询和索引成本，已挂载的 React 子树决定协调工作，保留的绘制节点决定场景规模，一次提交的变动与顺序表决定传输量。多个布局盒可以不产生绘制节点，一行也可以产生多个节点。

#### 三种确实存在的大规模测试

1. **10 万逻辑行，已覆盖窗口化。** [SDK/portable/components.tsx L235–334][ref089] 按视口、块和前后缓冲挂载行，[SDK/renderer.ts L230–235][ref090] 在滚动区间内避免通知 React。[tests/renderer.test.mjs L156–184][ref091] 的 `100,000 rows: bounded mount set, no rendering within a block, exact end after jump` 首次渲染 35 行，滚动 0–575 不增帧，跳到末尾能找到第 100,000 行且绘制节点 ≤40。[tests/renderer.test.mjs L561–615][ref092] 的 `100k mixed heights keep exact visible rows through jumps, resize and moving headers` 逐个核对可见行位置与高度，节点 <60，初始化读取 100,000 次行高。[tests/e2e/studio.spec.ts L83–92][ref093] 的 DOM 列表到底仍有 12 个 listitem，[tests/e2e/studio.spec.ts L172–180][ref094] 的共享 Web 屏到底保留 <180 个带 ID 的元素。三组夹具结构不同，不能混用阈值。
2. **1 万原生场景节点，已覆盖裁剪候选与命中。** [原生/scene.rs L526–551][ref095] 的 `large_scenes_keep_z_order_and_skip_distant_rows` 直接构造 Frame，放入 10,000 个纵向排列的节点。每组 32 个，指定视口候选 ≤64，先命中 2801，再把 10000 移到同一位置，动画推进后命中 10000。实现按组记录和筛选纵向范围（[原生/scene.rs L172–186][ref096]、[原生/scene.rs L323–353][ref097]）。该测试绕开 React、文本测量、JS 编码、设备传输和实际绘制。若大量节点在同一纵向区间内重叠，分组裁剪收益仍需实测。
3. **Web 千节点，已覆盖稀疏更新。** [tests/bench/browser.tsx L48–82][ref098]、[tests/bench/browser.tsx L115–136][ref099] 挂 1,000 个固定文本兄弟，检查容器 1,002 个子元素，合成点击只改计数。[scripts/bench-web.mjs L17–44][ref100] 每组记录 25,000 次，取 50 个批均值的 P95。Chromium 的 sinex/web 不强制读布局为 10.8 µs，每次读布局为 29.4 µs（[docs/results/profile/web.json L67–73][ref101]、[docs/results/profile/web.json L189–195][ref102]）。这是热态操作均摊时间，不能替代单次输入到呈现的 P95。另有 [tests/renderer.test.mjs L282–320][ref103] 的 100 个文本兄弟和 [tests/peers/android/Grid.tsx L23–47][ref104] 的 1 格及 24 格更新。

**已知行高的成本有两条路径。** [SDK/portable/row-layout.ts L19–64][ref105] 一次遍历生成前缀表，时间和额外空间随总行数线性增长。[SDK/portable/indexed-layout.ts L8–58][ref106] 利用调用者已有的连续偏移索引，按需读取并二分定位。Sinex 适配的 FlatList 强制要求 `getItemLayout` 并复用 WindowList（[SDK/react-native.tsx L299–338][ref107]）。[tests/react-native.test.mjs L24–106][ref108] 检查十万行初始化只读两个边界，查找读取次数不超过 `ceil(log2(count))`，并测 FlatList 深跳、空态与 extraData。**未实现** 的是内置未知行高测量、图片迟到后的偏移校正和稳定锚点协议。[tests/renderer.test.mjs L617–642][ref109] 的多个窗口共用根滚动区间，独立嵌套滚动与手势交接仍**未验证**。

#### 增量更新能省掉什么

- **已覆盖 · 局部更新、顺序、回收。** [SDK/portable/scene.ts L279–386][ref110] 允许纯绘制更新只检查脏节点。布局变化时即使测量缓存命中，仍要访问未隐藏子树，建新顺序、查删除，顺序变化则传完整 ID 表。上述百文本测试中换色测量 0、绘制 1，改头高测量 3。[SDK/web.ts L106–124][ref111]、[SDK/mini.ts L152–205][ref112]、[原生/scene.rs L215–270][ref113] 在顺序变化时还要处理顺序或重新索引。因此 `changed=1` 不能代表整次操作只做了一份节点工作。
- **已覆盖 · 编码正确性。** [tests/renderer.test.mjs L186–207][ref114] 检查 SX01、小端、UTF-8 和精确长度，[tests/renderer.test.mjs L322–357][ref115] 比较跨语言样本和缓冲区，[原生/scene.rs L492–525][ref116] 拒绝损坏帧。按 [SDK/binary.ts L45–57][ref117]、[SDK/binary.ts L73–134][ref118] 推算，SX01/02/03 头为 32/48/64 字节，顺序和删除各 4 字节/ID，每个变更至少 56 字节，另加 UTF-8 内容及输入字段。假设一次 SX01 新挂 10,000 个普通节点并发完整顺序，最低 `32 + 4 × 10,000 + 56 × 10,000 = 600,032` 字节。仅重排这批节点，ID 表本身也要 40,000 字节。以上是协议推算。1 MiB 是大缓冲用后回收的阈值，不能据此推定可交付的最大帧。超过阈值反复提交的分配与延时**未验证**。
- **已覆盖 · 小程序传输。** [tests/mini.test.mjs L308–348][ref119] 连续 200 次换块，每次传 54 个顺序项和 12 个槽位更新，补丁小于首帧 40%。[tests/mini-repeat.test.mjs L253–275][ref120] 跳到 70,297 附近逐行核对。[tests/frame-queue.test.mjs L10–64][ref121] 对 11 步轨迹枚举 1,024 种确认边界，并另测同步重入 10,000 次和写失败。[tests/frame-queue.test.mjs L110–145][ref122] 测慢回调、重复回调和卸载。[SDK/frame-queue.ts L42–104][ref123] 的合并模式只留一帧在途与一份待发状态，要求可靠确认。默认直接写入，需显式启用 `setDataMode: 'coalesce'`（[SDK/mini.ts L227–238][ref124]）。若确认永不到达，后续画面会停住，未提供内置重同步策略（[docs/architecture.md L98–104][ref125]）。

#### 已记录的性能范围

| 环境和工作量                                     | 可引用的数值                                                                                                                                                                                                                                                    | 解释边界                                                                                                                                                                                                                                                |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS QuickJS，250 次强制换块                    | 第一轮峰值 123 个节点，累计变更 9,000，P95 1.868 ms。2,000 次按压累计变更 2,000，P95 0.181 ms（[docs/results/profile/macos.json L10–31][ref126]）                                                                                                               | 到 Rust 场景更新为止。9,000 是累计值。[scripts/bench.mjs L73–84][ref127] 对规模与变更数有断言                                                                                                                                                           |
| Android 16 模拟器，带大跳的 300 帧               | 首轮 25 跳、30 次提交、270 帧复用、峰值 123、10,386 个字段无缺失，2 个间隔超过 25 ms，最长 50.528 ms（[docs/results/profile/android-jumps.json L3–42][ref128]）                                                                                                 | 远跳可能保留上一画面等数据。[scripts/bench-metrics.mjs L12–34][ref129] 检查零缺失、节点 <200、复用组 ≥240 帧等，未设通用交互延迟预算                                                                                                                    |
| Android 同一 60 Hz 模拟器，四个独立 APK 各 12 轮 | Sinex 每轮呈现间隔 P95 的中位数 17.68 ms，合并 P99 49.43 ms，RN 与系统 ListView 合并 P99 分别 34.86、36.89 ms。Sinex 进程 CPU 中位数 1.69 秒，停稳 PSS 36.92 MiB（[docs/results/peers/README.md L5–16][ref130]、[docs/results/peers/README.md L31–40][ref131]） | 10 万条逻辑数据只推进 330 个位置至 10,528 dp。缓存、驱动、样本合并方式影响结果。停稳 PSS 不代表峰值，不能据此给真机排名（[docs/results/peers/README.md L53–64][ref132]）                                                                                |
| 五端模拟脚本与小程序工具                         | [docs/results/mini-scenes.json L1–326][ref133] 每端 13 个状态，最大记录 200 个节点。[docs/results/mini-transport.json L121–137][ref134] 滚动 burst=8 时合并把 64 个补丁压到 16 个，总量 167,168 → 74,247 字节，单个最大值 2,636 → 6,728 字节                    | 总量下降，峰值反而增加。行模板第二批移动 12 行，微信、抖音工具的回调 P95 由 12.60、14.10 ms 降至 5.00、8.60 ms，手写原生为 3.30、3.90 ms。回调到达不能证明已上屏（[docs/results/peers/README.md L247–260][ref135]、[docs/performance.md L220][ref136]） |

**仍未验证的上限。** 暂无从 React 首挂到真实呈现的 1 万常驻混合节点曲线，也无大树全量更新、持续逆序、图片与编辑器同时活跃时的帧字节、峰值内存及输入延迟边界。不能用列表的逻辑总行数给复杂表单或仪表盘定容量。

### 2.4 大界面首屏、分包与阻塞

**Web 已覆盖延迟求值、占位和缓存后离线。** [examples/studio/src/main.tsx L11–13][ref137] 的三个延迟页面来自同一 Panels 模块，源码查看另用动态 import（[examples/studio/src/Playground.tsx L26–28][ref138]）。[tests/renderer.test.mjs L383–401][ref139] 的 `Suspense resolves lazy output and unmount cleans the host` 以可控 Promise 验证 Loading → Ready。[tests/e2e/studio.spec.ts L94–136][ref140] 的 `cached build starts offline including deferred routes` 等 Service Worker 接管后关掉源站，重载并打开 Performance 页。[CLI/web.ts L122–153][ref141] 安装阶段预缓存枚举出的非 map 文件。可以延迟执行，首次访问期间仍可能下载其他路由。订单测试把存储状态导入新浏览器上下文（[scripts/test-orders.mjs L50–68][ref202]）。冷缓存离线首开、慢包失败重试与同一客户端跨版本更新缓存仍**未验证**。

**小程序已有共用模块，内置按路由分包未实现。** [CLI/portable.ts L14–31][ref142] 固定导入 App，[CLI/miniprogram.ts L215–275][ref059] 静态导入页面并生成 `sinex-pages.js`。首个页面需要共享模块内的静态依赖（[docs/targets.md L219][ref143]）。色谱只有 12 条本地数据，见 [examples/mini-pages/src/palette.ts L2–15][ref144]。[docs/results/mini-pages.json L2–13][ref145] 与 [docs/results/mini-pages-full.json L2–13][ref146] 均为共享脚本 179,079 字节、每页注册脚本 73 字节，公共字体样式由 1,370,076 降至 87,776 字节。裁字依据最终脚本和显式补充文字，动态文案需补字（[CLI/fonts.ts L107–133][ref147]、[tests/typography.test.mjs L10–32][ref148]）。[CLI/verify.ts L12–31][ref149]、[CLI/verify.ts L98–124][ref150] 与 [tests/verify.test.mjs L57–80][ref151] 检查本地输出总量 `maxBytes` 和固定探针，尚无按厂商主包、子包分别核算和首次进入某包的网络记录。

**原生已有异步资源路径，通用页面拆包未实现。** [CLI/portable.ts L138–142][ref152] 输出单一 app.js，[原生/worker.rs L23–40][ref153] 用独立 QuickJS 线程并设 192 MiB 运行时内存限制。[原生/images.rs L1–64][ref154] 将包内 PNG 按需交后台线程解码，限制单边 2,048 像素。[原生/images.rs L120–144][ref155] 每轮最多取两份结果。[原生/images.rs L203–247][ref156] 的 `texture_lifetime_tracks_visible_images_and_the_cache_budget` 用两张 4×4 纹理并手动提高字节计数模拟缓存压力，未测图片墙峰值。[SDK/renderer.ts L148–169][ref157] 的根更新同步刷新，[原生/worker.rs L165–233][ref158] 在同一 JS 工作线程处理任务和输入。由此推断，巨型同步解析、生成行高表或创建大树会推迟后续 JS 输入，即使宿主仍能绘制上一帧。未见跨端分时挂载和长任务验收。192 MiB 也不能用作整个进程、纹理或业务数据的安全预算。

**数据链路已有基本保护。** [SDK/http.ts L16–90][ref159] 限制文本请求和响应为 2 MiB UTF-8，Web 先读完整 response.text 再校验，原生也限制响应（[原生/http.rs L19][ref160]、[原生/http.rs L90–101][ref161]）。[SDK/runtime.ts L223–261][ref162] 每实例 128 个在途上限、默认 15 秒超时，支持取消。[tests/network.test.mjs L10–46][ref163] 直接拒绝超限请求，[tests/fixtures/Query.tsx L10–79][ref164] 测两个读取者、成功、404、取消、超时及 Loading。未见自动游标分页、流式渐进展示或面向万条真实记录的慢网首批可交互测试。响应超过边界时从页面错误态恢复也**未验证**。

**首屏时间缺少业务终点。** [docs/performance.md L105–118][ref165] 的 macOS 六轮工作线程到首个场景约 14.2–15.1 ms，宿主 run 到首次 present 返回约 91.2–103.7 ms，未包括完整进程启动或等齐异步图片。上述 Android 横评的 84.5 ms 是首窗指标，测量使用已有安装和文件缓存。两者都未测出用户第一次成功编辑或提交的时间。

## 3. 哪些证据实际执行过

### 3.1 合并后的主线与历史 CI

**合并后的主线。** 在 [6ceea7c601 的 push 运行 53100340821][ref204] 中，[react][ref205] 128 项 Node 测试通过，两次各记录 285 次模拟尺寸检查和 15 次往返。这里的往返指[先改变窗口尺寸再还原][ref170]，不能计作页面跳转。[Web][ref206] 通过 22 项 E2E、订单和 Web、Canvas 像素对照，两个引擎的 portable-wrap 最大偏差均为 1 个逻辑像素。[applications][ref207] 跑通 Chromium 和五种模拟 Page 的网络路径。[Windows][ref214]、[macOS][ref215]、[Ubuntu][ref216] 的 `test:rust` 均通过。完整结论以该次运行及[独立报告作业][ref217]为准。

**主线如何判定通过。** [工作流 L38–91][ref171] 将 `report`、`applications` 和 `web` 分开。画廊导航改为等待 DOMContentLoaded，超时 60 秒并输出诊断（[脚本 L17–37][ref208]）。[工具链 L1–4][ref209] 固定 Rust 1.94.1、rustfmt 和 Clippy。[工作流 L158–199][ref172] 中 `release-gate` 汇总 React、应用、Web、桌面、Android 和 iOS，独立的 `report` 要另看。移动作业构建并链接探针，尚不能证明真机系统返回、深链或回收恢复。

**合并前的历史记录。** 下表保留旧失败及修复后的复核结果，便于追溯覆盖变化。

| 提交与运行                                                | 实际结果                                                                                                                                                                                                                                                                                | 可以据此下的结论                                                                                              |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 旧主线 ddfaacf2 · [52893523217][ref005]                   | [react][ref006] 的 126 项 Node 测试及小程序场景、视觉和像素步骤通过。`test:report` 在 [旧画廊脚本 L19–25][ref166] 的 page.goto 超时 10 秒，跳过后续 Web 网络、E2E 与对照                                                                                                                | [旧工作流 L16–48][ref167] 把这些步骤串行安排。超时发生在离线报告检查，无法据此判断业务首屏速度                |
| 同一次旧主线运行                                          | [Ubuntu][ref007] 24 项 Rust 通过、3 项忽略，包含万节点场景和坏帧测试。随后 Clippy 报固定块切片等诊断。三桌面 `test:rust` 均失败，跳过基准和原生网络。[Android][ref008]、[iOS][ref009] 通过                                                                                              | [旧测试脚本 L87–106][ref168] 串行执行格式、测试和 Clippy。[旧工作流 L67–121][ref169] 移动作业只构建和链接探针 |
| PR #2 中间提交 [a6e234fb][ref010] · [53088908009][ref011] | [Web][ref012] 22 项 E2E 和订单脚本通过，随后 `chromium-portable-wrap` 第 0 行偏差 4，Web 像素对照失败。[Ubuntu][ref013] 一轮 300 帧、15 次提交、峰值 111、9,378 项检查无缺失，QuickJS 探针通过                                                                                          | 合入前的下一版通过了该项像素对照                                                                              |
| PR #2 合入前 [49e8583f][ref014] · [53091028546][ref015]   | **10 个作业全部通过。** [react][ref016] 的 128 项 Node 测试通过。[Web][ref017] 通过 E2E、订单和两组像素对照。[applications][ref018] 跑通网络路径和基线 SDK → 本地候选包 → 锁定基线的回退。[Ubuntu][ref019] 25 项 Rust 通过、3 项忽略，QuickJS 路由、表单、共享请求、404、取消和超时通过 | Ubuntu 还用 [Linux 安装包 L120–132][ref213] 跑通了第 2.2 节的故障恢复。该脚本验证工作线程重启和数据读回       |

**分发验证的边界。** 主线已检查 MIT、包导出文件和 npm 发布预演（[scripts/npm-release.mjs L34–76][ref210]、[分发说明 L149–159][ref212]）。[scripts/test-distribution.mjs L176–203][ref211] 在设置 `SINEX_PREVIOUS` 时，从基线 SDK 升到本地候选包再依锁文件回退。工作流仅在 PR 事件设置该变量，主线 push 的 `applications` 通过不能替代这项回归。公开包安装和用户设备覆盖升级仍需单独取证。

**PR #1 的定位。** [#1 docs/production-architecture.md L117–127][ref176] 规划多入口与挂载点，[#1 docs/production-architecture.md L178–198][ref177] 描述会话状态，[#1 docs/production-architecture.md L234–238][ref178] 提议会话寻址、系统返回和深链，[#1 docs/production-architecture.md L260–279][ref179] 规划分包。作为设计依据，不计入主线能力。

### 3.2 可复核命令与取证层级

以下为已有入口，来自 [package.json L13–71][ref180]。先在对应提交准备依赖及各自工具链。入库样本的日期与运行环境见 [docs/results/README.md L3–33][ref181]，复核时应保留原样本，另存当次输出。

| 从仓库根目录执行                                                                                                                   | 可检验的内容与限制                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`、`npm run test:rust`                                                                                                    | Node 单元与构建回放、Rust 场景与解码。只查跳转可先 `npm run build:lib`，再 `node --test tests/dom.test.mjs tests/router.test.mjs tests/minipages.test.mjs tests/extensions.test.mjs`                                                                                                                                                           |
| `npm run mini -- verify --json`、`npm run test:mini:scenes`                                                                        | 前者检查色谱构建目录并用固定 SDK 探针回放，详见 [CLI/verify.ts L51–95][ref182]。后者才在五端模拟 API 下执行 Studio、Stride、色谱，含详情复制及无剪贴板分支（[scripts/test-mini-scenes.mjs L336–359][ref183]、[scripts/test-mini-scenes.mjs L371–383][ref184]）                                                                                 |
| `npm run test:wechat:pages -- --view`、`npm run test:mini:visual`、`npm run test:mini:pixels`                                      | 首条需微信本地编译器和浏览器，比较模板投影与字形。后两条分别重新量测已有截图，以及用新渲染的 Web 页面和已有模拟器像素配对（[scripts/test-mini-pixels.mjs L1–18][ref185]）。[docs/results/mini-hosts.md L1–5][ref186]、[docs/results/mini-hosts.md L34–36][ref187] 记录微信、抖音各 13 个开发者工具状态，另三端只有模拟回放。没有小程序真机数据 |
| `npm run test:e2e`、`npm run test:orders`、`npm run test:network -- --web-only`、`npm run test:network -- --native-only`           | 分别检查 Studio 和 Canvas 交互、[Web 订单流程][ref188]、Chromium 和五种模拟 Page 的网络路径、桌面 QuickJS。订单脚本独立于 22 项 E2E                                                                                                                                                                                                            |
| `npm run test:ios`、`npm run test:android`、`npm run test:network -- --device=ios` 或 `--device=android`                           | 需对应构建和专用模拟器，设置 `SINEX_IOS_SIMULATOR` 或 `SINEX_ANDROID_EMULATOR`。注意 `--build=ios`、`--build=android` 到链接为止，`--device` 才会安装并等待完成信号（[scripts/test-network.mjs L58–73][ref189]、[scripts/test-network.mjs L88–107][ref190]）                                                                                   |
| `npm run bench:web`、`npm run bench:mini`、`npm run bench -- --headless`、`npm run bench -- --jumps`、`npm run bench -- --compare` | 分别测 Web 热更新、模拟延迟确认、工作线程、窗口跳转、复用与重绘。最后两条需要可用图形窗口。`npm run report` 只读取已有记录，不能生成新的真机样本                                                                                                                                                                                               |

## 4. 与成熟框架逐项对照

对照以应用可获得的机制为单位，区分框架内置、平台 API 与生态库。采用某个库仍需业务配置和设备测试。Sinex 的 RN 组件适配只说明部分组件可移植（[docs/react-native.md L70–90][ref191]），不会自动获得 RN 原生模块和导航能力。

| 场景                 | React Native 与生态                                                                                                               | Flutter                                                                                                                                                     | 主流 Web 机制                                                                                                                      | Sinex 应补的契约                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 跳转、返回、深链     | React Navigation 的 [StackActions][ref020] 管栈。[Linking][ref021] 区分初始 URL 和后续事件，[BackHandler][ref022] 接 Android 返回 | [Router][ref023] 解析宿主路由信息、分派返回，[Navigator][ref024] 管理页面，[PopScope][ref025] 控制退出                                                      | [History API][ref026] 与 popstate 对齐地址和历史，[React Router 路由对象][ref027] 组织页面和数据加载                               | 保留各端栈所有权。补接入事件、去重、拦截、冷暖路径和失败回退 N1、N2                       |
| 原页状态、参数、结果 | [导航生命周期][ref028] 区分挂载与 focus/blur，[params][ref029] 传路由数据，[AppState][ref030] 跟踪应用状态                        | Navigator.push 的 Future 接收 pop 的结果，[RestorationMixin][ref031] 注册可恢复属性                                                                         | [React 树位置和 key][ref032] 决定局部状态保留，[ScrollRestoration][ref033] 按位置键恢复滚动                                        | 给路由实例、缓存、草稿分别定义生命周期和失效条件。补返回结果与重建 S1、S3                 |
| 弹层、手势、焦点     | [Modal][ref034] 打开时 Android 返回走 onRequestClose，普通 BackHandler 不再接收该事件                                             | [showDialog][ref035] 使用模态屏障和焦点策略，进程恢复需额外配置可恢复路由                                                                                   | [dialog.showModal][ref036] 使用浏览器顶层，本文件其他区域不可交互                                                                  | DOM 单弹窗已有。共享宿主需定义顶层抢占、关闭、焦点归还和输入法顺序 S2                     |
| 大列表与常驻节点     | [FlatList][ref037] 按窗口异步填充，getItemLayout 可省测量。滚动超过填充速度仍可能短暂空白                                         | [ListView.builder][ref038] 按需创建子项，可提供 itemExtent 或 prototypeItem                                                                                 | [TanStack Virtual][ref039] 提供无预设标记的虚拟化计算，渲染和交互由应用处理                                                        | 已知几何是现有强项。补动态测量、恢复锚点、更新洪峰和同屏非虚拟负载 V1、V2、F1             |
| 大界面与长任务       | [Hermes 与延后加载][ref040] 减少启动期求值。[JS 线程长任务][ref041] 仍可能拖慢事件处理                                            | [FutureBuilder][ref042] 表达等待与错误，[compute][ref043] 在原生用独立 isolate，在 Web 仍用当前事件循环。[DeferredComponent][ref044] 的按需安装仅限 Android | [lazy][ref045] 和 [Suspense][ref046] 配合模块加载。[startTransition][ref047] 让低优先级渲染可被打断，重计算可交给 [Worker][ref048] | 区分下载、求值、解析、渲染和首次成功操作。补首屏数据预算、延迟初始化和分包失败恢复 L1、L2 |

仓库横评只对齐过其中一些负载。[tests/peers/android/List.tsx L4–22][ref192]、[tests/peers/rn/index.js L48–66][ref193]、[tests/peers/flutter/lib/main.dart L52–69][ref194] 同样使用 52 单位的行距。不能据此推论三者在导航、重建或数据加载上的相对表现。

## 5. 从一条可验收的业务路径开始

**建议先打通订单工作流。** 列表 A 有筛选、选中行、滚动锚点与未提交草稿。打开详情 B，进入编辑 C，弹出确认框。后台切换，遇到弱网，在保存返回前后分别触发系统返回。再次打开同一订单，从外部链接冷启动到 B，再模拟进程回收。每一步记录用户看到什么、当前能操作哪一层、谁拥有草稿、服务端最终写入几次。复用主线 `examples/orders` 的数据和故障注入思路，将状态逻辑与 DOM 控件分开，另做同一契约的共享组件版本。

[docs/targets.md L171][ref203] 指定 Web 为首发候选，尚未认定生产支持的手机型号或小程序基础库。建议先用 Chromium 和 WebKit 覆盖历史、键盘、离线，再用一台低端和一台主流 Android 实机覆盖系统返回、输入法、进程回收和呈现，用微信真机覆盖宿主 Page 栈和通信上限。选择依据是三种不同的栈与交付机制。其他 8 个目标保持现有构建和适用契约回归，逐端补齐同等实测后再扩大支持声明。首发平台由实际业务决定。

### 5.1 分层与所有权

1. **应用与路由。** 应用声明路由、参数校验、权限与未保存退出策略。路由实例有独立键，同一路径可对应不同草稿。历史记录只存版本、业务 ID 和必要的可序列化状态。实体放共享缓存，草稿按实例隔离，结果只交给仍有效的调用者一次。明确哪些页保活、哪些页仅保存快照、何时淘汰。恢复时先校验账号和数据版本，再按业务键加行内偏移找锚点，目标已删除时回到最近可见项。
2. **宿主与会话。** 每个导航域只指定一个栈的所有者。浏览器跟随 History，小程序跟随真实 Page，单窗口原生由应用路由管理并接入系统返回和链接。把宿主确认、拒绝、手势取消、重复事件与冷暖启动归一成有序事件。只有确认后提交栈变化，来自宿主的回退不再反向调用一次 back。嵌套栈按子栈、父栈、宿主退出逐级处理，根页退出策略由宿主明确声明。
3. **生命周期与覆盖层。** 复用 #1 的 `Mounting → Active ⇄ Suspended → Closing → Closed`，允许挂载失败和活跃页直接关闭。分别记录应用前后台、页面可见性和焦点。弹层覆盖可以只失焦。宿主先处理自身 IME 消费的返回，剩余事件只交给最上层可关闭对象，支持脏表单拦截。遮罩同时隔离指针、键盘与读屏，关闭后还原有效焦点。仅靠绘制顺序无法保证这些行为。
4. **Runtime 与异步工作。** 将会话代次、路由实例和请求 ID 关联。隐藏时暂停可替代工作，限制积压，恢复时同步视口、超时与缓存。卸载先断开输入，再清理自有订阅、队列和请求，忽略旧代次结果。保留外部 Runtime 的所有权。读请求可取消，写入使用持久业务幂等键并核对服务端结果，页面取消不能撤销已落库的操作。
5. **渲染、列表与传输。** 先记录每次协调、布局、编码、宿主应用及呈现，再决定是否细化脏子树、拆分大区块或优化顺序传输。绝对定位的面板与列表分开压测。未知行高以估计值启动，测量后校正前缀与锚点。对确认丢失或超限的传输，停止继续发增量，按宿主能力重建会话并全量同步或显示可恢复错误。若拆帧，先在接收端暂存，校验完毕后一次发布，避免半帧可见或可点击。
6. **构建与加载。** `BuildPlan.entries` 携带路由、来源、分组，驱动输出按包依赖图与预算。首页禁止静态拉入详情私有依赖，同一 JS 环境去重 React 与 ScreenContext。Web 区分首访、预缓存、离线版本，小程序按方言生成分包并验厂商计量，原生先做包内延迟初始化。无分包能力时明确单包预算。数据按游标分页，优先返回可交互首批，后续可取消、可重试，重解析移出交互线程或分片让出执行权。

### 5.2 场景矩阵与判定

以下均为建议新增测试。优先级按首发业务调整，依赖某项 P1 能力的产品须将该项提前到 P0。每行先在最小可复现环境断言，再在声明支持的宿主回放。对于厂商禁止的会话、跨包或返回行为，验收明确拒绝或声明的降级路径。

| 编号           | 路径与压力                                                                                                    | 必须断言                                                                                               | 最低验证层                         |
| -------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| N1 · P0        | A → B1 → B2 同路径不同实例，替换 B2、连续返回、双击、宿主拒绝、根页返回                                       | 实例键及前后台栈一致，拒绝无幽灵页，每次有效操作只推进一步                                             | 状态机、浏览器历史、Page、系统返回 |
| N2 · P0        | 冷、暖链接直达 B，中文与保留字符，重复投递、非法 ID、未登录                                                   | 参数只解码一次，校验权限后只打开一次，非法输入可退回安全页，返回目的明确                               | URL 契约、发布包外部唤起           |
| S1 · P0        | A 深滚动并编辑 → B → C → 保存或取消 → A，保活和销毁重建各重复 100 次，途中头部插入或删除锚点                  | 按业务键复位，草稿、筛选、焦点符合策略，结果至多交付一次，取消无写入，保存仅一次                       | 多根回放、宿主、服务端记录         |
| S2 · P0        | 编辑中打开两层弹窗，输入法、Esc、安卓返回、侧滑取消、旋转交错                                                 | 无点击穿透、焦点逃逸或底页读屏，返回一次只消费一层，取消手势不改栈                                     | 键盘、读屏、目标设备               |
| S3 · P0        | A、B 同节点号，隐藏、暂停、恢复、卸载重开，乱序读写、迟到输入、重复确认、系统回收                             | 不串页，旧回复不覆盖新编辑，自有资源释放，写入可核对，恢复后无重复提交                                 | 确定性调度、真机杀进程重启         |
| V1 · P0        | 1 万、10 万逻辑行，定高和已知混高，急停反向、深跳、重排、尾部收缩，与导航并发                                 | 逐行核对 ID、文本、区间和命中，挂载量随视口与缓冲变化，显示区域无空行                                  | 参考模型、设备抽帧与时序           |
| V2 · P0 测边界 | 同一页同时挂载 100、1,000、5,000、10,000 个绘制节点，宽树、深树、文本、图片和输入框混排                       | 分别做首挂、单点、1%、10%、全量、头插、逆序、卸载。核对整树、增量、内存和输入延迟，报告首次超预算档    | React → Adapter → 实际呈现         |
| F1 · P0        | 直接提交与合并，确认延迟、丢失、重复，切页时超大补丁、错误版本、宿主写失败                                    | 每个已交付版本可与参考快照逐字段比对。无半帧、无静默停滞、无关闭后提交。恢复后输入有效                 | SX 与 Rust、Page 通道、真实客户端  |
| L1 · P0        | 冷装、热开、离线重开，首批 20 条与 1 万条分页数据，接近及超过 2 MiB 的 UTF-8 响应，慢网、超时、空态、图片失败 | 首批即可操作，等待可返回，失败可重试，超限有错误，旧请求不覆盖新页。分别量首图、首批可见与首次有效输入 | 网络故障注入、发布包               |
| L2 · P1        | 2、20、100 路由，直达分包，预取取消、缺包、版本错配、缓存升级回退                                             | 主包无私有页面依赖，各包合规，按需请求可追踪，失败不白屏，旧新产物不混用                               | 构建图、厂商编译、冷缓存设备       |
| X1 · P1        | 多标签独立栈，未知行高图片迟到、字体切换、双列滚动、低内存淘汰与恢复                                          | 栈、草稿及锚点隔离，校正后可见项稳定，淘汰释放内存                                                     | 跨端契约、低内存设备               |

### 5.3 契约与性能门禁

先保留可运行的参考线。[tests/conformance.test.mjs L9–42][ref195] 的 `adapter trace covers logical geometry, UTF-8, deltas, recycling, reorder and teardown` 断言 11 步、峰值 17、结束清空，另一条测试篡改第 4 版输入文本并验证首次差异和清理。它适合校验单次提交。跨页测试还需要独立描述栈变化与宿主事件。

- **每个 PR。** 在 [SDK/conformance.tsx L59–119][ref196] 和 [SDK/conformance.tsx L135–175][ref197] 的单 Surface 轨迹旁增加多会话驱动，保留 `verifyAdapter`。用可控时钟、固定数据和可复现种子排列导航、输入、网络与确认事件。独立的栈模型和全量布局快照充当预期值，逐步比较路由键、焦点、滚动、活动请求、呈现版本和回读树。JS 适配器、模拟 Page、SX 字节回放分别执行。主动破坏一次顺序、节点或确认，验证测试能报出首个分歧。
- **每个 PR 的硬条件。** 所选 P0 轨迹全部执行，错页、错写、重复写、关闭后更新和漏行均为 0。关闭后自有计数归零，外部共享对象仍可用。保留现有固定夹具的节点、字节、版本及网格断言。独立运行应用流程、像素、报告和工具链检查，记录跳过原因。缺少必需结果时不能给出通过结论。
- **夜间与候选发布。** 夜间跑全矩阵、长时间往返和设备抽帧。候选版本在首发真机用发布构建执行外部唤起、系统返回、进程回收、断网写入和上版升级回退。保存提交、包摘要、机型、OS、基础库、刷新率、温度、网络、缓存状态、种子、原始轨迹、截图及失败样本。模拟回放、厂商编译、工具截图、真机交互四列独立记账。
- **统一测量。** 区分进程启动、首个有意义内容、首个业务操作成功、数据完整四个时刻。分段统计输入排队、React、测量、提交、序列化、宿主确认和屏幕呈现。按 Surface 采集 `measured/painted/changed/retained/reordered`，补记访问数、删除数、顺序长度、有效字节、积压、峰值及回落后内存、CPU。记录掉帧、最长停顿和 Web 可观测的 [≥50 ms 长任务][ref049]。无呈现时钟时单列代理指标，禁止用回调折算 FPS。
- **建立基线。** 同设备、同数据、同网络交错跑参考版和候选版。建议每组至少 10 对独立运行，冷启动每档至少 30 次，帧统计每档至少 1,000 个有效间隔。分别报每轮 P50/P95 的中位数、合并帧 P99、最差轮和样本数。冷启动小样本列原始值和最大值，避免解读 P99。先用同版本重复运行估计噪声，不删除慢轮。
- **放行规则。** 先按产品能接受的等待时间和设备可用内存给出目标，再对照首轮测量冻结每个设备档的绝对预算，至少覆盖首个有效操作、输入至呈现、峰值内存、单帧及各包字节。以实测刷新周期 T 算超过 1.5T 的占比。业务预算或厂商硬限一旦越线即阻断。对耗时、字节与内存，候选中位数劣化超过 `max(10%, 同版本重复测量的相对波动 P95)` 且独立复测仍越线时阻断。相对波动取同版本配对差绝对值除以参考值。基线为零的错误计数直接判零。上述数值是建议起点，不能据此宣称当前已达标。尚无预算或样本不足的档位标为未验证。

**如何给出性能上限。** 每个目标分别公布“业务数据规模、同时挂载节点数、单帧改动比例与字节、设备档、版本”组合。先找通过所有正确性和性能条件的最大连续档与首个失败档，再在两者之间加点。若测到最高档仍通过，只能报告已验证到该档。超出范围时选择分页、区块虚拟化、延迟加载或明确拒绝，保留首个失败用例作回归。

## 6. 里程碑与评审决策

P0 是首发产品上线前必须满足的条件，P1 扩展业务范围，P2 用于更多平台与长期维护。若要面向外部发行，许可、公开包与回退仍是该次发行的 P0。沿用 [PR #1][ref002] 的 [#1 docs/production-architecture.md L381–393][ref198]。A–E 表示依赖顺序，P0/P1/P2 表示业务优先级。P0 先做 B、C 中首发路径必需的部分。主线已具备 #2 引入的工程检查和 Web 订单样例。下表列的是仍需验收的业务能力。

| 步骤与优先级                  | 交付边界                                                                                              | 退出条件                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| A 固化契约 · P0               | 在现有独立作业上增加跨页订单路径、路由与生命周期模型、可重复的失败轨迹                                | 重现现有证据，新增缺口有可失败断言。相同提交的应用、协议、视觉和工具链结果可分别追踪                     |
| B 收敛构建 · P0 → P1          | 先列首屏依赖与预算，再由注册表和 BuildPlan 按组装配。保留现有插件和单包模式                           | 11 目标能走原有构建路径，首发包有实测计量。宣称支持分包前通过 L2 与跨包依赖检查                          |
| C 隔离运行时 · P0 → P1        | 把 Web 默认装配移到宿主入口，隔离 Transport。先做返回、弹层、会话与恢复，再扩展标签栈、动态测高和调度 | N1–N2、S1–S3、V1–V2、F1、L1 在首发声明范围内通过，设备预算已冻结、上限已发布。扩展前再通过 X1            |
| D 验证可扩展性 · P1           | 外部工程只用公开包接入一套新方言、一个宿主和一个权限模块                                              | 不修改核心即可回放相同轨迹。缺能力有明确诊断，分包与权限撤销能在实际宿主验证                             |
| E 公开分发 · 发行 P0，维护 P2 | 沿用 MIT、导出项和本地包检查，核对第三方许可、包与宿主版本。维护契约与支持矩阵                        | 外部团队能从公开版本独立安装、复现、升级和回退。每新增一个支持目标都附该版设备记录，缺证据的能力保留限制 |

**建议本轮评审先确定首发宿主、订单状态保留策略和各设备档的业务预算。** 先用 A 固定失败条件，再按 B、C 打通订单路径。单个演示、单个跑分或一个绿色工作流都不足以替代这份按平台、版本和负载划定的支持范围。

[ref001]: https://github.com/fei-bai-inc/sinex/tree/6ceea7c6013c72d2529dc0604f5c59abeb64b152
[ref002]: https://github.com/fei-bai-inc/sinex/pull/1
[ref003]: https://github.com/fei-bai-inc/sinex/pull/2
[ref004]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/index.ts#L3-L4
[ref005]: https://github.com/fei-bai-inc/sinex/actions/runs/52893523217
[ref006]: https://github.com/fei-bai-inc/sinex/actions/runs/52893523217/job/163751059037
[ref007]: https://github.com/fei-bai-inc/sinex/actions/runs/52893523217/job/163751059253
[ref008]: https://github.com/fei-bai-inc/sinex/actions/runs/52893523217/job/163751059182
[ref009]: https://github.com/fei-bai-inc/sinex/actions/runs/52893523217/job/163751058742
[ref010]: https://github.com/fei-bai-inc/sinex/commit/a6e234fbe77da6420adde1ddbcc5ff7313da06f7
[ref011]: https://github.com/fei-bai-inc/sinex/actions/runs/53088908009
[ref012]: https://github.com/fei-bai-inc/sinex/actions/runs/53088908009/job/164395632888
[ref013]: https://github.com/fei-bai-inc/sinex/actions/runs/53088908009/job/164395632896
[ref014]: https://github.com/fei-bai-inc/sinex/commit/49e8583fce6853ed805a8d13b4afa1ed8c559dbc
[ref015]: https://github.com/fei-bai-inc/sinex/actions/runs/53091028546
[ref016]: https://github.com/fei-bai-inc/sinex/actions/runs/53091028546/job/164402364644
[ref017]: https://github.com/fei-bai-inc/sinex/actions/runs/53091028546/job/164402364314
[ref018]: https://github.com/fei-bai-inc/sinex/actions/runs/53091028546/job/164402364765
[ref019]: https://github.com/fei-bai-inc/sinex/actions/runs/53091028546/job/164402364582
[ref020]: https://reactnavigation.org/docs/stack-actions/
[ref021]: https://reactnative.dev/docs/linking
[ref022]: https://reactnative.dev/docs/backhandler
[ref023]: https://api.flutter.dev/flutter/widgets/Router-class.html
[ref024]: https://api.flutter.dev/flutter/widgets/Navigator-class.html
[ref025]: https://api.flutter.dev/flutter/widgets/PopScope-class.html
[ref026]: https://developer.mozilla.org/en-US/docs/Web/API/History_API/Working_with_the_History_API
[ref027]: https://reactrouter.com/start/data/route-object
[ref028]: https://reactnavigation.org/docs/navigation-lifecycle/
[ref029]: https://reactnavigation.org/docs/params/
[ref030]: https://reactnative.dev/docs/appstate
[ref031]: https://api.flutter.dev/flutter/widgets/RestorationMixin-mixin.html
[ref032]: https://react.dev/learn/preserving-and-resetting-state
[ref033]: https://reactrouter.com/api/components/ScrollRestoration
[ref034]: https://reactnative.dev/docs/modal
[ref035]: https://api.flutter.dev/flutter/material/showDialog.html
[ref036]: https://developer.mozilla.org/en-US/docs/Web/API/HTMLDialogElement/showModal
[ref037]: https://reactnative.dev/docs/flatlist
[ref038]: https://api.flutter.dev/flutter/widgets/ListView-class.html
[ref039]: https://github.com/TanStack/virtual/blob/main/docs/introduction.md
[ref040]: https://reactnative.dev/docs/optimizing-javascript-loading
[ref041]: https://reactnative.dev/docs/performance
[ref042]: https://api.flutter.dev/flutter/widgets/FutureBuilder-class.html
[ref043]: https://api.flutter.dev/flutter/foundation/compute.html
[ref044]: https://api.flutter.dev/flutter/services/DeferredComponent-class.html
[ref045]: https://react.dev/reference/react/lazy
[ref046]: https://react.dev/reference/react/Suspense
[ref047]: https://react.dev/reference/react/startTransition
[ref048]: https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers
[ref049]: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming
[ref050]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/index.ts#L74-L129
[ref051]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/navigation.ts#L12-L76
[ref052]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/dom.test.mjs#L49-L64
[ref053]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/e2e/studio.spec.ts#L14-L28
[ref054]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/e2e/studio.spec.ts#L65-L81
[ref055]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/fixtures/Router.tsx#L12-L46
[ref056]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/router.test.mjs#L9-L59
[ref057]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-network.mjs#L75-L107
[ref058]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/miniprogram.ts#L127-L141
[ref059]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/miniprogram.ts#L215-L275
[ref060]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/mini.ts#L313-L317
[ref061]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/mini.ts#L367-L375
[ref062]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/minipages.test.mjs#L45-L148
[ref063]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/minipages.test.mjs#L151-L214
[ref064]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/api.md#L212-L216
[ref065]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/native.ts#L18-L30
[ref066]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/native.ts#L67-L95
[ref067]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/worker.rs#L11-L21
[ref068]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/mini-pages/src/App.tsx#L5-L24
[ref069]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/mini-pages/src/Color.tsx#L5-L31
[ref070]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/portable/components.tsx#L38-L42
[ref071]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-minipages.mjs#L173-L201
[ref072]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/mini-pages.json#L2-L31
[ref073]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-minipages.mjs#L42-L90
[ref074]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/mini.ts#L393-L479
[ref075]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/extensions.test.mjs#L60-L115
[ref076]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/minipages.test.mjs#L195-L214
[ref077]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/studio/src/state.ts#L78-L129
[ref078]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/studio/src/main.tsx#L35-L53
[ref079]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/studio/src/main.tsx#L104-L118
[ref080]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/ui.tsx#L125-L155
[ref081]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/renderer.test.mjs#L241-L280
[ref082]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/native/StudioUITests.swift#L58-L78
[ref083]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-android.mjs#L160-L193
[ref084]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/react.tsx#L96-L114
[ref085]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/lib.rs#L476-L539
[ref086]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/worker.rs#L156-L235
[ref087]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/index.ts#L1-L31
[ref088]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/portable/protocol.ts#L103-L127
[ref089]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/portable/components.tsx#L235-L334
[ref090]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/renderer.ts#L230-L235
[ref091]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/renderer.test.mjs#L156-L184
[ref092]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/renderer.test.mjs#L561-L615
[ref093]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/e2e/studio.spec.ts#L83-L92
[ref094]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/e2e/studio.spec.ts#L172-L180
[ref095]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/scene.rs#L526-L551
[ref096]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/scene.rs#L172-L186
[ref097]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/scene.rs#L323-L353
[ref098]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/bench/browser.tsx#L48-L82
[ref099]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/bench/browser.tsx#L115-L136
[ref100]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/bench-web.mjs#L17-L44
[ref101]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/profile/web.json#L67-L73
[ref102]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/profile/web.json#L189-L195
[ref103]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/renderer.test.mjs#L282-L320
[ref104]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/peers/android/Grid.tsx#L23-L47
[ref105]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/portable/row-layout.ts#L19-L64
[ref106]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/portable/indexed-layout.ts#L8-L58
[ref107]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/react-native.tsx#L299-L338
[ref108]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/react-native.test.mjs#L24-L106
[ref109]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/renderer.test.mjs#L617-L642
[ref110]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/portable/scene.ts#L279-L386
[ref111]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/web.ts#L106-L124
[ref112]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/mini.ts#L152-L205
[ref113]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/scene.rs#L215-L270
[ref114]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/renderer.test.mjs#L186-L207
[ref115]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/renderer.test.mjs#L322-L357
[ref116]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/scene.rs#L492-L525
[ref117]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/binary.ts#L45-L57
[ref118]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/binary.ts#L73-L134
[ref119]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/mini.test.mjs#L308-L348
[ref120]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/mini-repeat.test.mjs#L253-L275
[ref121]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/frame-queue.test.mjs#L10-L64
[ref122]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/frame-queue.test.mjs#L110-L145
[ref123]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/frame-queue.ts#L42-L104
[ref124]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/mini.ts#L227-L238
[ref125]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/architecture.md#L98-L104
[ref126]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/profile/macos.json#L10-L31
[ref127]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/bench.mjs#L73-L84
[ref128]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/profile/android-jumps.json#L3-L42
[ref129]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/bench-metrics.mjs#L12-L34
[ref130]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/peers/README.md#L5-L16
[ref131]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/peers/README.md#L31-L40
[ref132]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/peers/README.md#L53-L64
[ref133]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/mini-scenes.json#L1-L326
[ref134]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/mini-transport.json#L121-L137
[ref135]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/peers/README.md#L247-L260
[ref136]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/performance.md#L220
[ref137]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/studio/src/main.tsx#L11-L13
[ref138]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/studio/src/Playground.tsx#L26-L28
[ref139]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/renderer.test.mjs#L383-L401
[ref140]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/e2e/studio.spec.ts#L94-L136
[ref141]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/web.ts#L122-L153
[ref142]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/portable.ts#L14-L31
[ref143]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/targets.md#L219
[ref144]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/mini-pages/src/palette.ts#L2-L15
[ref145]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/mini-pages.json#L2-L13
[ref146]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/mini-pages-full.json#L2-L13
[ref147]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/fonts.ts#L107-L133
[ref148]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/typography.test.mjs#L10-L32
[ref149]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/verify.ts#L12-L31
[ref150]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/verify.ts#L98-L124
[ref151]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/verify.test.mjs#L57-L80
[ref152]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/portable.ts#L138-L142
[ref153]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/worker.rs#L23-L40
[ref154]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/images.rs#L1-L64
[ref155]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/images.rs#L120-L144
[ref156]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/images.rs#L203-L247
[ref157]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/renderer.ts#L148-L169
[ref158]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/worker.rs#L165-L233
[ref159]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/http.ts#L16-L90
[ref160]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/http.rs#L19
[ref161]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/http.rs#L90-L101
[ref162]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/runtime.ts#L223-L261
[ref163]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/network.test.mjs#L10-L46
[ref164]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/fixtures/Query.tsx#L10-L79
[ref165]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/performance.md#L105-L118
[ref166]: https://github.com/fei-bai-inc/sinex/blob/ddfaacf250808e15fafbe58dbf392a9c63fc3f39/scripts/report/check-gallery.mjs#L19-L25
[ref167]: https://github.com/fei-bai-inc/sinex/blob/ddfaacf250808e15fafbe58dbf392a9c63fc3f39/.github/workflows/verify.yml#L16-L48
[ref168]: https://github.com/fei-bai-inc/sinex/blob/ddfaacf250808e15fafbe58dbf392a9c63fc3f39/scripts/test-rust.mjs#L87-L106
[ref169]: https://github.com/fei-bai-inc/sinex/blob/ddfaacf250808e15fafbe58dbf392a9c63fc3f39/.github/workflows/verify.yml#L67-L121
[ref170]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-mini-scenes.mjs#L425-L439
[ref171]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/.github/workflows/verify.yml#L38-L91
[ref172]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/.github/workflows/verify.yml#L158-L199
[ref173]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/orders/main.tsx#L18-L110
[ref174]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-orders.mjs#L50-L123
[ref175]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/orders/main.tsx#L119-L134
[ref176]: https://github.com/fei-bai-inc/sinex/blob/152efbc9208a5bf0802143085f60ea16428f064d/docs/production-architecture.md#L117-L127
[ref177]: https://github.com/fei-bai-inc/sinex/blob/152efbc9208a5bf0802143085f60ea16428f064d/docs/production-architecture.md#L178-L198
[ref178]: https://github.com/fei-bai-inc/sinex/blob/152efbc9208a5bf0802143085f60ea16428f064d/docs/production-architecture.md#L234-L238
[ref179]: https://github.com/fei-bai-inc/sinex/blob/152efbc9208a5bf0802143085f60ea16428f064d/docs/production-architecture.md#L260-L279
[ref180]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/package.json#L13-L71
[ref181]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/README.md#L3-L33
[ref182]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/src/verify.ts#L51-L95
[ref183]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-mini-scenes.mjs#L336-L359
[ref184]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-mini-scenes.mjs#L371-L383
[ref185]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-mini-pixels.mjs#L1-L18
[ref186]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/mini-hosts.md#L1-L5
[ref187]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/results/mini-hosts.md#L34-L36
[ref188]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/package.json#L21
[ref189]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-network.mjs#L58-L73
[ref190]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-network.mjs#L88-L107
[ref191]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/react-native.md#L70-L90
[ref192]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/peers/android/List.tsx#L4-L22
[ref193]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/peers/rn/index.js#L48-L66
[ref194]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/peers/flutter/lib/main.dart#L52-L69
[ref195]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/tests/conformance.test.mjs#L9-L42
[ref196]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/conformance.tsx#L59-L119
[ref197]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/sinex/src/conformance.tsx#L135-L175
[ref198]: https://github.com/fei-bai-inc/sinex/blob/152efbc9208a5bf0802143085f60ea16428f064d/docs/production-architecture.md#L381-L393
[ref199]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/examples/orders/sinex.config.mts#L9-L45
[ref200]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/packages/cli/native/src/lib.rs#L569-L599
[ref201]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-recovery.mjs#L15-L52
[ref202]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-orders.mjs#L50-L68
[ref203]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/targets.md#L171
[ref204]: https://github.com/fei-bai-inc/sinex/actions/runs/53100340821
[ref205]: https://github.com/fei-bai-inc/sinex/actions/runs/53100340821/job/164431719897
[ref206]: https://github.com/fei-bai-inc/sinex/actions/runs/53100340821/job/164431719950
[ref207]: https://github.com/fei-bai-inc/sinex/actions/runs/53100340821/job/164431719941
[ref208]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/report/check-gallery.mjs#L17-L37
[ref209]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/rust-toolchain.toml#L1-L4
[ref210]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/npm-release.mjs#L34-L76
[ref211]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/scripts/test-distribution.mjs#L176-L203
[ref212]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/docs/targets.md#L149-L159
[ref213]: https://github.com/fei-bai-inc/sinex/blob/6ceea7c6013c72d2529dc0604f5c59abeb64b152/.github/workflows/verify.yml#L120-L132
[ref214]: https://github.com/fei-bai-inc/sinex/actions/runs/53100340821/job/164431719945
[ref215]: https://github.com/fei-bai-inc/sinex/actions/runs/53100340821/job/164431720109
[ref216]: https://github.com/fei-bai-inc/sinex/actions/runs/53100340821/job/164431720211
[ref217]: https://github.com/fei-bai-inc/sinex/actions/runs/53100340821/job/164431719867

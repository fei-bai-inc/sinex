# 工单回读、常驻混合树与分包验证

**11 项本地通过，发布未验证。** [逐项原始结果](gates/raw.json)中 `pr` 为通过，`releaseGate` 为未验证，完整进程退出 2。126 条通过记录含 44 条回放、44 条 Web、12 条构建、3 条微信厂商编译、22 张截图和 1 条历史归档校验。22 张 PNG 的 SHA-256 全部匹配。三档真机缺失，所有场景的设备预算和放行均未验证。标准脚本直接统计的 5 个 React 包不足以判定多数，独立扩展面板在两个浏览器的五组各通过 6/10。

实现提交 `7cdaf67f37986bfa87a3229f716d4c709dd57200`，基于包含 [PR #2](https://github.com/fei-bai-inc/sinex/pull/2) 的 `6ceea7c`。采用 [PR #3 §5.2](https://github.com/fei-bai-inc/sinex/pull/3) 的场景编号及 [PR #4 的验收规程](https://github.com/fei-bai-inc/sinex/blob/ca02a2aa41bed40fea2957669f9b106b5d964032/docs/complex-ui-gates.md)。性能配对的参考实现单独固定为 `ddfaacf2`。两条分支的提交、两类对照不能互换。

## 复跑

在完整检出本分支的仓库根目录运行。需要 Node、锁定的 Rust 工具链、Chromium 和 WebKit、微信开发者工具的 `wcc` 和 `wcsc`。非默认安装位置设 `SINEX_WCC_DIR`。原生回放在 macOS 上构建并运行桌面宿主。固定标准分支的测试在仓库内的临时目录运行，`npm ci` 的 `prepare` 编译 SDK 和 CLI。`git merge-file` 只在临时目录将标准分支的分浏览器参数与实现分支的订单断言合在一起，不更改本地分支。

```sh
npm ci
npx playwright install chromium webkit
npm run check
node --test tests/renderer.test.mjs tests/conformance.test.mjs tests/react-native.test.mjs tests/form.test.mjs tests/typography.test.mjs tests/mini.test.mjs tests/mini-repeat.test.mjs tests/frame-queue.test.mjs tests/sessions.test.mjs tests/subpackages.test.mjs
npm run test:wechat
npm run test:wechat:pages
npm run test:mini:scenes
npm run test:workflow
npm run test:resident
cargo test --locked --manifest-path packages/cli/native/Cargo.toml --lib --all-features navigation::
npm run bench:resident -- ddfaacf250808e15fafbe58dbf392a9c63fc3f39
npm run bench:resident -- ddfaacf250808e15fafbe58dbf392a9c63fc3f39 --repeat
```

独立运行标准和扩展面板。先确保本地有 PR #4 的提交。`git archive HEAD` 取当前检出版本，需包含本页列出的实现。保留命令的实际退出码。`test-complex.mjs` 在结果中把入口记为 `npm run test:complex`，这里直接调用相同脚本，未传 `--pr` 或 `--field`。没有三档真机数据时，即使本地全过也会退出 2。

```sh
set -eo pipefail
git fetch origin refs/pull/4/head
standard=ca02a2aa41bed40fea2957669f9b106b5d964032
mkdir -p test-results
lab=$(mktemp -d "$PWD/test-results/lab-XXXXXX")
git archive HEAD | tar -xf - -C "$lab"
git archive "$standard" scripts/complex scripts/test-complex.mjs scripts/test-orders.mjs tests/complex tests/support/wx-compiler.mjs | tar -xf - -C "$lab"
git archive 6ceea7c --prefix=base/ scripts/test-orders.mjs | tar -xf - -C "$lab"
git merge-file "$lab/scripts/test-orders.mjs" "$lab/base/scripts/test-orders.mjs" scripts/test-orders.mjs
npm ci --prefix "$lab"
npm ci --prefix tests/ecosystem
npm run test:ecosystem -- "$lab/scripts/complex/gates.mjs"
(cd "$lab" && node scripts/test-complex.mjs) | tee "$lab/gate.log"
```

通过 `jq '.results[] | select(.status != "通过")' gates/raw.json` 定位反例。`inputs`、`dependencies`、`compilers` 记录脚本和工具信息。`results` 逐项保留断言、执行时间、子进程输出、截图路径及 SHA-256。两次早期的 Chromium 关页后重开超时分别见 [0da4f88](dispatch-timeout.json) 与 [4e2024d](dispatch-reopen.json)。第二次已经确认持久写入，导航仍超时。现有测试在最后一个客户端关闭前用 CDP 停止工作线程，保留注册、缓存和持久数据，要求新文档由重新启动的 Service Worker 返回。保留升级、离线重载、重复 PUT、回退焦点、重开列表和排序断言。这条轨迹专门检验冷启动，无法据此排除调试会话自然销毁时的竞态。

另在 `7cdaf67` 的独立检出中直接使用 `ca02a2aa` 的原版 `scripts/test-orders.mjs`，SHA-256 为 `08e3f9baf9ca6a5cebf6401543d1674a78f888d32663b98c4366b52eea708089`。这条路径让最后一个页面自然关闭，未调用 CDP 停止工作线程。[Chromium 145.0.7632.6](orders-chromium.png) 与 [WebKit 26.0](orders-webkit.png) 各执行一次，均退出 0。两份可访问树均显示 `Up to date`、`Oldest first` 和唯一一条 `Rebind atlas`。这些单独运行的结果不计入 126 条记录。

```sh
orders=$(mktemp -d "$PWD/test-results/unchanged-orders-XXXXXX")
git archive 7cdaf67f37986bfa87a3229f716d4c709dd57200 | tar -xf - -C "$orders"
git archive ca02a2aa41bed40fea2957669f9b106b5d964032 scripts/test-orders.mjs | tar -xf - -C "$orders"
npm ci --prefix "$orders"
shasum -a 256 "$orders/scripts/test-orders.mjs"
(cd "$orders" && node scripts/test-orders.mjs --browser chromium --screens ./test-results)
(cd "$orders" && node scripts/test-orders.mjs --browser webkit --screens ./test-results)
```

## 移动宿主复跑

下列测试会清除模拟器上的专用夹具数据，使用独立实例。Android 需要 SDK、NDK、JDK、Gradle 和 Rust Android 目标。iOS 需要 Xcode、XcodeGen 和对应 Rust 目标。设置 `SINEX_ANDROID_EMULATOR` 为已启动的模拟器序列号，`SINEX_IOS_SIMULATOR` 为已启动的模拟器 UUID。

```sh
npm run test:workflow:mobile -- android
npm run test:workflow:mobile -- android --resident
npm run test:workflow:mobile -- ios
npm run test:workflow:mobile -- ios --resident
```

`routes` 与 `WorkflowUITests.testLinksModalBackAndRecovery` 通过系统入口打开 42、重投 42、热开 43，逐层返回，编辑并展开两层确认，关闭、持久化、终止进程、重新启动，再核对草稿与返回目标。Android 另验热开 PID、强停后 PID 变化与根页退出。iOS 另验短程侧滑取消。`reverse` 与 `ResidentUITests.testEditedFieldSurvivesTwoFullReversals` 在 10,000 个常驻绘制节点外加一个操作按钮。第一个输入框追加 `88`，逆序后原输入框离开可见区，第二次逆序后从宿主字段读到 `工单 088`。移动端这里只核对可见控件，完整逐行比对见下文。

| 宿主 | 进程恢复 | 逆序后 | 再次逆序后 |
| --- | --- | --- | --- |
| Android 36 模拟器 | [草稿](android-restored.png) | [末行到顶](android-reversed.png) | [编辑值](android-edited.png) |
| iOS 26.5 模拟器 | [草稿](ios-restored.png) | [末行到顶](ios-reversed.png) | [编辑值](ios-edited.png) |

## 场景、实现与观察值

下表的测试名取自 `gates/raw.json` 的 `results[].name`。双引擎同名用例省略 `chromium-` 和 `webkit-` 前缀。对照为 [标准分支的 9703912 基线](https://github.com/fei-bai-inc/sinex/blob/ca02a2aa41bed40fea2957669f9b106b5d964032/docs/results/complex/README.md)，该次 2 项本地通过，9 项失败。两份 `inputs` 里只有 `scripts/test-orders.mjs` 的摘要不同。标准脚本、计分器、预算、场景与根锁文件的摘要一致。

| 场景 | 实现与测试名 | 本地结果和边界 |
| --- | --- | --- |
| N1 | `route-stack.tsx`、`mini.ts`。`same-path-independent-pushes`、`double-submit-before-ack`、`page-stack-query-rejection`、`history` | 同路径独立入栈，返回由错误的 `/` 变为 `/order/42`。确认前双击调用 2 → 1 次。替换后拒绝保持 C，随后按 B1、A 顺序返回，根页不动。 |
| N2 | `system-navigation.ts`、原生 `navigation.rs`、Android 与 iOS 入口、`examples/orders/main.tsx`。`guarded-link`、`dispatch-link`、`page-dialects` | 授权、重复投递、非法 ID、中文及字面 `%2F` 通过。两引擎从已落库链接读到 `Linked order`。[Chromium 深链](gates/chromium-dispatch-link.png)。 |
| S1 | `RouteStack`、保活与快照、`retained-100`、`restore-100`、`dispatch-1.0-to-1.1` | 4,000 条筛选，头插或删除锚点，每组 100 次有效返回、50 条 SQLite 记录。另验保存与取消、草稿、业务键与行内偏移。[工单重开](gates/orders-chromium.png)。 |
| S2 | 可见路由独占交互，`layers-tab`、`layers-return` | 两引擎在旋转后从 Cancel 按 Tab 到 Send，底层无命中，两次 Esc 分别关闭一层。[WebKit 双层弹窗](gates/webkit-layers-return.png)。真机输入法与读屏待测。 |
| S3 | `mini.ts`、`createOutbox`、`late-input-after-host-reuse`、`late-reply-after-unload`、`external-runtime` | 同宿主复用后旧输入不再把 `new` 改为 `stale`。独立 HTTP 用例 `write survives lost HTTP acknowledgement` 中服务端接到两次请求，按业务键只写一条。每个存储键只允许一个待确认写，服务端仍须执行幂等约束。 |
| V1 | `10000-fixed`、`10000-mixed`、`100000-fixed`、`100000-mixed`、`window-tail` | 四组回放峰值各 36 行。两引擎的 10 万行尾部各挂载 28 行，18 行可见，末行可点击。[尾部](gates/chromium-window-tail.png)。 |
| V2 | `portable/scene.ts`、`depth-0-nodes-*`、`depth-32-nodes-*`、`mount-*` | 两种深度的 100、1,000、5,000、10,000 档连续通过本地正确性与字节预算，头插后 10,001。依次编辑、单改、改 1%、10%、全量时绘制变化量为 1、1、100、1,000、10,000。卸载移除 10,001，保留 0。最高档未测到首个越界点。 |
| F1 | `binary.ts`、`mini-delivery.ts`。`replay-direct`、`replay-coalesce`、`dropped-ack`、`transport-write-failure`、`first-difference` | 错版直送从 4,292 B 降到零写入。超限时两通道都以错误页和恢复页代替 1,050,196 B 补丁，分别写 298、320 B。丢确认后在 1,000 ms 检查点恢复。故意逆序定位到 `keyed reorder · nodes[0].id expected 3, received 12`。 |
| L1 | `createPager` 另测取消、同游标重试和迟到响应。标准 `batch-*`、`image-failure`、`dispatch-1.0-to-1.1` | 首批 20 条在第二批被阻塞时已可点击，11 个请求到第 10,000 条。2,097,151 与 2,097,152 B 接受，2,097,153 B 拒绝。超时、空态、图片失败、返回取消和重试均通过。[首批](gates/webkit-batch-many.png)。 |
| L2 | 微信 `miniprogram.ts`、`verify.ts`。`routes-*-cold`、`routes-*-private`、`wcc-wcsc-*`、`missing`、`wrong-version`、`whole-build-upgrade-rollback` | 2、20、100 路由主包分别从 258,112、297,454、471,653 B 变为 261,116、262,638、269,438 B。最大分包 3,261 B。首页只初始化 0，冷开末页分别只初始化 1、19、99。缺包和混版出现 Retry，整包显示 v1 → v2 → v1。取消预取另见 `tests/subpackages.test.mjs`。 |
| X1 | `portable/measured-rows.ts`、Web 滚动列。`tabs-eviction`、`independent-column-scroll`、`late-image-font-anchor` | 两引擎滚左列 4,000 px，右侧首行从错误的 `right100` 恢复为 `right0`。第 99 行变高并换字号后，第 100 行的位移从 88 px 降到 0。[滚动列](gates/webkit-independent-column-scroll.png)。 |

## 跨宿主回读和生态

- `npm run test:workflow` 使用同一份 [Workflow](../../../tests/fixtures/Workflow.tsx) 和 390 × 844、比例 2 的视口。[13 个有序状态](workflow.json)覆盖筛选、详情、编辑、两层确认、草稿、重建和两次返回。Chromium、WebKit 和 macOS 原生 QuickJS/SX 解码结果逐步对照生成的微信 Page，三组均输出 `13 ordered scenes match`。核对顺序、角色、文本、标签、控件状态、几何和内容高度。Page 在新 JS 上下文重建，浏览器重载，桌面起第二个进程。保存需应用调用 `checkpoint()` 并持久化，再用相同账号作用域校验恢复。[Chromium](workflow-chromium.png)和 [WebKit](workflow-webkit.png) 都显示 `广州 %2F +?#`。
- `npm run test:resident` 在微信 WCC 编译模板、Chromium 和 WebKit 中分别输出四次 `10000 rows checked`。[四阶段回读](readback.json)核对各行值、图片、角色、纵坐标及 2,500 个输入 ID。微信四次补丁 686,726、53、686,178、686,178 B。[Chromium](chromium-edited.png)和 [WebKit](webkit-edited.png) 保留两次逆序后的输入。桌面原生另对两种深度、四档数量逐行核对首挂和编辑。深度 32 的万节点单次首挂 346,354 µs、编辑 60,129 µs，计至宿主回读，未测屏幕呈现。
- `npm run test:ecosystem -- "$lab/scripts/complex/gates.mjs"` 的[锁定版本和操作](ecosystem.json)为 React 19.3.1、30 包 × 2 引擎。21 个包走共享渲染器的 Web 宿主，9 个走 DOM，其中 `@react-navigation/native` 在 Web 依赖环境运行。每包核对渲染、更新、交互和卸载。PR #4 的 `majority` 对状态、数据、表单与国际化、路由、组件各判 6 通过、0 失败、4 未测。共 20 包未测，范围限上述版本和 API，不能推算 npm 市占率或每个库在手机及小程序上的兼容率。保留标准入口原始 `claims.ecosystem`。

## 大首屏与常驻容量

[基线原始记录](https://github.com/fei-bai-inc/sinex/blob/ca02a2aa41bed40fea2957669f9b106b5d964032/docs/results/complex/raw.json)及[候选原始记录](gates/raw.json)的运行环境均为 Apple M2 Max、Darwin 27.2、Node 26.11.1、Chromium 145.0.7632.6、WebKit 26.0。相同标准脚本与视口，测试应用随实现重新打包。以下为各一次从导航起点到断言成功的毫秒数，含驱动开销。两次未交错，单次差异无法证明提速。

| 路径 | 引擎 | 基线 | 候选 |
| --- | --- | --- | --- |
| V2 一次挂载 10,000 个节点，挂载 / 首图解码 / 编辑 | Chromium | 764.3 / 778.4 / 871.1 | 709.3 / 722.8 / 812.6 |
| 同上 | WebKit | 2,096 / 3,379 / 4,227 | 714 / 732 / 903 |
| L1 首批 20 行，首批可见 / 选择成功 / 10,000 行到齐 | Chromium | 60.2 / 75.4 / 219.6 | 67.3 / 85.3 / 244 |
| 同上 | WebKit | 107 / 515 / 1,187 | 85 / 140 / 281 |

候选 V2 的 100 / 1,000 / 5,000 / 10,000 档编辑断言分别在 Chromium 117.5 / 161.2 / 523 / 812.6 ms、WebKit 145 / 282 / 818 / 903 ms 完成。Chromium 万节点记录到 151、493、442 ms 三个长任务。WebKit 没有长任务接口数据。L1 两引擎首个内容绘制分别为 56 和 47 ms。两条路径负载不同，分页的首次选择不代表万节点同时可交互。候选这次采样与其他宿主回归有重叠，不能据此归因单次速度差异。

本地 F1 的 11 步轨迹直送 11 次、合并 5 次，合并模式最大待确认数 3。V2 深树首挂 SX 为 751,422 B、微信模拟补丁为 686,496 B，编辑分别为 117、52 B。全程最大 SX 为 751,515 B。首个超出设备内存或输入预算的档位未知，不能从这些数值换算设备帧率。

## 万节点同机配对

[首轮数据](resident.json)与[反序复测](resident-repeat.json)固定 `ddfaacf2` 为 A 和 AA，`7cdaf67` 为 B。三个进程都从同一份 [React 夹具](../../../tests/bench/resident.jsx) 和锁文件打生产包。机器为 Apple M2 Max，Darwin 27.2，Node 26.11.1。每阶段 10 个区组，各版本每组跑 3 个新进程，起始位置轮转，复测调转顺序。每次挂载 10,000 节点、32 层嵌套，输入框、图片、文本比例 1∶1∶2。每组的第一个进程还执行全部变更。检查变化量、保留量、顺序长度及逆序后输入框内容。

下表均为中位数，单位 ms。耗时从操作开始计至同步返回，包含 React、布局、DisplayList、SX 编码、微信模拟 Page 的 JSON 序列化、解析和回写。CPU 为同区间进程 user + system。挂载、输入和卸载各 30 次，其余各 10 次。卸载含 20 次输入后卸载和 10 次全序列后卸载。以下结果只能用于分析这段代码，未测屏幕刷新、设备 PSS 或系统冷启动。

| 操作 | 首轮耗时 A → B | 复测耗时 A → B | 首轮 CPU A → B | 复测 CPU A → B |
| --- | --- | --- | --- | --- |
| 挂载 | 54.00 → 57.68 | 50.34 → 52.63 | 100.79 → 109.41 | 96.71 → 102.67 |
| 受控输入 | 6.24 → 6.05 | 6.03 → 5.39 | 13.02 → 12.90 | 12.56 → 11.69 |
| 单改 | 19.54 → 10.69 | 18.55 → 10.26 | 42.77 → 24.54 | 41.03 → 24.45 |
| 改 1% | 16.11 → 7.59 | 15.47 → 7.40 | 30.40 → 12.92 | 30.16 → 12.65 |
| 改 10% | 20.78 → 13.47 | 18.77 → 13.70 | 34.47 → 33.74 | 33.21 → 32.67 |
| 改全部 | 56.29 → 57.84 | 50.77 → 55.22 | 104.28 → 115.69 | 102.62 → 114.18 |
| 头插 | 53.84 → 43.43 | 50.55 → 43.39 | 101.32 → 78.17 | 95.86 → 78.09 |
| 逆序 | 544.09 → 217.47 | 520.00 → 210.62 | 561.78 → 233.02 | 550.19 → 223.07 |
| 卸载 | 8.14 → 9.53 | 6.94 → 8.48 | 17.20 → 22.40 | 15.58 → 20.16 |

各操作的 SX 和补丁最大字节数前后一致。操作结束时的 RSS 采样最大值分别为 179.07 → 158.82 MiB、177.66 → 158.21 MiB。没有删除异常值。首轮最慢挂载 240.04 → 621.60 ms，复测 88.17 → 83.37 ms。复测 A 最慢逆序达 2,054.94 ms。每种操作都保留 `aWorstMs`、`aaWorstMs`、`bWorstMs` 和进程原始记录。

此前的 [21573ae](resident-21573ae.json)、[b538cf4](resident-b538cf4.json)、[cfb7fca](resident-cfb7fca.json)、[973cc61 首轮](resident-973cc61.json)和[复测](resident-973cc61-repeat.json)都保留。`973cc61` 的 1% 更新 CPU 两次增加 17.6%、21.0%，超过相应的 10% 与 11.7% 界线。父组件重新创建等值内联样式会让每个叶节点重新渲染。`7cdaf67` 用 React `memo` 比较文本、图片、输入框的属性和值，保留主题更新和替换事件处理器的行为。该指标两轮分别下降 57.5%、58.0%。两轮 CPU 噪声为 37.4%、16.1%。

挂载、全改、卸载的 CPU 中位数都上升。全改分别增加 10.9%、11.3%，卸载增加 30.2%、29.4%。这两项的 A/AA 相对差 P95 分别为 33.8%、15.6% 及 77.6%、64.4%。复测逆序耗时的同版噪声达 199.1%。这些数据无法排除回退，也不满足 SOTA 所需的 ≤ 10% 噪声。真机判定仍需三档发布包和对照实现的逐帧记录。

## 其他独立检查

| 命令 | 本机观察 |
| --- | --- |
| 复跑段中的十个 `node --test` 文件 | 77 通过，0 失败，0 跳过。`inline styles preserve theme defaults, controlled fields and new callbacks` 另验主题切换、显式空值、回调替换与受控回读。`indexed input admits exactly 1 MiB of escaped JSON and recovers after one byte over` 核对转义字段达到 1 MiB 时接受，多一字节显示错误，下一次合法更新恢复整页。 |
| `npm run test:wechat`、`npm run test:wechat:pages` | [Studio](wechat.json) 入口 214,963 B，距原上限 215,040 B 还剩 77 B，首包补丁 4,650 B，计数更新 19 B。[两页](mini-pages.json)各 51 B 入口，共享 JS 184,635 B，push、copy、replace、back 通过。 |
| `npm run test:mini:scenes` | 五种小程序的 `indexed`、`rows` 各 65 个状态、5,045 个有序节点匹配，各 285 次调整与 15 次往返。 |
| `cargo test --locked --manifest-path packages/cli/native/Cargo.toml --lib --all-features navigation::` | `launch_before_attach_warm_reentry_and_root_back` 通过。标准套件另有 Rust `scene::` 6 项、SX 和 ACK 调度 14 项、编码与受控输入 3 项、五种 Page 的 9 项均通过。 |
| `node scripts/test-network.mjs --web-only`、`node scripts/test-restyle.mjs`、`node --test tests/react-native.test.mjs` | 联合探针和 Restyle 退出 0，RN 门面 5 项通过。各命令输出见标准套件 `router-hook-form-query`、`restyle`、`rn-facade`。 |
| `npm run check`、`cargo clippy --manifest-path packages/cli/native/Cargo.toml --locked --all-features --lib -- -D warnings` | 候选类型检查通过，Rust 变更后 Clippy 通过。导航和应用改动阶段另跑 14 个相关测试文件，76 通过、0 跳过，和后续回归有重叠。 |
| `npm run test:pack`、`npm run test:pack -- --react-native` | 两次均输出 `Packed CLI and SDK verified outside the monorepo`。未向 npm 发布。 |
| `npm run test:e2e`、`npm run test:mini:pixels`、`npm run test:report` | 样式比较及元组分配优化前独立运行。应用 22 项通过，像素与报告命令均退出 0。报告核对 Chromium 和 WebKit 的 1360、390、320 宽度。 |

微信两页、五种 Page、工单、万节点和生态检查曾串行执行，外层命令在万节点回读完成、生态面板尚未输出时达 320 秒超时。面板按复跑段的独立命令执行，耗时 22.72 秒，退出 0。

## 发布前缺少的证据

- 按[验收规程](https://github.com/fei-bai-inc/sinex/blob/ca02a2aa41bed40fea2957669f9b106b5d964032/docs/complex-ui-gates.md)仍缺低配 Android、中配 Android 和微信真机三档同提交的发布包、设备信息、事件、录像和独立复测。模拟器的强停重启没有覆盖系统低内存回收，软键盘、读屏、原生双列滚动及微信冷缓存切包仍需实测。
- 缺少这些设备上同负载的 Android View、React Native、Flutter 和手写微信对照，以及输入到呈现的时钟、帧间隔和 PSS。万节点是本地正确性与传输预算验证到的最高档。首个超预算档、可交互容量上限和性能排名都未确定。
- 固定脚本的 `claims.ecosystem`、`claims.consistency`、`claims.sota` 均为未验证。扩展面板只覆盖上述 30 个包在浏览器里的指定操作，不能据此判断其余 20 个包或真机宿主。

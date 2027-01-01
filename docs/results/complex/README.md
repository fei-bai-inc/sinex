# 复杂场景基线

按[验收规程](../../complex-ui-gates.md)执行 `npm run test:complex`，退出码 1。运行起点 `97039127188c07f03d4592f9c2f82b620c02f184`。保留[完整终端输出](console.txt)和[逐条原始记录](raw.json)，包括输入与编译器摘要、浏览器版本、命令、时序、计数、子进程输出、断言栈和截图摘要。

**PR 门禁失败，全场景放行失败。** 本地 2 项通过、9 项失败。放行 0 项通过、9 项失败、2 项未验证。通过的 V1、V2 只证明本地指定负载的正确性和字节预算。三档真机都没有本次提交的合格样本。

本次执行产生 125 条记录，102 条通过，23 条失败。包括 44 条回放与契约检查、44 条 Web 检查、12 条构建检查、3 条厂商编译、21 张工具截图和 1 条历史数据校验。缺失的证据在下表另列为未验证。一个场景可以有多条失败记录，一条失败记录也可能阻断多个场景，不能按通过比例放行。

| 场景 | 回放 | 产物 | Web | 厂商编译 | 工具截图 | 真机交互 | 设备预算 | 本地 | 放行 |
|---|---|---|---|---|---|---|---|---|---|
|N1 多实例栈与拒绝|失败|未验证|通过|未验证|通过|未验证|未验证|失败|失败|
|N2 冷暖深链与授权|通过|未验证|失败|未验证|通过|未验证|未验证|失败|失败|
|S1 工单往返与重建|通过|未验证|失败|未验证|未验证|未验证|未验证|失败|失败|
|S2 双层弹窗与返回|未验证|未验证|失败|未验证|通过|未验证|未验证|失败|失败|
|S3 异步隔离与回收|失败|未验证|失败|未验证|未验证|未验证|未验证|失败|失败|
|V1 窗口化与命中|通过|未验证|通过|未验证|通过|未验证|未验证|通过|未验证|
|V2 常驻混合树|通过|未验证|通过|未验证|通过|未验证|未验证|通过|未验证|
|F1 增量与背压|失败|未验证|未验证|未验证|未验证|未验证|未验证|失败|失败|
|L1 首批与故障恢复|未验证|未验证|失败|未验证|未验证|未验证|未验证|失败|失败|
|L2 路由分包与回退|未验证|失败|未验证|通过|未验证|未验证|未验证|失败|失败|
|X1 标签与动态行高|通过|未验证|失败|未验证|通过|未验证|未验证|失败|失败|

React 样本多数 **未验证**，跨端一致性 **失败**，性能 SOTA **未验证**。

## 反例与验证边界

下表数字均为 `raw.json` 中从 0 开始的 `results` 下标。可直接运行 `jq '.results[22,28,118]' docs/results/complex/raw.json` 查看错版帧、确认丢失和工单超时。

| 场景 | 本次观察 | 原始下标 |
|---|---|---|
| N1 | 同路径两次入栈后替换再返回，实际到了 `/`，预期 `/order/42`。确认前双击同一目标提交了 2 次。五种小程序 Page 回放与两浏览器历史操作通过。 | 30–32、39、69、117 |
| N2 | 两引擎授权与转义轨迹通过。写入工单并打开详情链接后，标题仍为 `Dispatch` 和 `Confirmed orders`。[查看 Chromium 页面](chromium-dispatch-link.png)。 | 41、43、71、73 |
| S1 | 保活和销毁重建各 100 次，分别返回 100 次、落库 50 条。WebKit 升级通过，Chromium 重开超时，缺该引擎最终截图。 | 33–34、118–120 |
| S2 | 两引擎逐层 Esc 退出均通过。WebKit 从 Cancel 按 Tab 后 `activeElement` 为 `BODY`，预期 Send。[查看确认层](webkit-layers-tab.png)。该反例只适用于本轮默认键盘设置。 | 45、47、75、77 |
| S3 | 新宿主与迟到响应隔离通过。复用同一宿主对象后旧输入把 `new` 改成 `stale`。另受工单重开超时阻断。 | 35–36、116、118–120 |
| V1 | 定高、混高的 1 万与 10 万行回放通过。两个浏览器在 10 万行尾部各挂载 28 行，18 行可见，逐行坐标一致，[末行可点击](chromium-window-tail.png)。 | 1–4、53、83 |
| V2 | 宽树、深树到 1 万节点均在本地字节上限内，未测到首个超限档。头插时达 10,001 个节点。两引擎编辑后全树比对通过。 | 5–20、54–58、84–88 |
| F1 | `DisplayList` 与合并通道拒绝错误版本，直送写出 4,292 字节，一致性失败。两个通道都发出 1,050,196 字节的超限补丁。丢失确认 1,000 ms 后应有 10 个绘制节点，实际为 9。写失败后重建及 Rust 场景测试通过。故意逆序能定位到 `nodes[0].id`。 | 21–29、113–115 |
| L1 | 两引擎首批 20 条可交互、分页至 1 万条、返回取消、超时及 2 MiB 边界均通过。[首批截图](chromium-batch-many.png)。工单重开超时阻断整体通过。 | 59–67、89–97、118–120 |
| L2 | 2、20、100 个路由均未拆包，进入首页就分别初始化 2、20、100 个模块。缺包抛 `ENOENT`，混入旧依赖显示 `v1 order 1`。整包升级回退和三次微信编译均通过。 | 98–112 |
| X1 | 标签淘汰恢复通过。两浏览器滚左列后右列首行也变成 `right100`。第 99 行变高并切换字号后第 100 行从 y=0 移至 88 px。[变化前](webkit-independent-column-scroll.png)和[变化后](webkit-late-image-font-anchor.png)。 | 37、49、51、79、81 |

**同一处超时阻断 S1、S3、L1。** `node scripts/test-orders.mjs --browser chromium` 在[关闭后重新开页](../../../scripts/test-orders.mjs#L127)等待 `load` 超过 30 秒，见 `results[118].data.stderr`。拆分进程后 WebKit 独立完成[升级与重开](orders-webkit.png)。先前两个引擎共用进程时，曾记录[两引擎均通过](dispatch-earlier-pass.json)，也记录了[同一操作超时](dispatch-timeout.json)。这两份子进程输出来自较早的测试提交，均不参与本次计数。尚无法据此判断超时原因或断言发生了数据丢失。

**单次计时只能定位瓶颈。** V2 的 1 万节点从导航到编辑断言成功，Chromium 为 871.1 ms，WebKit 为 4,227 ms。Chromium 记录到 166、534、501 ms 的长任务，WebKit 此项为 `null`。L1 的首批可见、首次选择、全部到达分别为 Chromium 60.2、75.4、219.6 ms 和 WebKit 107、515、1,187 ms。均含测试驱动开销，不进入真机性能比较。

**承诺范围。** Zustand、React Router、React Hook Form、TanStack Query 和 Restyle 的指定用法通过。固定面板其余 45 包未验证。`results[22]` 的错误版本写入直接阻断一致性。设备盘点 `adb devices -l` 只列出 `emulator-5582`（`sdk_gphone64_arm64`）。没有可用于同档配对和独立复测的真机轨迹。历史模拟器数据 `results[124]` 只作为档案校验。

## 真机证据与预算

每格依次列交互、设备预算、同档对照。原始索引为 `devices[场景][档位]`。

|场景|低档 Android|中档 Android|微信|
|---|---|---|---|
|N1|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|N2|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|S1|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|S2|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|S3|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|V1|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|V2|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|F1|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|L1|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|L2|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|
|X1|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|未验证 / 未验证 / 未验证|

## 负载边界

每档依次执行首挂、编辑、点改、比例更新、全量更新、头插、逆序和卸载。表中为各阶段最大字节，超出 1 MiB 即阻断。节点正确性和传输预算独立判定。

|树深|绘制节点|SX 字节|JSON 字节|整树|字节|
|---|---|---|---|---|---|
|0|100|7438|6471|通过|通过|
|0|1000|74264|65021|通过|通过|
|0|5000|375264|340244|通过|通过|
|0|10000|751515|686496|通过|通过|
|32|100|7438|6471|通过|通过|
|32|1000|74264|65021|通过|通过|
|32|5000|375264|340244|通过|通过|
|32|10000|751515|686496|通过|通过|

## React 分组

|组|通过|失败|未验证|判定|
|---|---|---|---|---|
|state|1|0|9|未验证|
|data|1|0|9|未验证|
|forms|1|0|9|未验证|
|routing|1|0|9|未验证|
|widgets|1|0|9|未验证|

工具截图仅指本次 Playwright 浏览器 PNG。厂商列仅指本次微信 WCC/WCSC。缺少对应层记录的单元格显示未验证。各门禁必需项、测量边界和重跑方法见[规程](https://github.com/fei-bai-inc/sinex/blob/97039127188c07f03d4592f9c2f82b620c02f184/docs/complex-ui-gates.md)。

## 原始结果索引

|编号|用例|层|结果|证据|
|---|---|---|---|---|
|G|`scoring-edges`|replay|通过|[`results[0]`](raw.json) |
|V1|`10000-fixed`|replay|通过|[`results[1]`](raw.json) |
|V1|`10000-mixed`|replay|通过|[`results[2]`](raw.json) |
|V1|`100000-fixed`|replay|通过|[`results[3]`](raw.json) |
|V1|`100000-mixed`|replay|通过|[`results[4]`](raw.json) |
|V2|`depth-0-nodes-100`|replay|通过|[`results[5]`](raw.json) |
|V2|`depth-0-nodes-100-bytes`|replay|通过|[`results[6]`](raw.json) |
|V2|`depth-0-nodes-1000`|replay|通过|[`results[7]`](raw.json) |
|V2|`depth-0-nodes-1000-bytes`|replay|通过|[`results[8]`](raw.json) |
|V2|`depth-0-nodes-5000`|replay|通过|[`results[9]`](raw.json) |
|V2|`depth-0-nodes-5000-bytes`|replay|通过|[`results[10]`](raw.json) |
|V2|`depth-0-nodes-10000`|replay|通过|[`results[11]`](raw.json) |
|V2|`depth-0-nodes-10000-bytes`|replay|通过|[`results[12]`](raw.json) |
|V2|`depth-32-nodes-100`|replay|通过|[`results[13]`](raw.json) |
|V2|`depth-32-nodes-100-bytes`|replay|通过|[`results[14]`](raw.json) |
|V2|`depth-32-nodes-1000`|replay|通过|[`results[15]`](raw.json) |
|V2|`depth-32-nodes-1000-bytes`|replay|通过|[`results[16]`](raw.json) |
|V2|`depth-32-nodes-5000`|replay|通过|[`results[17]`](raw.json) |
|V2|`depth-32-nodes-5000-bytes`|replay|通过|[`results[18]`](raw.json) |
|V2|`depth-32-nodes-10000`|replay|通过|[`results[19]`](raw.json) |
|V2|`depth-32-nodes-10000-bytes`|replay|通过|[`results[20]`](raw.json) |
|F1 C|`replay-direct`|replay|通过|[`results[21]`](raw.json) |
|F1 C|`direct-wrong-version`|replay|失败|[`results[22]`](raw.json) AssertionError [ERR_ASSERTION]: Missing expected exception.|
|F1|`direct-oversized`|replay|失败|[`results[23]`](raw.json) AssertionError [ERR_ASSERTION]: oversized setData: 1050196 bytes|
|F1 C|`replay-coalesce`|replay|通过|[`results[24]`](raw.json) |
|F1 C|`coalesce-wrong-version`|replay|通过|[`results[25]`](raw.json) |
|F1|`coalesce-oversized`|replay|失败|[`results[26]`](raw.json) AssertionError [ERR_ASSERTION]: oversized setData: 1050196 bytes|
|F1|`transport-write-failure`|replay|通过|[`results[27]`](raw.json) |
|F1|`dropped-ack`|replay|失败|[`results[28]`](raw.json) Error: Sinex adapter · missing ACK, recover latest edit or report transport failure · paint count expected 10, received 9|
|C|`first-difference`|replay|通过|[`results[29]`](raw.json) |
|N1 N2|`page-stack-query-rejection`|replay|通过|[`results[30]`](raw.json) |
|N1|`same-path-independent-pushes`|replay|失败|[`results[31]`](raw.json) AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:|
|N1|`double-submit-before-ack`|replay|失败|[`results[32]`](raw.json) AssertionError [ERR_ASSERTION]: one unresolved navigation per target|
|S1|`retained-100`|replay|通过|[`results[33]`](raw.json) |
|S1|`restore-100`|replay|通过|[`results[34]`](raw.json) |
|S3|`late-reply-after-unload`|replay|通过|[`results[35]`](raw.json) |
|S3|`late-input-after-host-reuse`|replay|失败|[`results[36]`](raw.json) AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:|
|X1|`tabs-eviction`|replay|通过|[`results[37]`](raw.json) |
|N1|`chromium-history-png`|screenshot|通过|[`results[38]`](raw.json) [PNG](chromium-history.png)|
|N1|`chromium-history`|web|通过|[`results[39]`](raw.json) |
|N2|`chromium-guarded-link-png`|screenshot|通过|[`results[40]`](raw.json) [PNG](chromium-guarded-link.png)|
|N2|`chromium-guarded-link`|web|通过|[`results[41]`](raw.json) |
|N2|`chromium-dispatch-link-png`|screenshot|通过|[`results[42]`](raw.json) [PNG](chromium-dispatch-link.png)|
|N2|`chromium-dispatch-link`|web|失败|[`results[43]`](raw.json) AssertionError [ERR_ASSERTION]: expected detail for 12345678-1234-1234-1234-123456789012, got Dispatch,Confirmed orders|
|S2|`chromium-layers-tab-png`|screenshot|通过|[`results[44]`](raw.json) [PNG](chromium-layers-tab.png)|
|S2|`chromium-layers-tab`|web|通过|[`results[45]`](raw.json) |
|S2|`chromium-layers-return-png`|screenshot|通过|[`results[46]`](raw.json) [PNG](chromium-layers-return.png)|
|S2|`chromium-layers-return`|web|通过|[`results[47]`](raw.json) |
|X1|`chromium-independent-column-scroll-png`|screenshot|通过|[`results[48]`](raw.json) [PNG](chromium-independent-column-scroll.png)|
|X1|`chromium-independent-column-scroll`|web|失败|[`results[49]`](raw.json) AssertionError [ERR_ASSERTION]: wheel over left list moved the right list|
|X1|`chromium-late-image-font-anchor-png`|screenshot|通过|[`results[50]`](raw.json) [PNG](chromium-late-image-font-anchor.png)|
|X1|`chromium-late-image-font-anchor`|web|失败|[`results[51]`](raw.json) AssertionError [ERR_ASSERTION]: late measurement moved the order anchor|
|V1|`chromium-window-tail-png`|screenshot|通过|[`results[52]`](raw.json) [PNG](chromium-window-tail.png)|
|V1|`chromium-window-tail`|web|通过|[`results[53]`](raw.json) |
|V2|`chromium-mount-100`|web|通过|[`results[54]`](raw.json) |
|V2|`chromium-mount-1000`|web|通过|[`results[55]`](raw.json) |
|V2|`chromium-mount-5000`|web|通过|[`results[56]`](raw.json) |
|V2|`chromium-mount-10000-png`|screenshot|通过|[`results[57]`](raw.json) [PNG](chromium-mount-10000.png)|
|V2|`chromium-mount-10000`|web|通过|[`results[58]`](raw.json) |
|L1|`chromium-image-failure`|web|通过|[`results[59]`](raw.json) |
|L1|`chromium-batch-under`|web|通过|[`results[60]`](raw.json) |
|L1|`chromium-batch-exact`|web|通过|[`results[61]`](raw.json) |
|L1|`chromium-batch-over`|web|通过|[`results[62]`](raw.json) |
|L1|`chromium-batch-empty`|web|通过|[`results[63]`](raw.json) |
|L1|`chromium-batch-timeout`|web|通过|[`results[64]`](raw.json) |
|L1|`chromium-batch-many-png`|screenshot|通过|[`results[65]`](raw.json) [PNG](chromium-batch-many.png)|
|L1|`chromium-batch-many`|web|通过|[`results[66]`](raw.json) |
|L1|`chromium-batch-cancel`|web|通过|[`results[67]`](raw.json) |
|N1|`webkit-history-png`|screenshot|通过|[`results[68]`](raw.json) [PNG](webkit-history.png)|
|N1|`webkit-history`|web|通过|[`results[69]`](raw.json) |
|N2|`webkit-guarded-link-png`|screenshot|通过|[`results[70]`](raw.json) [PNG](webkit-guarded-link.png)|
|N2|`webkit-guarded-link`|web|通过|[`results[71]`](raw.json) |
|N2|`webkit-dispatch-link-png`|screenshot|通过|[`results[72]`](raw.json) [PNG](webkit-dispatch-link.png)|
|N2|`webkit-dispatch-link`|web|失败|[`results[73]`](raw.json) AssertionError [ERR_ASSERTION]: expected detail for 12345678-1234-1234-1234-123456789012, got Dispatch,Confirmed orders|
|S2|`webkit-layers-tab-png`|screenshot|通过|[`results[74]`](raw.json) [PNG](webkit-layers-tab.png)|
|S2|`webkit-layers-tab`|web|失败|[`results[75]`](raw.json) Error: expect(locator).toBeFocused() failed|
|S2|`webkit-layers-return-png`|screenshot|通过|[`results[76]`](raw.json) [PNG](webkit-layers-return.png)|
|S2|`webkit-layers-return`|web|通过|[`results[77]`](raw.json) |
|X1|`webkit-independent-column-scroll-png`|screenshot|通过|[`results[78]`](raw.json) [PNG](webkit-independent-column-scroll.png)|
|X1|`webkit-independent-column-scroll`|web|失败|[`results[79]`](raw.json) AssertionError [ERR_ASSERTION]: wheel over left list moved the right list|
|X1|`webkit-late-image-font-anchor-png`|screenshot|通过|[`results[80]`](raw.json) [PNG](webkit-late-image-font-anchor.png)|
|X1|`webkit-late-image-font-anchor`|web|失败|[`results[81]`](raw.json) AssertionError [ERR_ASSERTION]: late measurement moved the order anchor|
|V1|`webkit-window-tail-png`|screenshot|通过|[`results[82]`](raw.json) [PNG](webkit-window-tail.png)|
|V1|`webkit-window-tail`|web|通过|[`results[83]`](raw.json) |
|V2|`webkit-mount-100`|web|通过|[`results[84]`](raw.json) |
|V2|`webkit-mount-1000`|web|通过|[`results[85]`](raw.json) |
|V2|`webkit-mount-5000`|web|通过|[`results[86]`](raw.json) |
|V2|`webkit-mount-10000-png`|screenshot|通过|[`results[87]`](raw.json) [PNG](webkit-mount-10000.png)|
|V2|`webkit-mount-10000`|web|通过|[`results[88]`](raw.json) |
|L1|`webkit-image-failure`|web|通过|[`results[89]`](raw.json) |
|L1|`webkit-batch-under`|web|通过|[`results[90]`](raw.json) |
|L1|`webkit-batch-exact`|web|通过|[`results[91]`](raw.json) |
|L1|`webkit-batch-over`|web|通过|[`results[92]`](raw.json) |
|L1|`webkit-batch-empty`|web|通过|[`results[93]`](raw.json) |
|L1|`webkit-batch-timeout`|web|通过|[`results[94]`](raw.json) |
|L1|`webkit-batch-many-png`|screenshot|通过|[`results[95]`](raw.json) [PNG](webkit-batch-many.png)|
|L1|`webkit-batch-many`|web|通过|[`results[96]`](raw.json) |
|L1|`webkit-batch-cancel`|web|通过|[`results[97]`](raw.json) |
|L2|`routes-2-cold`|build|通过|[`results[98]`](raw.json) |
|L2|`routes-2-split`|build|失败|[`results[99]`](raw.json) AssertionError [ERR_ASSERTION]: private order pages must ship outside the main package|
|L2|`routes-2-private`|build|失败|[`results[100]`](raw.json) AssertionError [ERR_ASSERTION]: private routes evaluated while entering Home|
|L2|`wcc-wcsc-2`|vendor|通过|[`results[101]`](raw.json) |
|L2|`missing`|build|失败|[`results[102]`](raw.json) node:fs:624|
|L2|`wrong-version`|build|失败|[`results[103]`](raw.json) AssertionError [ERR_ASSERTION]: expected recovery UI, received v1 order 1|
|L2|`whole-build-upgrade-rollback`|build|通过|[`results[104]`](raw.json) |
|L2|`routes-20-cold`|build|通过|[`results[105]`](raw.json) |
|L2|`routes-20-split`|build|失败|[`results[106]`](raw.json) AssertionError [ERR_ASSERTION]: private order pages must ship outside the main package|
|L2|`routes-20-private`|build|失败|[`results[107]`](raw.json) AssertionError [ERR_ASSERTION]: private routes evaluated while entering Home|
|L2|`wcc-wcsc-20`|vendor|通过|[`results[108]`](raw.json) |
|L2|`routes-100-cold`|build|通过|[`results[109]`](raw.json) |
|L2|`routes-100-split`|build|失败|[`results[110]`](raw.json) AssertionError [ERR_ASSERTION]: private order pages must ship outside the main package|
|L2|`routes-100-private`|build|失败|[`results[111]`](raw.json) AssertionError [ERR_ASSERTION]: private routes evaluated while entering Home|
|L2|`wcc-wcsc-100`|vendor|通过|[`results[112]`](raw.json) |
|F1 C|`sx-and-ack-schedules`|replay|通过|[`results[113]`](raw.json) |
|F1 C|`sx-encoder`|replay|通过|[`results[114]`](raw.json) |
|F1 C|`scene-rust`|replay|通过|[`results[115]`](raw.json) |
|S3|`external-runtime`|replay|通过|[`results[116]`](raw.json) |
|N1 N2|`page-dialects`|replay|通过|[`results[117]`](raw.json) |
|S1 S3 L1|`chromium-dispatch-1.0-to-1.1`|web|失败|[`results[118]`](raw.json) AssertionError [ERR_ASSERTION]: chromium-dispatch-1.0-to-1.1 failed, see stdout and stderr|
|S1 S3 L1|`webkit-dispatch-1.0-to-1.1`|web|通过|[`results[119]`](raw.json) |
|S1 S3 L1|`orders-webkit-png`|screenshot|通过|[`results[120]`](raw.json) [PNG](orders-webkit.png)|
|R C|`router-hook-form-query`|web|通过|[`results[121]`](raw.json) |
|R C|`restyle`|web|通过|[`results[122]`](raw.json) |
|R|`rn-facade`|replay|通过|[`results[123]`](raw.json) |
|P|`recorded-emulator-only`|archive|通过|[`results[124]`](raw.json) |

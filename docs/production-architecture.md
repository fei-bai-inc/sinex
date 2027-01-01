# Sinex 跨平台框架架构设计

**设计提案** · 现有实现以 [ddfaacf2](https://github.com/fei-bai-inc/sinex/tree/ddfaacf250808e15fafbe58dbf392a9c63fc3f39) 为准。文中的目标结构、接口草图和迁移步骤供评审，尚未实施。

设计前提原文

```text
1.全都兼容，方便扩展新平台  2.公开npm 3.开源可用 4.跟框架无关
```

**架构决定**。一套 React 渲染器生成与平台无关的布局增量。每个平台提供构建驱动、宿主入口和系统能力实现。CLI 在构建时决定装配什么，运行时只加载当前目标的代码。新增平台可以单独发 npm 包，应用显式注册它。平台名不参与布局、事件分派或设备调用的核心逻辑。

## 1. 总体架构

```mermaid
flowchart TB
  subgraph build[构建机 · Node]
    C[sinex.config.ts] --> R[目标注册表]
    P[内置与外部平台包] --> R
    R --> B[编译计划 BuildPlan]
    B --> D[所选目标的构建驱动]
    A[应用源码与资源] --> D
  end
  D -->|脚本、模板、资源或原生工程| H[目标宿主入口]
  subgraph run[目标设备 · 一个窗口或页面]
    H -->|创建与释放| S[Surface]
    H -->|注入| T[Runtime]
    U[业务组件] -->|React| S
    S --> L[Scene 测量与布局]
    L -->|Frame| V[Adapter]
    V -->|增量更新| W[平台视图]
    W -->|输入和窗口事件| S
    U -->|useRuntime| T
    T -->|Transport| M[平台能力模块]
    M -->|异步结果| T
  end
```

图中箭头表示调用或构建产物的传递。代码依赖向内收敛。React 层只认识协议和 Runtime 接口，平台实现依赖这些接口。CLI 的 Node 依赖、编译器和其他目标的宿主不进入应用脚本。一个原生工程可以同时包含 JS 脚本和编译后的 Rust 宿主。

### 1.1 模块落点与所有权

```text
packages/
  sinex/src/                         npm 包 sinex
    index.ts, react-native.tsx       应用组件与 RN 子集入口
    renderer.ts, portable/scene.ts   React 协调、场景树、测量、增量
    portable/protocol.ts             Frame、Paint、Viewport、Adapter、Surface
    runtime.ts, navigation.ts        能力调用与应用路由
    web.ts, canvas.ts, mini.ts       JS 宿主入口与视图适配器
    native.ts, binary.ts             原生宿主入口与 SX 编码
    testing.ts, conformance.tsx      无界面测试与平台一致性验证
  cli/src/                           npm 包 @sinex/cli
    commands.ts, config.ts           解析命令与配置
    registry.ts, plan.ts             新建，解析目标并生成不可变构建计划
    variants.ts, assets.ts, fonts.ts 共用的依赖解析与资源处理
    web.ts, miniprogram.ts, native.ts 内置驱动，改为消费同一份计划
  cli/native/src/                    随 CLI 分发的 Rust 源码
    worker.rs, scene.rs, gpu.rs      JS 执行、帧解码与呈现
    modules.rs                       新建，静态模块注册、授权和回复
框架仓库外/
  平台包/build                       Node 构建驱动与目标声明
  平台包/runtime                     设备入口、Adapter、Transport
  平台包/host                        可选，平台工程模板与系统绑定
```

| 模块       | 只拥有这些状态                                             | 对外边界                                                                                                                                     |
| ---------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 应用       | 业务状态、路由和数据                                       | 使用 [sinex](../packages/sinex/src/index.ts)、[RN 子集](react-native.md) 或平台专属入口。共享页面用组件和 Hooks                              |
| 渲染器     | 每个 Surface 的 React 根、活跃节点、脏集合、布局和提交序号 | [createSurface](../packages/sinex/src/renderer.ts#L112-L176) 接收 Adapter 和 Viewport。布局完成后只向外提交 Frame                            |
| 视图适配器 | 每个 Surface 的宿主节点映射、绘制顺序和待确认帧            | [Adapter.commit](../packages/sinex/src/portable/protocol.ts#L108-L127) 接收帧。事件通过 Surface 回传。宿主保留像素、输入法、焦点和系统语义树 |
| 能力桥     | 每个 Runtime 的请求编号、超时、取消和在途调用              | [Operations 与 Transport](../packages/sinex/src/runtime.ts#L34-L114) 传递调用和结果。实现负责授权与资源释放                                  |
| 平台包     | 平台 SDK、工具链、模板和设备入口                           | 构建驱动生成入口并选择 Adapter 与 Transport。二者可以独立替换，例如沿用 Canvas 绘制，只新增设备存储                                          |

**边界约束**。`sinex` 不能导入 `@sinex/cli`。Node 只从公开子路径取协议、字段表和测试工具。平台包的 `/build` 与 `/runtime` 分开导出。运行时路径不得反向导入构建入口。`sinex/dom` 保留为浏览器专用入口。[portable.ts](../packages/cli/src/portable.ts#L57-L64) 已检查 react-dom，后续用同一份依赖图检查 Node 内置模块、重复的 React 和误打包的其他宿主。

## 2. 构建架构，平台只注册一次

**现状**。[CLI](../packages/cli/src/commands.ts#L121-L190) 分别派发 Web、verify、probe 和 portable，[portable](../packages/cli/src/portable.ts#L90-L130) 再判断方言、插件和原生目标。[variants](../packages/cli/src/variants.ts#L10-L27)、[watch](../packages/cli/src/watch.ts#L41-L46) 和 [RN Platform.select](../packages/sinex/src/react-native.tsx#L42-L50) 分别判断平台族。现有 [TargetPlugin](../packages/cli/src/index.ts#L130-L143) 只提供 build。第三方可以输出脚本，却无法通过同一声明获得原生文件回退、工具链检查和宿主验证。

**目标**。在 CLI 内把现有配置归一到一个注册表。保留内置目标、`miniPrograms` 和 `plugins` 的使用方式，新增可完整描述平台的 `platforms`。内置驱动与第三方驱动使用同一调用协议。以下是拟新增的类型草图。

```ts
type Action = 'build' | 'sync' | 'dev' | 'preview' | 'verify' | 'probe' | 'doctor'

type BuildPlan = Readonly<{
  target: string
  variants: readonly string[]
  action: Action
  release: boolean
  entries: readonly Readonly<{ route: string; source: string; group: string }>[]
  runtimeEntry: string
  modules: readonly string[]
}>

interface BuildContext {
  readonly root: string
  readonly outDir: string
  readonly config: SinexConfig
  watch(path: string): void
  report(result: { check: string; passed: boolean; detail: string }): void
  bundle(input: { entry: string; bootstrap: string; format: 'iife' | 'cjs' }): Promise<Uint8Array>
}

interface PlatformDriver {
  name: string
  apiVersion: 1
  fallback: readonly string[]
  runtimeEntry: string
  build(plan: BuildPlan, ctx: BuildContext): Promise<void>
  actions?: Partial<
    Record<Exclude<Action, 'build'>, (plan: BuildPlan, ctx: BuildContext) => Promise<void>>
  >
}
```

1. **发现**。每次读取配置后创建局部注册表，从内置描述、应用显式导入的方言和插件构造驱动。校验名称、重复注册、接口版本和支持的命令。禁止扫描并执行所有已安装包。`targets` 直接列出该表。无目标的 `verify` 和 `probe` 保持现有小程序集合，指定目标时按驱动派发。`doctor` 无参数保留环境概览，指定目标时只检查对应工具链。
2. **解析**。一次算出 `variants = [target, ...fallback]`。Android 对项目内无扩展名相对引用依次尝试 `.android.tsx`、`.native.tsx` 对应的各组扩展名，再回到通用实现。Vite 和 esbuild 共享条件与监听路径。注入 `SINEX_TARGET` 和回退列表，RN 的 `Platform.select` 按相同顺序查找再取 default。保留 [variants.ts](../packages/cli/src/variants.ts#L27-L47) 对依赖目录的隔离。
3. **构图**。把首页（逻辑路由 `/`）、其他路由和分包入口解析成 entries，把必选能力解析成平台实现。只有显式声明的可选实现参与构建。驱动决定入口代码、资源转换和原生工程生成。CLI 统一提供依赖跟踪、临时输出目录和产物清单。ctx.bundle 将选定入口的默认导出绑定为 App，再编译 bootstrap。`BuildPlan` 只保存可序列化数据，函数和系统句柄留在驱动及上下文。
4. **执行**。build 调驱动主入口，其他动作只调用已登记的处理器。原生 sync 只发脚本与资源，dev 复用 [watchTarget](../packages/cli/src/watch.ts#L111-L164) 的暂存与增量发布，Web dev 由 Vite 保持服务。缺少动作时列出可用动作并停止。验证结果写入结构化报告，CLI 负责终端和 JSON 输出。
5. **提交产物**。短生命周期任务成功后再发布暂存文件。开发监听保留厂商 IDE 的目录句柄和私有配置，资源先于入口更新。记录驱动生成的文件集合，删除过期的生成文件。若发布中断，下次据清单重建，禁止把半写入目录标为可用。构建插件与应用配置均作为可信 Node 代码运行，目录约定不构成沙箱。

新平台的构建驱动可以复用这套接口，也可选择自己的工具链。`fallback` 决定可复用的源文件实现，`runtimeEntry` 决定设备上执行的代码，`actions` 决定 CLI 提供的操作。这三个决定互相独立。

## 3. 运行时架构，按窗口或页面隔离

每个挂载点创建一个 Surface。原生窗口、Web 根元素和小程序 Page 实例都可以作为挂载点。宿主入口把 Adapter、初始 Viewport、Runtime 与页面地址装配在一起。同一页面内的 React 组件通过 [ScreenContext](../packages/sinex/src/portable/components.tsx#L15-L42) 读取这些对象。禁止用进程级的“当前页面”保存输入或回复目标。

### 3.1 从首次挂载到一次受控输入

```mermaid
sequenceDiagram
  participant H as 宿主入口
  participant S as Surface
  participant R as React 与 Scene
  participant A as Adapter
  participant V as 视图与输入法
  H->>S: createSurface(adapter, viewport)
  H->>S: render(App)
  S->>R: 更新 React 根
  R->>A: commit(revision 1, order, changed)
  A->>V: 创建节点并建立 ID 映射
  V->>V: 本地预览组合输入
  V->>S: edit(id, 已确认文本, sequence 7)
  S->>R: onChangeText 触发受控更新
  R->>A: commit(revision 2, changed, editSequence 7)
  A->>V: 更新受控值并确认序号
  opt 本地已编辑到 8
    V->>V: 保留序号 8 的本地值
  end
```

这是带异步编辑器的示例，序号 7 和 8 属于同一个输入节点。同步宿主也可直接使用 `edit` 的返回值。渲染器在 [edit](../packages/sinex/src/renderer.ts#L201-L214) 拒绝过期编辑，并在受控组件拒绝变更时仍返回确认。Web 在 [compositionend](../packages/sinex/src/web.ts#L133-L157) 后提交组合输入，小程序从 [dataset](../packages/sinex/src/mini.ts#L462-L478) 找回节点 ID。增加密码或多行输入时必须同时扩展组件、协议和宿主编辑器，不能只修改样式。

**帧的最小语义**。现有 [Paint](../packages/sinex/src/portable/protocol.ts#L31-L68) 表达 view、text、button、checkbox、image、input 六种角色。布局统一用逻辑像素，Viewport.height 已扣除底部避让。宿主负责物理像素换算、实际文字栅格化、命中和映射读屏语义。设计上优先用现有角色组合新控件。需要新绘制语义时才扩协议，并为全部适配器补齐实现。

| 变化                | 渲染器发什么                                              | 接收端如何处理                                  |
| ------------------- | --------------------------------------------------------- | ----------------------------------------------- |
| 挂载两个节点        | `revision=1, order=[4,9], changed=[节点4,节点9]`          | 建立与 Surface 绑定的节点表和顺序               |
| 仅修改节点 9 的颜色 | `revision=2, changed=[节点9]`，省略 order                 | 覆盖节点 9，保持顺序和节点 4                    |
| 移除 4，新增 12     | `revision=3, removed=[4], changed=[节点12], order=[12,9]` | 先校验变更后的 ID 集与顺序完全一致，再一次应用  |
| 仅更换点击回调      | 若绘制结果相同，不发帧                                    | 通过 `Surface.press(id)` 查当前活跃节点上的回调 |

[Scene.commit](../packages/sinex/src/portable/scene.ts#L279-L389) 在布局变化时更新几何与顺序，纯绘制变化只检查脏节点。[DisplayList.apply](../packages/sinex/src/display-list.ts#L30-L66) 和 [Rust Scene.apply](../packages/cli/native/src/scene.rs#L215-L258) 校验连续 revision。列表的 `scrollRange` 表示无需请求新布局的区间，`scrollCoverage` 表示已挂载内容能够覆盖的区间。滑出前者后通知 Surface，原生端越出后者时保留已提交画面，待新内容到达再呈现。

### 3.2 同步、异步和跨线程传递

| 路径          | 转换位置                                                                                                                                                     | 顺序与内存约束                                                                                                                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DOM 或 Canvas | Web 按 ID 更新元素。[Canvas](../packages/sinex/src/canvas.ts#L340-L379) 更新 DisplayList 并合并脏区                                                          | 在 JS 线程应用增量，绘制可延后。热路径直接迭代节点，完整快照留给测试和导出                                                                                                                                 |
| 小程序        | [miniAdapter](../packages/sinex/src/mini.ts#L169-L245) 把节点 ID 映射到可复用槽位与字段路径                                                                  | 默认 direct。确认回调可靠时才使用 [createFrameQueue](../packages/sinex/src/frame-queue.ts#L42-L105)。每个 Surface 一帧在途，另留一份稀疏待发状态。源帧 2、3 合并后输出序号 2，保留 sourceRevision 3 作诊断 |
| Rust 原生     | [createFrameWriter](../packages/sinex/src/binary.ts#L41-L91) 写可复用缓冲区。[worker](../packages/cli/native/src/worker.rs#L52-L70) 在同步调用内解码有效前缀 | QuickJS 线程持有 React 和布局，事件循环持有 Rust 场景、窗口和 GPU。只把解码后的自有数据跨线程发送。反向事件走 Input 队列，连续滚动和尺寸可合并，不跨过按压、编辑或能力回复                                 |

### 3.3 生命周期与故障边界

以下是拟统一的宿主生命周期。状态由挂载入口管理，Surface 继续提供有限的渲染与交互方法。

```mermaid
stateDiagram-v2
  [*] --> Mounting
  Mounting --> Active: 首帧已应用
  Active --> Suspended: 页面隐藏或窗口暂停
  Suspended --> Active: 恢复并同步视口
  Active --> Closing: 卸载或传输失效
  Suspended --> Closing: 系统关闭
  Mounting --> Closing: 初始化失败
  Closing --> Closed: 清理结束
  Closed --> [*]
```

- **挂载**。入口创建会话标识和新的 Surface。先登记事件接收方，再 render，防止同步回调找不到目标。现有 [createMiniPage](../packages/sinex/src/mini.ts#L392-L447) 用 WeakMap 按页面实例保存对象。原生现有 [runNative](../packages/sinex/src/native.ts#L67-L95) 在首次 size 到达时创建单个 Surface，多窗口需要在入口增加会话路由。
- **暂停**。保留场景和应用状态，停止排帧。合并可替代的尺寸和滚动事件，回复按请求保存，恢复后重新核对权限、视口与超时。原生现有 [pump](../packages/cli/native/src/worker.rs#L144-L220) 暂停时把输入放入 backlog。改造时按事件种类限量，无法保证顺序时关闭该会话并上报。
- **关闭**。先停外部输入和新请求，再调用 `surface.unmount()`。允许卸载提交在 Adapter 释放前完成本地清理。渲染器释放自己创建的 Runtime 并调用 `adapter.dispose`，外部注入的 Runtime 由创建者释放。释放队列、订阅、编辑器和视图资源。重复关闭无副作用。
- **故障**。坏帧、确认丢失或部分写入后停止旧增量流，先隔离旧视图和异步回调，重新创建会话、队列与场景，从 revision 1 全量挂载。单纯 GPU 资源丢失时优先从有效 Rust 场景重绘。若宿主无法重建，向嵌入方返回可定位的错误。现有 [lib.rs](../packages/cli/native/src/lib.rs#L496-L551) 仍有初始化 expect 与错误退出路径，需改造为上述分级处理。

## 4. 系统能力与原生模块

设备调用与绘制帧分别传输。现有 [createRuntime](../packages/sinex/src/runtime.ts#L207-L273) 已管理编号、取消、默认 15 秒超时和每实例 128 个在途调用。[原生桥](../packages/sinex/src/native.ts#L18-L65) 目前按方法选择 `__sxStorage` 或 `__sxHttp`。新增模块若继续增加全局函数，每项能力都要改 SDK 和 Rust worker。目标是固定调用入口，由构建阶段生成静态方法表。

```mermaid
sequenceDiagram
  participant U as 组件
  participant R as Runtime
  participant T as Transport
  participant G as 宿主分派器
  participant M as 平台模块
  U->>R: invoke(method, params, options)
  R->>R: 校验、分配 id、登记取消和超时
  R->>T: send(Request v1, signal)
  T->>G: 会话标识与请求
  G->>G: 核对方法版本、参数、范围与授权
  alt 系统允许调用
    G->>M: 分派至主线程或 I/O 队列
    M-->>G: 返回结果或平台错误
  else 未获授权
    G->>G: 生成拒绝结果
  end
  G-->>T: 会话标识、id 与结果
  T-->>R: 仅结算仍在途的请求
  R-->>U: 类型化结果或 SinexError
```

**新增模块的构成**

| 文件与归属                 | 内容                                                                     | 由谁消费                                         |
| -------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------ |
| 模块包的 `operations.d.ts` | 用声明合并扩展 `sinex/runtime` 的 Operations，约定方法名、输入和输出     | 业务 TypeScript 与模块作者                       |
| 模块包的构建描述           | 方法版本、目标实现、参数及响应校验、权限用途、线程、取消策略、依赖与资源 | CLI 按目标生成类型索引、依赖、权限差异和注册代码 |
| JS 平台实现                | 浏览器 API 或小程序扩展，页面销毁时解除订阅                              | 对应平台的 Transport 或本地 handler              |
| 原生实现                   | Rust 模块与可选的 Kotlin、Swift 或系统绑定                               | 应用生成工程的静态注册表，启动时注入 worker      |

**以读取当前位置为例**。方法 `location.current` 由外部模块声明，应用在配置中启用并提供用途。构建器检查是否有当前目标实现、是否重复注册、权限声明是否完整。Android 将所需权限和依赖写入生成工程，iOS 写入用途说明并链接系统框架。Web 使用浏览器定位 API，小程序走各自授权与 API。宿主入口按模块描述生成方法表，核心渲染器、Frame 与 SX 格式保持原样。

**调用约束**。`supports` 表示该方法已装配，用户仍可能拒绝授权。调用前由平台实现复核系统权限，区分首次询问、拒绝、受限与授权后撤销。未声明的方法不可调用。新版权限拒绝结果须与现有 `UNAVAILABLE`、`INVALID`、`TIMEOUT` 和 `ABORTED` 区分，在兼容表中声明错误契约版本。设备动作由宿主按需申请，模块链接进应用后属于受信代码，注册表仅控制经桥接发起的调用。

**并发与隔离**。保留 Request v1 的 `{version, id, method, params, timeout}`。跨线程信封另带会话标识，每个挂载实例独立编号，原生回复用 `会话标识 + id` 寻址。当前 [worker 的 Reply](../packages/cli/native/src/worker.rs#L11-L21) 仅带 u32 编号，升级前保持单实例。关闭、超时和取消竞争时只结算一次，迟到回复丢弃。平台不能停止底层操作时，也必须解除回调。大文件由宿主流式读写，跨桥只传受当前会话约束的资源标识。

**导航与诊断**。应用路由沿用 [hash 或内存栈](../packages/sinex/src/navigation.ts)，平台入口负责将系统返回和深链转成经验证的路由事件，小程序保留 Page 栈。用已有 `Adapter.trace` 加上会话、源帧号、呈现帧号、请求 ID、阶段及错误类别定位问题。禁止记录输入内容、请求体或凭据。框架提供事件出口、版本和源码映射，宿主可自行接收。

## 5. 全平台兼容如何实现

**公共契约**覆盖组件角色、逻辑布局、文本与资源、事件顺序、受控输入、滚动、无障碍语义、生命周期、能力探测与错误行为。用同一应用和同一组交互验证所有内置目标。物理字体、栅格化和系统授权交互由平台实现。设备特有能力单列，必选能力缺少实现时构建明确失败，可选能力由调用方通过 `supports` 选择路径。目标兼容范围与已验证结果分别记录，现状证据见[平台记录](targets.md)。

| 目标     | 构建驱动与运行时路径                               | 平台要实现和验证的差异                                   |
| -------- | -------------------------------------------------- | -------------------------------------------------------- |
| web      | Vite → [mount](../packages/sinex/src/web.ts) → DOM | 元素复用、组合输入、ARIA、键盘、滚动容器、浏览器能力探测 |
| ios      | Xcode 工程 → QuickJS → SX → Rust 场景 → wgpu       | UIKit 输入与语义桥、安全区、前后台及设备资源重建         |
| android  | Gradle、NDK → 同一原生链路                         | Activity、系统返回、IME、辅助功能、窗口和权限撤销        |
| macos    | 应用包 → 同一原生链路                              | 窗口缩放、Metal、输入法、菜单快捷键与系统读屏            |
| windows  | 桌面程序与资源 → 同一原生链路                      | 真实窗口、不同 DPI、显卡、中文输入与 UI 自动化语义       |
| linux    | 桌面程序与资源 → 同一原生链路                      | X11、Wayland、软件与硬件绘制、输入法与桌面辅助技术       |
| wechat   | wx、WXML、WXSS → Page 与 setData                   | wx 指令、事件绑定、嵌套数组路径与回调                    |
| douyin   | tt、TTML、TTSS → 同一小程序链路                    | tt 指令、窗口信息、安全区和回调                          |
| alipay   | my、AXML、ACSS → 同一小程序链路                    | onTap、onInput、options 存储与 headers                   |
| baidu    | swan、SWAN、CSS → 同一小程序链路                   | `s-for` 的 in 语法、无 key 循环与重排                    |
| kuaishou | ks、KSML、CSS → 同一小程序链路                     | ks 指令、无 key 循环与字段补丁                           |

[Canvas](../packages/sinex/src/canvas.ts#L5-L57) 是可复用的绘制实现，可嵌入不同设备。`sinex/react-native` 是 [API 适配层](../packages/sinex/src/react-native.tsx#L1-L32)，把支持的 RN 属性转换为同一套组件。两者都可被多个目标复用。第三方 RN 库若依赖 Yoga、NativeModules 或平台专有视图，需按依赖补适配，并在构建诊断中列出缺项。

### 5.1 小程序的方言与分包

[现有方言表](../packages/cli/src/index.ts#L5-L128) 已描述指令、循环、事件、API 和项目文件。只改变语法和 API 形状时增加描述即可。若新平台缺少 Page 或 setData，改用独立平台驱动和 Adapter，避免把宿主生命周期差异带进每个页面。

[buildMini](../packages/cli/src/miniprogram.ts#L215-L278) 将多页静态导入 `sinex-pages.js`，[bundleFor](../packages/cli/src/portable.ts#L14-L25) 还会固定导入 App。单改路由配置无法分离首页依赖。把两处一起改为按 BuildPlan 的 group 生成入口。

```mermaid
flowchart LR
  A[页面与静态依赖图] --> B[按平台规则分组]
  B --> C[主包：首页与允许共用的运行时]
  B --> D[详情分包：页面与私有资源]
  C --> E[路由表、方言模板与资源索引]
  D --> E
  E --> F[本地逐包预算]
  F --> G[厂商编译与实际包体计量]
```

主包禁止静态引用分包页面。同一 JS 环境只保留一个 React 与 ScreenContext 实例。独立环境按厂商要求自带运行时。分组后检查跨包引用和重复依赖，按平台生成路由清单与 require 路径。没有分包能力的目标仍生成单包，超限时指出最大的依赖与资源。

[mini-schema](../packages/sinex/src/mini-schema.ts) 同时约束模板和数据写入。数组路径可靠时用 indexed，缺失时用 plain。行模板只覆盖结构满足要求的重复片段。[字体子集](../packages/cli/src/fonts.ts#L107-L133) 按实际加载范围收集静态字形，动态内容另验系统回退或完整字库。限额分别记录主包、各分包、总量和首屏依赖，区分本地目录字节与厂商计量。[verify](../packages/cli/src/verify.ts#L98-L124) 现有 maxBytes 只约束本地目录，需扩展为逐包检查。

### 5.2 原生宿主的可替换边界

[原生构建](../packages/cli/src/native.ts#L356-L408) 现在把五个目标的工程分支放在 compile 内。将 Cargo 参数、资源清单和 JS 编码器保留为共用构件。各原生驱动独立选择 Rust target、链接器、窗口入口、输入法、语义桥和工程模板。把 [Scene.apply 中的平台语义通知](../packages/cli/native/src/scene.rs#L243-L245) 移至宿主提交阶段，由平台挂接回调。场景只校验并更新节点。平台实现从已校验的增量获取语义变更，避免每帧复制全树。

新增原生系统有两条路径。若能运行现有 QuickJS、窗口和 GPU 依赖，复用原生链路并增加工程驱动与系统绑定。若平台要求不同引擎或绘图 API，则实现自己的 JS 入口与 Adapter，直接消费 Frame，或通过 SX 接到其他语言实现。核心协议保持相同。依赖图、队列和能力边界都不要求设备运行 Node。

## 6. 第十二个平台如何在仓库外接入

假设新目标 `kiosk` 有 JS 引擎、同步 Canvas 2D、设备键盘与触摸输入。应用仍然渲染原来的 App。平台作者发布一个含两个子路径的 npm 包。以下 `sinex-platform-kiosk` 是示例包名，以下接口为提案。可对照今天已能工作的 [panel 插件](../examples/studio/targets/panel.ts) 与 [Studio 配置](../examples/studio/sinex.config.ts)。

```text
sinex-platform-kiosk/
  package.json       exports 显式列出 ./build 和 ./runtime
  src/build.ts       声明目标、入口与打包方式
  src/runtime.tsx    将设备事件接到 mountCanvas
  src/transport.ts   实现受支持的方法与取消
  tests/             读取设备实际呈现状态并回放契约测试
```

**应用只登记一次**。以下配置中的 `platforms` 为新增字段。应用保留原来的 `src/App.tsx` 与业务依赖。

```ts
import { defineConfig } from '@sinex/cli'
import { kiosk } from 'sinex-platform-kiosk/build'

export default defineConfig({
  id: 'dev.example.terminal',
  name: 'Terminal',
  entry: 'src/App.tsx',
  platforms: [kiosk],
})
```

**平台包的 Node 入口**。复用 CLI 的 JS 打包和资源阶段。这里仅登记 build，额外命令可由驱动复用公共处理器。

```ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PlatformDriver } from '@sinex/cli'

export const kiosk: PlatformDriver = {
  name: 'kiosk',
  apiVersion: 1,
  fallback: [],
  runtimeEntry: 'sinex-platform-kiosk/runtime',
  async build(plan, ctx) {
    const home = plan.entries.find((entry) => entry.route === '/')
    if (!home) throw new Error('Missing kiosk entry')
    const script = await ctx.bundle({
      entry: home.source,
      bootstrap: 'import { start } from ' + JSON.stringify(plan.runtimeEntry) + '; start(App)',
      format: 'iife',
    })
    await writeFile(join(ctx.outDir, 'kiosk.js'), script)
  },
}
```

**设备入口的接线**。`start(App)` 从设备取得 CanvasPort、视口和事件源，创建 `createRuntime(transport)` 并通过 `mountCanvas` 的 options 注入。初始化失败时释放已获得的资源。设备只加载 `kiosk.js` 与资源目录。下面各行都是该平台作者应实现的绑定。

| 设备事件                 | 现有 SDK 接口                                                             | 易错点                                                              |
| ------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 点击与滚动               | `surface.tap(x,y)`、`surface.scroll(y)`                                   | 点击坐标转为视口逻辑像素，滚动传绝对偏移。Canvas 自行加滚动量做命中 |
| 获得输入焦点、编辑、确认 | `onInput(field)`、`surface.edit(id,value,sequence)`、`surface.submit(id)` | 组合输入留在设备编辑器，提交时保留节点 ID 与编辑序号                |
| 旋转、图片完成、下一帧   | `surface.resize(viewport)`、`surface.invalidate()`、`requestFrame(draw)`  | 物理缓冲按 scale 调整，刷新异步排队                                 |
| 读屏与卸载               | `onCommit(frame,display)`、`surface.unmount()`、`runtime.dispose()`       | 增量同步系统语义。断开输入源并释放该入口创建的 Runtime              |

**扩展成本的检验方法**。用公开 npm 安装的 SDK 与 CLI，在框架仓库外运行 `sinex targets`、`sinex build kiosk`，并对设备回读运行 `verifyAdapter`。删除平台包及其注册后，其他 11 个目标的依赖图和行为保持不变。若需要在核心添加 `if (target === 'kiosk')`，就说明该能力尚未抽到正确的边界。

## 7. 公开 npm、MIT 开源许可与版本兼容

**公开 npm**。沿用现有 [sinex](../packages/sinex/package.json) 和 [@sinex/cli](../packages/cli/package.json) 的包边界。应用把 SDK 放入 dependencies，CLI 放入 devDependencies。独立平台包按需安装，通过 peerDependencies 声明兼容版本，React、SDK 和 CLI 由应用提供。平台作者通过公开 exports 取得类型、构建工具和测试接口，禁止深层导入框架源码。Rust 宿主源码、Cargo.lock、模板和字体继续随 CLI 包分发，只有原生目标调用原生工具链。

### 7.1 MIT 许可与再分发

Sinex 自有代码采用 [MIT License](https://spdx.org/licenses/MIT.html)，SPDX 标识为 `MIT`。范围包括自有的框架核心、内置驱动、宿主、模板、平台接口和测试夹具。公开本地构建方法，使用公开依赖即可构建框架和运行公共契约测试。厂商工具、专属账号和应用签名材料由对应环境提供。

MIT 允许免费使用、复制、修改、合并、发布、分发、再许可和销售软件副本，也允许将这些权利授予接收者。所有副本或软件的实质性部分都须保留原版权声明和许可声明。软件按原样提供，无明示或默示担保，作者或版权持有人按许可原文免于承担相关索赔、损害或其他责任。应用自己的业务代码可另选许可。生成项目若包含 Sinex 模板或运行时的副本或实质性部分，分发时仍须保留相应声明。

**版权行**写作 `Copyright (c) 2026 fei-bai-inc`。版权持有人为 `fei-bai-inc`。年份取自 Sinex 在该仓库首次公开发表的时间。GitHub 于 2026 年 12 月 31 日（UTC）记录了 `main` 分支的公开创建事件（ID `31935737894`），[初始提交 ddfaacf2](https://github.com/fei-bai-inc/sinex/commit/ddfaacf250808e15fafbe58dbf392a9c63fc3f39) 同日推送至 `main`，可核对[该次推送的构建记录](https://github.com/fei-bai-inc/sinex/actions/runs/52893523217)。保留已有版权声明。

**仓库与 npm 包**以根目录 `LICENSE` 中的完整 MIT 英文原文为准，含版权行、授权条件和免责声明。发布时将同一全文分别放入 `packages/sinex/LICENSE` 和 `packages/cli/LICENSE`，两个包的 `package.json` 均设置 `"license": "MIT"`。如使用源码文件头，Sinex 自有文件写 `SPDX-License-Identifier: MIT`。本提案记录许可选择和发布要求，尚未写入许可文件或包元数据。

**第三方代码**按实际随包或随应用分发的内容单独列出组件、版本、来源、版权和原许可，保留各自要求的许可全文及 NOTICE，并履行适用的源码提供义务。框架的 MIT 声明不改变这些条款。

**字体**单独保留 [Manrope](../packages/cli/templates/fonts/Manrope-OFL.txt)、[Noto Emoji](../packages/cli/templates/fonts/NotoEmoji-OFL.txt) 和 [Noto Sans SC](../packages/cli/templates/fonts/NotoSansSC-OFL.txt) 的版权声明及 SIL Open Font License 1.1 文本。分发字体子集或转换格式时仍遵守 OFL 的再分发和保留字体名称条款。自定义回退字体按其自身许可处理，[字体打包逻辑](../packages/cli/src/fonts.ts#L10-L16) 通过 `fallbackFontLicense` 复制相应声明。

### 7.2 版本兼容与发布检查

**版本兼容表**。构建生成 `sinex-manifest.json`，记录 target、驱动版本、SDK、CLI、React、reconciler、宿主、协议集合、必需方法和资源摘要。原生载荷可独立替换时，宿主先读取清单再执行 JS。Web 和小程序由同一次构建绑定脚本、模板与资源。首个引入清单的版本对旧版整包做升级测试，旧宿主继续使用原配载荷。

| 契约              | 兼容判定                                                                                                           | 遇到不匹配                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| SDK、CLI 与 React | 初期沿用 CLI 对 SDK 的精确版本配对。现有 React peer 为 `^19.3.0`，reconciler 固定 `0.34.0`，逐组合测试内部 ABI     | 提示实际版本和已验证组合，禁止静默加载另一份 React                               |
| 平台驱动与模块    | driver apiVersion 必须被 CLI 支持，模块方法按版本匹配，必需实现均须存在                                            | 在生成工程前报告缺少的目标、方法与版本                                           |
| Frame 与 SX       | Frame v1 是语义契约。SX01 为普通帧，SX02 增加范围，SX03 增加覆盖区间。要求载荷可能输出的格式集合包含于宿主解码集合 | 只支持 SX01 的宿主拒绝可能产生 SX03 的应用。新布局增加新魔数，先扩读端再启用写端 |
| 模板与字段表      | 生成模板、页面写入端以及分包共享相同的字段表版本                                                                   | 列索引改变时一起重建所有相关产物，旧缓存不能混用                                 |

发布到 npm 前，分别对 `sinex` 和 `@sinex/cli` 执行 `npm pack`，解包核对 `package/LICENSE` 与仓库根目录 MIT 全文一致、`package/package.json` 的 `license` 为 `MIT`，并检查随包第三方和字体声明。将实际归档安装到空目录，检查 exports、类型、模板和原生源码。使用受控发布身份将两个包公开发布，校验 registry 中精确版本的完整性并从仓库外重新安装。两个包均可用且独立应用通过后再更新默认推荐版本。应用可按锁文件回到上一组兼容版本。新增公开 API 走向后兼容版本，破坏性改动提供弃用期、迁移示例和对应版本的契约测试。

## 8. 从当前代码迁移到目标结构

每一步同时保留全部内置平台的回归覆盖。按模块依赖顺序迁移，先固定外部行为，再替换内部实现。

| 顺序           | 改动范围                                                                                                                                                                                          | 验证架构是否成立                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| A 固化契约     | 复用 [adapterTrace 与 verifyAdapter](../packages/sinex/src/conformance.tsx#L74-L175)，加入输入逆序、权限撤销、迟到回复、重复卸载与错误帧                                                          | 同一轨迹对比各适配器回读的逻辑树。非 JS 宿主按 SX 字节回放。另验真实像素、输入法和读屏                         |
| B 收敛构建     | 新建 registry 和 plan，改造 commands、portable、variants、watch、[probe](../packages/cli/src/probe.ts)、verify 与 RN 目标选择                                                                     | 11 个目标、已有 miniPrograms、panel 和 snapshot 全部从同一注册表派发。无重复目标，原有命令与文件优先级保持一致 |
| C 隔离运行时   | 将 [renderer.ts 的 web 默认分支](../packages/sinex/src/renderer.ts#L119-L133) 下移到宿主装配入口。保留现有公开工厂的默认行为，内部渲染路径只接收已装配的依赖。原生模块表先接管现有存储和可选 HTTP | 同一应用可以替换 Transport 而不改绘制逻辑。两个挂载点的输入、取消、回复与卸载互不干扰                          |
| D 验证可扩展性 | 外部作者用本地 npm 归档按第六节接入新设备，另以一个自定义方言验证分包，以独立原生模块验证权限                                                                                                     | 外部工程只依赖公开接口。现有 11 个目标继续通过契约，新增目标不修改核心和 CLI 命令分派                          |
| E 公开分发     | 补齐 exports、MIT 许可、兼容清单与 npm 发布流程                                                                                                                                                   | 外部应用从公开 npm 安装、构建、升级和回退。平台作者在独立仓库运行同一套契约测试                                |

**现有验证入口**。仓库根目录的 [scripts](../package.json) 提供 `npm run check`、`npm test`、`npm run test:rust`、`npm run test:pack`、`npm run test:e2e` 和 `npm run sinex -- verify --json`。现有 `verify` 只在模拟环境回放固定探针。新增的跨目标验证必须把模拟回放、厂商编译、真实设备交互分开记录。每个目标都需有对应的设备结果，才能据此声明兼容。

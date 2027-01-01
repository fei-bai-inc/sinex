# 渲染链路与平台扩展

## 哪些代码共用

```text
React 19 + 业务组件 + 状态库
        │
        ▼
sinex/renderer   组件实例、事件、局部更新
        │
        ▼
共享布局          逻辑像素、文本框、顺序、语义
        │
        ▼
Frame v1         只含已解析的增量与可选顺序
        ├── sinex/native → SX01 / SX02 / SX03 → Rust retained scene → wgpu
        ├── sinex/web    → 定位后的 DOM 元素
        ├── sinex/mini   → 可复用数据槽位 → 平台模板
        ├── sinex/canvas → 局部重绘 → 宿主提供的 2D 画布
        └── 自定义 Adapter 或 sinex/testing
```

[React 宿主配置](../packages/sinex/src/renderer.ts) 使用 mutation renderer。版本锁定在 react-reconciler 0.34.0，工作区实际运行 React 19.3.1。渲染器接口与 React 版本耦合，升级时同步运行 Suspense、Context、外部 store、卸载和生产包测试。React DOM 是独立的 Web 能力，打包原生或小程序入口时会检查依赖图并拒绝引入 react-dom。

[场景树](../packages/sinex/src/portable/scene.ts) 区分三类变更。只改回调时更新命中目标，无需发绘制命令。文字或颜色变化只检查脏节点。几何或结构变化会使对应测量链失效，约束未变的子树可以复用测量结果。重新排布仍需遍历已挂载的树来计算绝对坐标和顺序。对同一节点的相同绘制结果不会重复发送。纯布局容器省略，保留真实的绘制与交互节点。

Web 与小程序接收到的坐标已完成布局。它们仍由各自的宿主栅格化，文本、圆角抗锯齿和手势细节可能有差异。iOS、Android 和桌面使用同一套 Rust 绘制代码。原生运行时包括以下职责。

- React、布局和二进制写入在专用 QuickJS 线程上运行。同步调用只借用有效的字节前缀，Rust 在返回 JS 前完成解码。后续提交复用写入缓冲区。
- 平台事件循环维护窗口、安全区、命中、按压反馈、焦点、惯性和动画。连续滚动与尺寸事件可以合并，按压和能力回复保持相对顺序。
- 原生端用 [rustybuzz 排版](../packages/cli/native/src/text/shape.rs)，按字素选择回退字体。字形光栅化按字体、字形、字号和四分之一像素的横向位置缓存。每页 [R8 字形图集](../packages/cli/native/src/text/atlas.rs) 是 1024 × 1024 的单通道覆盖率，纹理数据占 1 MiB。同一排的新字形合并为一次局部上传，用一像素留白隔开相邻字形。图集按帧回收，保留最近使用的两页或上一帧用到的全部页，取较大值。epaint 提供几何细分。大场景按绘制顺序每 32 个节点分组，根据纵向范围剔除整组。纹理超过软预算时会清理离屏图片。
- [wgpu 管线](../packages/cli/native/src/gpu/stream.rs) 将顶点与索引合并写入同一缓冲区。只有纹理、裁剪相同且不会跨过重叠图形的网格才合并。缓存覆盖的滚动范围内，位置通过 16 字节的投影参数改变。设备支持至少 16 字节的 push constants 时，四个浮点数直接写入顶点阶段的绘制命令，省去每次滚动的缓冲区上传。其他设备使用 uniform 缓冲区，只在投影变化时写入。两条路径共用同一份着色器主体。用文档坐标计算物理像素边界，再减去滚动位移，避开舍入导致的单像素抖动。所有前景网格都裁剪到安全区。
- [根背景](../packages/cli/native/src/gpu.rs)只有在完全不透明、无描边、无圆角、覆盖当前视口且安全区对齐物理像素时，才能作为清屏颜色延伸到四侧系统区域。其余情况保留白底，根节点正常绘制。sRGB 附件先把通道转为线性值。背景变化时按相对亮度选择黑白对比度更高的系统图标。iOS 使用 [StatusBarStyle](https://developer.apple.com/documentation/uikit/uistatusbarstyle)，Android 30 及以上使用[透明系统栏](https://developer.android.com/develop/ui/views/layout/edge-to-edge-manually)和 [WindowInsetsController](https://developer.android.com/reference/android/view/WindowInsetsController)，旧版分别设置系统栏颜色和图标样式。普通滚动不会重复通知系统。
- 缓存命中需要场景版本、缩放、窗口、背景清除方式和安全区都相同。图片解码完成、动画、按压、编辑或焦点会触发重绘。缓存范围参考 WindowList 传来的分块区间，留出新事务到来前的缓冲。普通可滚动表面使用视口前后各半屏的缓冲。静止时不轮询重画。
- 偏好存储、可选 HTTP 和 PNG 解码各自使用后台线程。iOS 和 Android 把标签、角色、状态与边界映射到系统无障碍树。输入法由可见区域内的系统编辑控件接管。移动端编辑元数据只在相关节点或视口变化时同步。
- 小程序将绘制顺序、节点表和复用样式分开。局部变化生成字段路径，虚拟滚动复用退出视口的槽位。每次有变化的事务最多一次 setData。页面卸载后停止提交。

### 滚动和文字

原生端让 [epaint 直接细分矩形](../packages/cli/native/src/gpu/painter.rs)。字形网格、剪裁和 PNG 纹理由 Sinex 管理，纯色图形复用单个白色纹素。移除第二套完整 UI 上下文后，16 对 Metal [帧缓冲读回](results/tessellation.json)逐字节相同。文字排版复用两套主字体的解析结果，并按字体、文字方向与脚本缓存至多 16 个排版方案。长于 4,096 个 UTF-8 字节的排版缓冲区用完释放。

`WindowList` 按行数分块预取。等高列表通过除法定位，不等高列表在[累计行高表](../packages/sinex/src/portable/row-layout.ts)或[外部位置索引](../packages/sinex/src/portable/indexed-layout.ts)中二分查找。[React Native 适配层](react-native.md)的 FlatList 用 getItemLayout 按需读取位置，无需复制整张行高表。每次布局取所有列表的区间交集。两个区间都按文档纵向偏移表示，含左端点、不含右端点。

- `scrollRange` 内无需通知 React。越界后发送一次新偏移，等待期间合并移动，新帧到达后再按当前位置检查。即使用户没有滚动，标题高度变化也会通知列表复查自己的位置。
- `scrollCoverage` 描述当前已挂载的行可以完整覆盖视口的偏移。跨过分块边界但仍处于覆盖区间时，GPU 可以继续绘制。大跳转越过预取范围时，原生宿主保留上一张已提交的画面，等行数据到达后再提交，期间不对缺失的行做命中测试。这会增加跳转时的等待时间，基准同时记录延后提交次数与帧间隔。

GPU 自身还会检查网格缓存的有效范围。跨出网格范围可能要重新细分已挂载的行，但不一定需要 React。浏览器和小程序由宿主滚动，无法用这套原生提交策略控制合成器。

固定行高列表默认在分块前后各多挂载约四分之一屏，至少 4 行且不超过一块。不等高列表默认多挂载一块。可用 `overscan` 明确指定行数。iOS 只在工作线程处理滚动、按压和编辑等交互时使用临时 QoS 提升，离开处理范围后恢复原调度等级。延迟和场景完整性分别记录在[大幅跳转测试](performance.md#大幅跳转)中。

`Paragraph` 使用相同的字宽和断行逻辑把段落拆成单行记录，重排时按行位置复用 ID。`TextInput` 把值、提示文字和编辑确认序号放入帧中。接入新宿主时，组合输入由本地输入法预览，确认时调用 `surface.edit(id, value, sequence)`，回车调用 `surface.submit(id)`。宿主可直接读取同步返回的受控值，或通过帧中不小于本地序号的确认更新异步编辑器。

## 新增相似的小程序

对使用 App、Page、setData、模板循环和 dataset 的宿主，在项目配置里增加一条描述即可。以下是一个虚构的开发宿主，实际值应取自对应的小程序平台。

```ts
import { defineConfig } from '@sinex/cli'

export default defineConfig({
  id: 'dev.example.client',
  name: 'Client',
  miniPrograms: [
    {
      name: 'custom',
      api: 'host',
      directive: 's',
      markup: 'sxml',
      stylesheet: 'scss',
      tap: 'onPress',
      input: 'onInput',
      confirm: 'onConfirm',
      project: { projectname: 'client' },
      window: (name) => ({ defaultTitle: name }),
    },
  ],
})
```

运行 `npm run sinex -- build custom`。这条描述会生成 `s:for`、`s:key`、`s:if`、`s:else` 和对应扩展名，绑定宿主全局对象 host。可在 `mini.custom` 配置项目、应用、窗口、页面和数据格式。若模板表达式或页面生命周期差别较大，请使用下一节的插件接口，按需复用 `miniAdapter` 或 `createSurface`。

| 方言字段                     | 选择                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| separator、loop、keyed       | 默认 `:`、`binding`、true。设置 `-`、`in`、false 可生成 `s-for="item in order"`，省略循环 key |
| tap、input、confirm          | 事件属性名。input 和 confirm 默认 bindinput 与 bindconfirm                                    |
| storage                      | positional 调用 getStorageSync(key)，options 调用 getStorageSync({ key }) 并读取 data         |
| requestHeaders               | header 或 headers，响应同时识别 status、statusCode 与两种响应头命名                           |
| projectFile、project、window | 指定可选的项目 JSON 文件名、默认值和应用窗口配置函数                                          |

内置目标见[方言表](../packages/cli/src/index.ts)。脚手架生成的页面默认使用 `indexed`，每个绘制节点按[共享字段表](../packages/sinex/src/mini-schema.ts)写入数组。纵坐标单独传输，其他 CSS 按引用计数复用。样式槽位在引用数归零后可复用。写入端和模板使用同一份列索引。独立调用 `miniAdapter` 默认保留可读对象和完整内联 CSS，便于其他平台逐步接入。测试覆盖[重复换块、变换主题和有界的槽位复用](../tests/mini.test.mjs)。

### 限制积压的画面

生成的模板默认启用底部安全区。[`miniViewport`](../packages/sinex/src/mini.ts) 用屏幕坐标计算窗口底边与安全区域底边的交集。宿主未提供 `screenTop` 时，按窗口靠屏幕底部处理。已自行避让的窗口可显式关闭 `safeBottom`。旋转后若系统信息和尺寸事件不匹配，本次只采用事件尺寸。有效的 `bottomInset` 随视口传给帧，布局使用扣除底部后的高度，滚动范围再加回避让量。模板使用 `safeBar` 遮住底部手势区，用 `safePage` 延伸占满视口的根背景。未满足铺满条件时底色回退为白色。滚动仍由宿主管理。

直接调用 `createMiniPage` 的自定义宿主默认保留旧行为。采用新模板后可在第五个参数中传入 `{ safeBottom: true }`。自定义模板需要处理上述两个字段。设备信息字段可参考[抖音系统信息接口](https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/develop/api/device/system-information/tt-get-system-info-sync)。

默认按每次可见变化调用 `setData`。有些宿主能在视图应用补丁后可靠地调用 `setData(patch, complete)` 的第二个参数。在这个前提下，可以在 `mini` 中为该目标配置 `setDataMode: 'coalesce'`。设置 `'direct'` 恢复默认行为。

第一帧立即发出。等待确认期间，点击、输入和 React 状态更新照常执行。队列只保留最新的绘制顺序、窗口信息和每个节点的最后一次修改。一个新节点在等待期间又被删除，接收方从未见过它，删除操作也一起消去。收到确认后才为合并结果分配槽位和样式，最多有一批补丁等待宿主确认。省掉的中间画面不会触发独立的视觉过渡。合并后单批数据也可能更大。

小程序适配器按顺序接收版本 1 的连续帧。合并模式超过 500 ms 未收到确认时，发送最新完整快照并在该页余下生命周期改为直接投递。恢复要求宿主按调用顺序应用 `setData`。销毁后忽略迟到和重复确认。单次原子补丁限制为 1 MiB，稀疏字段超限时尝试完整快照。完整快照也超限时展示错误，后续可交付帧从完整状态恢复。自定义适配器可用 `onDeliveryError` 接收错误，未处理的同步写入异常会关闭传输并向调用方抛出。`npm run bench:mini` 可在模拟慢速视图中重放列表更新。

其他异步宿主可直接复用 [createFrameQueue](../packages/sinex/src/frame-queue.ts)。每个 Surface 创建一个队列，对端按顺序应用完整帧后调用一次 `ack`。队列重新连续编号，接收侧可以继续用 `DisplayList` 检查版本。第三个参数是对应的原始提交序号，可用于测量端到端延迟。

```ts
import { createFrameQueue, type Adapter } from 'sinex/renderer'

const queue = createFrameQueue((frame, ack, sourceRevision) => {
  transport.send(frame, sourceRevision, ack)
})
const adapter: Adapter = { platform: 'panel', ...queue }
```

这里的 `transport` 由设备提供。如果传输失败，需要销毁 Surface，从新场景重新挂载。队列不会重发可能只应用了一部分的增量。

### 接入后先跑验证

```sh
npm run sinex -- verify custom
npm run sinex -- verify
npm run --silent sinex -- verify wechat --json
npm run sinex -- probe custom
```

前三条分别检查指定方言、检查所有内置和自定义小程序，以及给 CI 输出 JSON。`verify` 会在临时目录中构建真实项目，检查各页文件、循环、事件和数据绑定，统计未压缩字节数。它不会启动用户页面或改写 IDE 正在监听的 dist。

随后用同一方言和数据格式打包 `AdapterProbe`，执行生成的 Page 脚本，在本地模拟窗口和 setData，回放 11 个操作。每次通信都按 JSON 序列化，回读逻辑坐标、文本、顺序与状态。卸载后检查没有新补丁。报告中的 `bytes`、`scriptBytes`、`styleBytes` 和 `pages` 属于实际应用，`probe` 是标准检查程序的结果。该步骤能发现生成代码和协议问题，宿主是否接受模板仍需官方工具验证。

可在 `mini.custom` 中设置 `maxBytes`，按全目录未压缩字节数限制体积，包括字体、配置、脚本、模板、许可证和资源。超限时命令失败。这一预算由应用自行指定，与平台计算的上传包大小可能不同。

第四条生成独立测试页。为新平台先运行 `verify`，再将 `dist/_probe/custom` 导入目标宿主，按[回调测试流程](performance.md#在小程序宿主中测量回调)观察数据是否按路径写入、回调是否到达。数组字段更新失败时，可以切换为 `mini.custom.dataFormat: 'plain'` 再试。若宿主无法可靠确认更新，保留默认的 direct 模式。

`miniPrograms[].verify` 和 `mini[目标].verify` 可以分别注册方言与应用专有检查。回调参数为 `MiniProjectCheck`，包含实际应用的临时目录 `outDir`、目标名 `target` 和各项统计。返回前应等外部工具运行完毕，抛错即失败，退出时自动清理临时目录。见[色谱的微信 WCC 和 WCSC 验证](../examples/mini-pages/sinex.config.ts)。只运行可信项目中的构建脚本。

对已有测试框架，`sinex/mini-testing` 提供三种接入点。用 `createMiniState()` 创建有 setData 的内存宿主，通过 `snapshot()`、`byLabel()` 和 `patchBytes` 检查结果。已有页面数据可以直接传给 `readMiniState(data)`。要验证自行生成的探针页面，调用 `verifyMiniPage(page, setViewport)`，第二个参数更新模拟 API 返回的窗口尺寸和比例。它们都是独立测试入口，正常打包不会包含回放数据。

### 小程序专有能力

在项目配置中设置 `mini: { wechat: { extension: 'src/platform/wechat.ts' } }`。只有构建微信目标时会打包该入口。类型声明放在各平台都能看到的文件中。例子从页面参数读取来源。

```ts
// src/platform/operations.d.ts
import 'sinex/runtime'

declare module 'sinex/runtime' {
  interface Operations {
    'entry.source': [Record<string, never>, { from: string }]
  }
}
```

```ts
// src/platform/wechat.ts
import type { MiniExtension } from 'sinex/mini'

const extension: MiniExtension = ({ query, platform }) => ({
  methods: {
    'entry.source': () => ({ from: query.from ?? platform }),
  },
})
export default extension
```

共享组件用 `useRuntime()` 获取 runtime。在事件或副作用中先检查 `runtime.supports('entry.source')`，再调用 `await runtime.invoke('entry.source', {})`。扩展还能访问 api 和 page，调用具体 API 时可以用 `MiniExtension<MiniAPI & MyApi>` 声明所需的额外方法。项目 tsconfig 的 include 需要包含这些文件。

每个页面实例在 onLoad 获得自己的扩展和运行时。可返回 `onShow`、`onHide`、`dispose` 处理订阅。卸载顺序为移除页面索引、卸载 React 树、取消该页面的未完成调用、执行扩展清理。方法可从第二个参数取 `signal`、`timeout`、`id` 和 `platform`，监听取消后释放外部资源。框架无法自动中止不支持取消的宿主操作。见[跨包隔离和页面生命周期测试](../tests/extensions.test.mjs)。

## 只有画布的宿主

设备提供同步 Canvas 2D 绘制指令时，可以直接复用 `sinex/canvas`。这个入口不访问 document、window 或 Page。它不进入原生端的 wgpu 渲染链路。实际使用方式见 [panel 插件](../examples/studio/targets/panel.ts)和[浏览器宿主](../examples/studio/src/canvas.tsx)。跑 `npm run sinex -- build panel` 可将完整的共享应用打成一个脚本与资源目录。

```tsx
import { mountCanvas } from 'sinex/canvas'
import App from './App'

// host 的输入坐标以视口左上角为原点，单位是逻辑像素。
const app = mountCanvas(host.context, <App />, {
  platform: 'panel',
  viewport: { width: 390, height: 844, scale: 2 },
  resizeBuffer: (width, height) => host.resizePixels(width, height),
  requestFrame: (draw) => host.requestFrame(draw),
  image: (name) => host.decodedImage(name),
  onInput: (field) => host.openEditor(field),
  onCommit: (frame, display) => host.updateSemantics(frame, display),
})
host.onTap((x, y) => app.tap(x, y))
host.onScroll((offset) => app.scroll(offset))
host.onEdit((id, value, sequence) => app.edit(id, value, sequence))
host.onSubmit((id) => app.submit(id))
host.onImageReady(() => app.invalidate())
host.onResize((size) => app.resize(size))
host.onClose(() => app.unmount())
```

这里的 host 代表设备提供的接口。使用现成的 panel.js 时，在加载前提供 `globalThis.sinexPanel`。对象包含 `context`、上面的配置回调和 `connect(app)`，在 connect 中绑定输入即可。计时器、微任务、字体加载、滚动手势、系统输入法和读屏接口由宿主负责。解码后图片回调返回 `{ source, width, height }`，未就绪返回 undefined。宿主支持异步刷新时传 `requestFrame`，每次只排队一个回调，不能在 requestFrame 内同步执行 draw。没有刷新回调时，适配器在微任务末合并更新并直接显示终态。

画布使用 [DisplayList](../packages/sinex/src/display-list.ts) 保留布局。内容更新时，将旧边界、新边界和未结束的过渡合并为一个待重绘的矩形，在物理像素上向外扩展两像素。清除后，按原始顺序重画所有相交节点，包括下层背景。滚动、重排或尺寸变化触发整屏绘制，跳过屏外节点。每次刷新仍会遍历挂载节点，大列表配合 WindowList 使用。

`app.hit(x, y)` 在当前滚动位置命中节点，`app.flush()` 同步刷新待处理的画面。`app.invalidate()` 会清空文字度量缓存并重绘，适合字体或图片加载完成时调用。已有 Surface 的平台也可以单独用 `canvasAdapter(context, options)`，先更新适配器的 setOffset 和 resize，再调用该 surface 对应方法。验证见[无需浏览器的画布回放](../tests/canvas.test.mjs)和[浏览器实际像素检查](../tests/e2e/canvas.spec.ts)。

## 新增任意目标

实现两个独立的连接点。构建插件负责打包入口并写入目标目录。运行时 Adapter 接收增量、订阅输入并管理宿主资源。它们均不要求修改 React reconciler。

```ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TargetPlugin } from '@sinex/cli'

export const kiosk: TargetPlugin = {
  name: 'kiosk',
  async build({ bundle, outDir }) {
    const source = await bundle(`
      import { createSurface, DisplayList } from 'sinex/renderer'
      const host = globalThis.kiosk
      const display = new DisplayList()
      const surface = createSurface({
        platform: 'kiosk',
        commit(frame) {
          display.apply(frame)
          host.draw(display.snapshot())
        },
        dispose() { host.release() }
      }, host.viewport())
      host.onPress(id => surface.press(id))
      host.onEdit((id, value, sequence) => surface.edit(id, value, sequence))
      host.onSubmit(id => surface.submit(id))
      host.onResize(size => surface.resize(size))
      host.onScroll(y => surface.scroll(y))
      host.onClose(() => surface.unmount())
      surface.render(<App />)
    `)
    await writeFile(join(outDir, 'app.js'), source)
  },
}
```

将插件放进 `defineConfig({ …, plugins: [kiosk] })`，再运行 `npm run sinex -- build kiosk`。这里假设新平台提供 globalThis.kiosk 和示例中的方法。bundle 将配置的默认组件绑定为 App，可在引导代码中使用 JSX。内置名称不可覆盖，目标名不允许路径分隔符。高频场景可直接消费 frame.changed、frame.removed 和 frame.order，省去生成完整快照。

插件的构建上下文还提供 root、name、id、entry 和 watch。配置和入口依赖由 CLI 跟踪。读取其他模板或数据后，可调用 `watch('targets/kiosk.json')` 将文件加入开发模式监听。输出只写入 outDir，因为开发模式会先在临时目录构建。

仓库内的 [snapshot 插件](../examples/studio/targets/snapshot.ts) 是无需额外硬件的完整例子。运行 `npm run sinex -- build snapshot` 生成 390 与 960 宽度的布局数据和示意 SVG。SVG 文字渲染由查看器决定。插件和被打包的应用均为受信任的本地项目代码，Node VM 不应用作不可信代码的安全沙箱。

## 校验适配器

```ts
import { DisplayList } from 'sinex/renderer'
import { verifyAdapter } from 'sinex/testing'

const display = new DisplayList()
const result = await verifyAdapter(
  { platform: 'reference', commit: (frame) => display.apply(frame) },
  () => display.snapshot(),
)
console.log(result) // { steps: 11, peakNodes: 17 }
```

替换为自己的 adapter，并从实际宿主回读节点。read 可以等待异步刷新完成。它返回 `{ contentHeight, nodes }`，其中 nodes 为按绘制顺序排列的逻辑坐标、角色、内容和交互状态。验证器会定位第一个不一致的事务、节点和属性，最后调用 dispose。测试包含重排、复选框、中文和 emoji 输入、提交、尺寸变化、十万行跳转与卸载。

非 JS 宿主可遍历 `adapterTrace()`，将每一步的 `encodeFrame(frame)` 和独立 expected 快照交给目标语言测试。此检查覆盖显示列表，纹理、实际像素、键盘和无障碍仍需宿主上的集成测试。见[适配器测试](../tests/conformance.test.mjs)。

## 新增设备能力

通过 `createRuntime(transport)` 创建对单个应用表面生效的能力集。自定义宿主可以在 adapter.runtime、mount 的第三个参数、runNative 的第二个参数或 createMiniPage 的第四个参数注入它。web、mini、native 的内置实现可用作参考。

```ts
import { createRuntime } from 'sinex/runtime'

declare module 'sinex/runtime' {
  interface Operations {
    'device.status': [{ verbose: boolean }, { ready: boolean }]
  }
}

const runtime = createRuntime({
  platform: 'kiosk',
  supports: (method) => method === 'device.status',
  async send(request, signal) {
    if (signal.aborted) throw signal.reason
    if (request.method !== 'device.status') throw Error('Unsupported method')
    return { ready: true }
  },
})

const status = await runtime.invoke('device.status', { verbose: false })
```

Transport 负责其扩展方法的参数验证、授权和响应校验。运行时提供请求编号、超时、取消、并发上限和统一的 SinexError。不要把平台 API、访问令牌或文件句柄塞进可绘制属性。

`createRuntime(transport, handlers)` 优先调用类型化的本地处理方法，其他调用交给 transport。返回值带有可重复调用的 `dispose()`，会取消所有待处理的调用并拒绝新请求。传给 surface 的外部 runtime 由调用方管理。框架自行创建的 runtime 随宿主销毁。直接调用 `createMiniPage` 时，外部 runtime 和按页面实例化的 extension 不能同时传入。

## Frame v1、SX01、SX02 和 SX03

每个 surface 的 revision 从 1 递增。首次提交提供完整 order。后续未发送 order 时，旧顺序保持不变。带 order 的事务先解析移除与更新，再验证顺序和活动 ID 集一致。按压使用稳定节点 ID，已卸载和禁用节点忽略按压。scroll 参数为文档纵向绝对偏移，resize 参数为安全区内的逻辑宽高和设备缩放。

二进制帧用于 JS 与 Rust 之间的同步传递。数值小端、不强制对齐，未注明的浮点数为 f32，整数为 u32。帧数据由[编码器](../packages/sinex/src/binary.ts)和[解码器](../packages/cli/native/src/scene.rs)共同定义。

| 区段         | 字段                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 32 字节头    | ASCII SX01、SX02 或 SX03，revision，width、height、contentHeight，order、removed、changed 各自数量                                                     |
| SX02 和 SX03 | 两个 f64 组成 scrollRange [start, end)，偏移量 32 和 40。JS 中的 null 上界编码为正无穷。无窗口列表时用 SX01                                            |
| 仅 SX03      | 再追加两个 f64 组成 scrollCoverage [start, end)，偏移量 48 和 56。旧版 SX02 缺少覆盖区间，无法延后显示不完整的跳转帧                                   |
| 顺序和删除   | 每个 ID 占 4 字节。order 数量 0xffffffff 表示顺序未变                                                                                                  |
| 节点固定字段 | id、x、y、w、h、fill、border、ink、radius、borderWidth、fontSize、flags                                                                                |
| 变长字段     | 各以 u32 字节数开头的 UTF-8 正文和标签。图片正文保存资源名。与正文相同的标签省略                                                                       |
| 标志位       | 位 0 粗体，1–2 对齐，3 禁用，4 按钮，5 复选框，6 选中，7 图片，8–23 过渡毫秒，24–25 图片适配，26 隐藏辅助标签，27 布局过渡，28 输入框，29 禁用自动纠正 |
| 仅输入框     | 标签后追加 u32 编辑确认序号、f32 水平内边距、带 u32 字节长度的 UTF-8 提示文字                                                                          |

颜色字段按 0xRRGGBBAA 的整数值编码。无字符串内容的节点占 56 字节。`encodeFrame` 返回独立精确长度的 ArrayBuffer。`createFrameWriter` 面向同步宿主，下一次写入会复用同一内存，异步持有时必须复制有效前缀。接入新引擎时要同时运行字节样本和宿主端乱序、截断、非法几何检查。

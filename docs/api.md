# 公共 API

所有跨端组件从 `sinex` 导入，使用正常的 React JSX。Web 专用组件从 `sinex/dom` 导入。框架不会将普通 HTML、CSS 或依赖 DOM 的组件自动转换到原生宿主。

迁移已有设计系统时可选用 [React Native 组件适配层](react-native.md)。`sinex/react-native` 与 `sinex` 使用同一棵树，可以混用。

## 跨端组件

| API             | 约定                                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `View`          | 默认纵向排列。可设置 style、onPress、disabled 和 label。纯布局节点在提交前折叠。                                       |
| `Row`           | 横向排列，交叉轴默认居中。其余属性同 View。                                                                            |
| `Text`          | 接受一个字符串或数字。单行，默认高度为字号 × 1.4 向上取整，超出绘制框会裁切。                                          |
| `Paragraph`     | 接受一个字符串。按可用宽度在共享层分行，支持 lineHeight、maxLines 和末尾省略号。                                       |
| `TextInput`     | 单行受控输入框。必填 label、value 和 onChangeText。支持 placeholder、autoCorrect、disabled、onSubmitEditing 和 style。 |
| `Button`        | 字符串内容，onPress 为点击回调。默认高度 46。label 可提供比屏幕文案更明确的辅助功能名称。                              |
| `Checkbox`      | 受控组件，传入 checked、onChange、label。支持 disabled 和自定义 children。                                             |
| `Image`         | 通过 source 引用配置中的 PNG，默认高度 96。fit 支持 contain、cover 和 stretch。说明性图片请提供 label。                |
| `WindowList`    | 传入 renderRow。等高用 count 和 rowHeight，不等高用 layout。可传 itemKey、blockSize、overscan 和 offset。              |
| `ThemeProvider` | value 为完整 Theme。可用 lightTheme 加对象展开覆盖部分字段。                                                           |

## 布局与绘制

单位为逻辑像素。宿主负责安全区和设备缩放。布局以给定宽度为起点，输出坐标量化到 1/64 逻辑像素。以下是当前支持的子集。

- width、maxWidth、height、minHeight、padding、paddingX、paddingY、gap 均为数字。
- direction 支持 row 和 column。行内未指定宽度的子项默认平分剩余空间。列容器高度已知时，可以用正数 flex 分配剩余高度。
- align 管交叉轴，justify 管主轴。两者支持 start、center、end，justify 另支持 between。
- background、borderColor、color 使用 `#RRGGBB` 或 `#RRGGBBAA`。borderWidth、radius、fontSize 采用逻辑像素。weight 支持 regular 和 bold，textAlign 支持 start、center、end。
- transitionMs 为 0 到 65,535 毫秒，默认为 0。宿主线性插值背景、文字、边框颜色与圆角。显式设置 animateLayout 才插值位置和尺寸。每个可见绘制层独立插值，父节点动画不隐式带动子节点。
- 布局支持有限的弹性分配。容器没有自动折行、百分比和完整 flexbox 收缩。请为长文案预留宽度，并在目标语言下检查。带交互的容器应避免嵌套多个可点击控件。

```tsx
import { Image, Row, Text, View, WindowList, useViewport } from 'sinex'

export function Inbox() {
  const { width } = useViewport()
  return (
    <View style={{ padding: width < 400 ? 12 : 24, gap: 8 }}>
      <Row style={{ gap: 8 }}>
        <Image source="mark" style={{ width: 28, height: 28 }} />
        <Text style={{ weight: 'bold' }}>Inbox</Text>
      </Row>
      <WindowList
        count={100000}
        rowHeight={48}
        renderRow={(index) => <Text style={{ height: 48 }}>{'Item ' + (index + 1)}</Text>}
      />
    </View>
  )
}
```

WindowList 使用根滚动区域，自动记录自己在文档中的位置。默认分块为 12 行，视口前后保留缓冲行。重叠区域在 renderRow、行高和索引不变时复用，数据重排时建议用 itemKey 提供业务 ID。需要跨越卸载保留的行状态放在上层或外部 store。单行内容的实际高度应不超过分配的行高。不同浏览器与小程序存在最大文档尺寸，超大数据集请分页。

用 `blockSize` 控制触发列表更新的步长。用 `overscan` 控制整块覆盖区间前后额外保留多少行。等高列表的默认值取可见行数的四分之一向上取整，至少 4 行，最高为一个块的行数。不等高列表默认保留一整块。设为 0 仍能覆盖当前块内的完整视口，但跨块时几乎没有等待异步提交的余量。高速滑动、每行较小或 JS 计算量较大的场景，可适当增大缓冲。它不改变滚动步长。

### 不等高列表

等高路径直接计算行号，无需分配与列表总长度相关的数组。若不同类型的行有不同高度，用 `createRowLayout(heights)` 或 `createRowLayout(count, measure)` 建立只读索引。measure 是同步函数，为每一行返回包含留白在内的正数高度。数据、字号或可用宽度改变后按需要重建索引。

```tsx
import { useCallback, useMemo } from 'react'
import { createRowLayout, Text, WindowList } from 'sinex'

type Item = { id: string; title: string; heading: boolean }
export function Feed({ items }: { items: Item[] }) {
  const layout = useMemo(
    () => createRowLayout(items.length, (i) => (items[i]!.heading ? 72 : 44)),
    [items],
  )
  const render = useCallback(
    (i: number) => <Text style={{ height: layout.heightAt(i) }}>{items[i]!.title}</Text>,
    [items, layout],
  )
  return <WindowList layout={layout} itemKey={(i) => items[i]!.id} renderRow={render} />
}
```

索引将行高舍入到 1/64 逻辑像素，构建耗时为 O(n)，十万行的偏移表占 800,008 字节。读取 `count`、`height`、`heightAt(i)`、`offsetAt(i)` 为 O(1)。`offsetAt(count)` 是列表末尾。用 `indexAt(y)` 在 O(log n) 内查找包含该列表内纵坐标的行。精确行界属于下一行，越界坐标取最近一行，空列表返回 -1。当前不对未挂载的组件做异步测高。

数据源已提供随机访问的偏移量时，用 `createIndexedRowLayout(count, read)` 复用它。返回值同样可传给 `WindowList` 的 `layout`。例如每两行分别为 52 和 40 逻辑像素时，可直接用公式计算。

```ts
import { createIndexedRowLayout } from 'sinex'

const layout = createIndexedRowLayout(100_000, (i) => ({
  offset: Math.floor(i / 2) * 92 + (i % 2) * 52,
  length: i % 2 === 0 ? 52 : 40,
}))
```

`read(i)` 返回的 `{ offset, length }` 必须稳定且连续。第一行从 0 开始，行高包含分隔线，起点与终点各自舍入到 1/64 逻辑像素后仍需保留正高度。非空列表初始化仅读首尾行，按需校验访问到的位置，读取行高时检查与下一行是否连续。假设 read 为 O(1)，额外空间与初始化耗时均为 O(1)，按坐标查找为 O(log n)。不要原地修改索引，数据改变后创建新 layout。

实际高度需要等图片或字体到达时，用 `createMeasuredRows(keys, estimate)` 建立带业务键的索引。键必须唯一。测量前用 `rows.anchor(y)` 记录列表内的键和行内偏移，调用 `rows.measure(key, height)` 校正后重新渲染 `layout={rows.layout}`，并把滚动位置恢复到 `rows.restore(anchor)`。校正和查找为 O(log n)。重排后用新键序列重建索引并传入原锚点。原键已删除时使用原位置上接替的行，越界时使用末行。

在 `sinex/web` 中，`Row` 的直接子元素全部为 `WindowList` 且至少两列时，各列默认独立滚动，迟到的行高变化按原行号和行内偏移校正。`<Row sharedScroll>` 可显式共用文档滚动。传入 `offset` 或 `window` 的列表保留原滚动策略。其他宿主仍使用根滚动，可用 `window={{ first, height }}` 由应用按列传入首行和高度，只呈现放得下的完整行。

## 输入与段落

```tsx
import { useState } from 'react'
import { Paragraph, TextInput, View } from 'sinex'

export function Note() {
  const [draft, edit] = useState('')
  const [saved, save] = useState('')
  return (
    <View style={{ padding: 16, gap: 12 }}>
      <TextInput
        label="笔记"
        value={draft}
        onChangeText={edit}
        placeholder="按回车保存"
        onSubmitEditing={(value) => {
          save(value.trim())
          edit('')
        }}
      />
      <Paragraph maxLines={3} lineHeight={24}>
        {saved}
      </Paragraph>
    </View>
  )
}
```

输入值中的换行和制表符会归一为空格。回车回调拿到的是 React 当前接受的值。Web 使用真实 input 并等待组合输入结束。移动端的 UITextField 和 EditText 负责系统输入法，文字由同一套 GPU 渲染器绘制。原生编辑以递增序号确认，旧响应不会覆盖新按键。桌面支持组合、选区、字素删除、箭头和全选。多行编辑、复杂双向光标移动和各平台完整的编辑菜单仍需扩展。

需要保留原文时可设置 `autoCorrect={false}`。Web、iOS 和 Android 会向系统键盘请求关闭自动纠正。小程序和桌面输入法仍取决于平台设置。

### 复用 React 表单库

用 React Hook Form 的 `useController` 绑定受控值。将 `field.onChange` 传给 `TextInput.onChangeText` 或 `Checkbox.onChange` 即可。Sinex 组件没有 HTML 表单节点，焦点和提交由宿主处理，校验可使用提交模式。以下代码要求应用安装 `react-hook-form`。

```tsx
import { useController, useForm } from 'react-hook-form'
import { Button, Text, TextInput, View } from 'sinex'

export function Rename({ save }: { save: (name: string) => void }) {
  const form = useForm({ defaultValues: { name: '' }, shouldFocusError: false })
  const { field, fieldState } = useController({
    name: 'name',
    control: form.control,
    rules: { validate: (value) => value.trim().length > 0 || '请输入名称' },
  })
  const submit = form.handleSubmit(({ name }) => save(name.trim()))
  return (
    <View style={{ gap: 12 }}>
      <TextInput
        label="名称"
        value={field.value}
        onChangeText={field.onChange}
        onSubmitEditing={() => void submit()}
      />
      {fieldState.error && <Text>{fieldState.error.message ?? ''}</Text>}
      <Button onPress={() => void submit()}>保存</Button>
    </View>
  )
}
```

[完整示例](../tests/fixtures/Form.tsx)还包含复选框、错误信息和重置。[事件回放](../tests/form.test.mjs)在无 DOM 环境发送页面的 tap、input、submit 事件，验证空表单被拦截，中文和表情符号能被提交，成功后两个字段一起清空。

`measureText(text, { fontSize, weight })` 返回逻辑宽度。`wrapText(text, { width, fontSize, weight, maxLines })` 返回字符串数组。Paragraph 使用相同算法，行高默认取字号 × 1.45 向上取整。保留显式空行，合并普通空格和制表符。英文按词划分，长词按字素簇断行，中文考虑常见标点禁则。断行基于 Manrope 字宽和字偶距，表外字素按 1 em 估算。没有实现完整的 Unicode 断行、复杂连字宽度或富文本混排。

## 图片和字体

在 `sinex.config.ts` 里写 `assets: { mark: 'assets/mark.png' }`，组件使用 `<Image source="mark" />`。名称需匹配 `^[a-z][a-z0-9_-]{0,63}$`。当前仅接受本地 PNG，每边 1–2048 像素。构建时验证签名和尺寸，原生端按可见性异步读取并解码。图片素材随对应平台的应用包部署。资源名不接受网络 URL 或文件路径。

默认字体为 Manrope 400/700。原生端还内置单色 Noto Emoji。中文应用可在配置中写 `fontPreset: 'zh-Hans'`。Studio 已启用该预设，包含 GB 2312 的 6,763 个汉字以及常用标点。原生包附带约 2.03 MiB 的 TTF，Web 使用约 947 KiB 的 WOFF2。小程序默认将 WOFF2 内嵌为 Base64，包体增加约 1.23 MiB。可以用 `mini: { wechat: { inlineFallback: false } }` 让指定平台选择系统字体。宿主不支持内嵌字体时也可能使用系统字形。

对于文案固定的小程序，可同时配置 `fontPreset: 'zh-Hans'` 和 `miniFontSubset: true`。CLI 从所有页面和平台模块合并后的 JS 收集字符，在构建时用 HarfBuzz 裁剪预设并生成 WOFF2。它不影响原生与 Web 产物。可传字符串补充额外字符，例如 `miniFontSubset: '春夏秋冬'`。单独设置 `mini.wechat.fontSubset: false` 可恢复微信的完整预设。`inlineFallback: false` 的优先级更高，会取消中文字体嵌入。

CLI 无法推断动态生成、接口返回或用户输入的汉字。缺少的字符可能以系统字体显示，字形会有差异。需要动态中文且优先考虑一致性时保留默认的完整预设。详见[色谱构建和像素对照](performance.md#小程序的模板与传输量)。

iOS 和 Android 将简体中文预设编进原生模块的只读区，避免启动时额外复制完整字体。桌面版从随包资源读取。另一种选择是同时指定自有的 `fallbackFont` 和 `fallbackFontLicense`。自定义 TTF 大于 128 KiB 时，小程序构建会提示并跳过内嵌。原生端按应用内置字体回退，生僻字和其他文字可能缺字，请为目标语种提供覆盖完整的字体。

[字体文件和许可](../packages/cli/templates/fonts)随 CLI 分发。维护者可安装 fonttools、brotli 和 pyftsubset，将 `NOTO_SC_DIR` 指向解包的 `@expo-google-fonts/noto-sans-sc@0.4.4`，用 `scripts/subset-fonts.sh` 重建预设。打包应用无需 Python。

## Hooks 和运行时

- `useViewport()` 返回可用区域的 width、height、scale。尺寸改变会保留 React 组件状态。
- `usePage()` 获取宿主传入的只读初始位置 `{ path, query }`，默认是 `{ path: '/', query: {} }`。小程序主入口为 `/pages/home/index`。自定义宿主可设置 `Adapter.page`。它与组件内的 React Router 状态独立。
- `usePlatform()` 返回宿主名。插件可以使用自己的名称。优先用能力检测决定是否启用某项功能。
- `useTheme()` 返回当前 Theme。主题字段包括 background、foreground、surface、accent、onAccent、muted 和 radius。
- `useRuntime()` 返回当前 surface 独立的 Runtime。`supports(method)` 检查宿主能力，`invoke(method, params, options)` 进行带类型的请求。
- `usePreference(key, fallback)` 提供 value、setValue、ready 和 error。写入先更新本地显示，较晚完成的读取不会覆盖用户的新选择。组件间不自动广播，应用级状态可用 Context 或 Zustand 共享。

```tsx
import { Button, usePreference } from 'sinex'

export function Language() {
  const language = usePreference('settings.language', 'en')
  return (
    <Button onPress={() => language.setValue(language.value === 'en' ? 'zh' : 'en')}>
      {language.value === 'en' ? '中文' : 'EN'}
    </Button>
  )
}
```

| 方法                        | 参数                                | 结果与可用性                                                          |
| --------------------------- | ----------------------------------- | --------------------------------------------------------------------- |
| http.request                | `{ url, method?, headers?, body? }` | 返回文本响应 `{ status, headers, body }`。原生端显式启用 nativeHttp。 |
| storage.get                 | `{ key }`                           | 字符串或 null。内置移动、桌面、Web 和提供对应存储 API 的小程序宿主。  |
| storage.set                 | `{ key, value }`                    | 完成后返回 null。                                                     |
| storage.remove              | `{ key }`                           | 删除不存在的键也可成功。                                              |
| page.push、page.replace     | `{ path, query? }`                  | 打开新页面或替换当前页面。目标宿主需实现 navigateTo 或 redirectTo。   |
| page.back                   | `{ delta? }`                        | 返回上级，delta 是正整数，默认 1。宿主需实现 navigateBack。           |
| page.prefetch               | `{ root }`                          | 预取指定分包。宿主需实现 loadSubpackage，支持时取消会中止下载。       |
| clipboard.write、share.text | `{ text }`                          | Web 能力检测可用时调用，也可在其他宿主自行实现。                      |
| haptics.tap                 | `{}`                                | Web 支持震动时调用。                                                  |

键名允许 1–128 个 ASCII 字母、数字、点、下划线及短横线。字符串值限制为 65,536 个 UTF-16 代码单元。原生偏好存储使用应用专属目录和串行 I/O 线程。Web 使用 localStorage，小程序使用宿主存储。该接口适合普通偏好设置，不提供密钥存储。超时默认 15 秒，支持外部取消信号，最多 128 个并发请求。取消等待无法回滚已经执行的宿主写入。

### 宿主页面与应用内路由

每个宿主页面有独立的 React 根和运行时。在事件回调里调用 `runtime.invoke('page.push', { path: '/pages/color/index', query: { id: '2' } })`。路径以单个斜杠开头，路径段只接受英文字母、数字、下划线与连字符。query 的键和值以字符串传入，Sinex 将其逐个 URL 编码。接收端 `usePage().query` 保留宿主 onLoad 实际交付的值，避免对已经解码的数据重复处理。不要在页面参数中放入凭证。

成功返回 null。宿主拒绝时调用会失败，页面卸载时尚未完成的调用可能收到 ABORTED。请先通过 `runtime.supports` 判断方法可用性。没有宿主页面栈的平台可以使用 `sinex/navigation` 的内存模式或 React Router。目标路径、页面类型和栈深度仍受各平台限制，普通跳转接口不包含切换 tabBar。可参考[支付宝文档](https://miniprogram.alipay.com/docs/miniprogram/mpdev/api_ui_route_navigateto)与[快手文档](https://open.kuaishou.com/docs/develop/api-next/basic/route/ks.navigateTo.html)。

同一小程序 Runtime 在一次 `push`、`replace` 或 `back` 尚未确认时拒绝第二次跳转并返回 `BUSY`。拒绝、取消或确认后可以重新发起。预取不会改变当前页面。取消调用只能停止本地等待，已经交给宿主的导航仍可能完成。

### 单窗口路由、返回与恢复

`sinex/navigation` 的 `createRouteStack` 为每次打开分配独立 `key`。把控制器传给 `<RouteStack stack={stack}>{entry => …}</RouteStack>`，一个原生窗口只挂一个活动的系统导航所有者。默认用 React Activity 保留隐藏页的组件状态，隐藏页退出绘制、命中和可访问树。`keepAlive={false}` 会卸载非活动页，需持久化的草稿放入 `entry.state`。用 `stack.open(entry.key, path, state, options)` 打开、替换或覆盖页面，`stack.update(entry.key, state)` 更新当前实例，`stack.back(entry.key, result)` 返回。过期实例的调用会被拒绝，切换时原 `stack.signal` 被取消。结果回调只在进程内保留，随该实例出栈清除。

从检查点重建栈时先挂载栈顶。下面的页面在首次返回时按已校验的 `entry.state` 挂载，之前进程里的组件局部状态和回调不会重建。

应用提供含账号和数据版本的 `scope`、安全首页 `initial`、校验状态和权限的 `accept`，可用 `beforeBack` 拦截未保存退出。保存 `stack.checkpoint()` 后用 `checkpoint` 选项恢复，任一项校验失败都会退回首页。Web 调用 `stack.bindHistory(window)`，卸载时 `stack.dispose()`。移动端配置 `nativeScheme: 'sinexwork'`，并提供 `origin: 'sinexwork://app'` 和 `resolve(path, query)`。路径必须是本地路径，查询参数只解码一次，重复键会被拒绝。私有 scheme 不验证调用方身份，解析时仍需检查权限和业务 ID。完整示例见[跨端工单](../tests/fixtures/Workflow.tsx)。

Android 接收启动 Intent 和 `onNewIntent`，返回键或系统返回手势先由输入法处理，栈已到根页时交回系统。iOS 接收 Scene URL，支持左缘完成手势和辅助功能退出。暂停或挂载前收到多个链接时保留最新一条。其他路由器可通过 `useSystemNavigation` 提供自己的 `link`、`back`、`canBack` 和 `subscribe`。

### 分页和离线写入

`createPager(async (cursor, signal) => ({ items, next }))` 的 `next()` 一次只读取一批，首次游标为 `undefined`，末批返回 `next: null`。先渲染首批并允许交互，再取下一批。并发读取共用一次请求，失败保留游标，`cancel()` 会使迟到的结果失效。`done` 表示已读到末尾。

`createOutbox(runtime, storageKey, put)` 每个存储键由一个实例串行管理，先持久化一条 `{ id, body }` 再调 `put(id, body)`。用 `submit(id, body)` 提交，启动或重连后调用 `resume()`。写入待确认时拒绝不同的提交，最近一次成功记录留在本地以识别重复操作。应用必须使用稳定的业务 ID、校验服务器回读，并由服务器保证同一 ID 重送不会重复写入。存储限制包括 JSON 包装和确认标志。

### 请求和现有 React 库

```tsx
import { useQuery } from '@tanstack/react-query'
import { Text, useRuntime } from 'sinex'

// 由应用外层提供 QueryClientProvider
export function Status() {
  const runtime = useRuntime()
  const query = useQuery({
    queryKey: ['status'],
    queryFn: async ({ signal }) => {
      const result = await runtime.invoke(
        'http.request',
        { url: 'https://example.org/status' },
        { signal, timeout: 8000 },
      )
      if (result.status !== 200) throw Error(String(result.status))
      return result.body
    },
  })
  return <Text>{query.data ?? (query.isError ? 'Request failed' : 'Loading')}</Text>
}
```

请将地址替换为应用自己的服务。GET 为默认方法，还可用 POST、PUT、DELETE 和 PATCH，部分小程序宿主会限制方法和域名。正文为 UTF-8 文本，收发各限 2 MiB。响应头键名转为小写，排除 Set-Cookie。HTTP 错误状态也返回响应。网络、取消和超时问题通过 SinexError 报告。Web 使用 fetch，省略凭证并拒绝重定向。小程序使用平台 request，适配[支付宝请求字段](https://pds.alipay.com/docs/miniprogram/mpdev/api_network_request)和[快手请求字段](https://open.kuaishou.com/docs/develop/api/network/request/request)等差异。

原生端配置 `nativeHttp: true` 后链接 HTTP 客户端，支持 HTTPS，不跟随重定向。最多 4 个工作线程和 16 个排队请求，底层请求时限上限 120 秒。取消会停止 JS 等待并跳过尚未开始的请求。正在读写的网络连接可能继续至完成或超时。框架不提供全局 fetch、浏览器 Cookie 环境、文件上传或流式响应。

`sinex/navigation` 另提供轻量的 `createNavigation` 与 `usePath`。非浏览器环境自动使用内存栈，也可显式选择 memory。浏览器默认 hash。连续两次 `push` 同一路径会产生两条历史记录。这套接口不自动接管系统返回。需要 React Router 的路径参数、返回和查询串时可使用 [MemoryRouter 示例](../tests/fixtures/Router.tsx)。CLI 按需注入 URL、URLSearchParams 和取消信号的局部绑定。

## 在测试中挂载

```tsx
import { render } from 'sinex/testing'
import App from './App'

const app = render(<App />, { viewport: { width: 390, height: 844, scale: 3 } })
const add = app.byLabel('Add one', 'button')
app.press(add.id)
const frame = app.display.snapshot()
app.resize({ width: 960, height: 760, scale: 2 })
app.unmount()
```

byLabel 要求唯一匹配。tap 接收文档坐标，press 直接使用节点 ID。用 `edit(id, value, sequence?)` 模拟输入，`submit(id)` 提交。display 提供按绘制顺序迭代、hit、scrollRange 和独立 snapshot。可注入 runtime 进行能力测试，或用 trace 回调检查 measured、painted、changed、retained 和 reordered。自定义宿主还可以[运行适配器契约检查](architecture.md)。

## 浏览器专用层

`mount` 来自 `sinex/web`，第一个参数是有明确尺寸的空元素，第二个是 React 元素，第三个是可选 Runtime。它可与 React DOM 根并存。使用 HTML 表单、浏览器弹窗、React DOM 第三方组件时，在独立的 DOM 根导入 `sinex/dom` 和 `sinex/styles.css`。参考 [工作台](../examples/studio/src/main.tsx) 和 [组件面板](../examples/studio/src/Panels.tsx)。

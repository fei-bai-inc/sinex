# 复用 React Native 组件

适合已有 React 组件、设计系统或业务逻辑，准备把同一界面移到多种宿主的项目。适配层把支持的组件转换成 Sinex 布局节点。原生仍由 Rust 与 GPU 自绘，小程序仍生成自己的模板和更新指令。没有额外的 React Native 运行时、原生桥或 Metro 工程。

## 选择接入方式

已有 Sinex 项目可以直接从 `sinex/react-native` 导入组件。对不依赖 `react-native` 这个包名的业务代码，这一步就够了。普通模板没有全局别名。

第三方组件固定从 `react-native` 导入时，在源码工作区根目录创建单独的移植项目。

```sh
npm ci
npm run create -- ../my-rn-app --local --react-native
cd ../my-rn-app
npm install
npm run dev
```

模板把 `react-native` 写成 `file:vendor/react-native` 本地依赖。它只转出 `sinex/react-native` 的代码与类型。项目源码、已安装的第三方 JS 和它的声明文件因此能解析到同一份组件实现。请保留 `vendor/` 与 lockfile，避免在现有 Metro 项目中替换 React Native 本体。第三方库若依赖特定版本、深层路径或其他原生模块，仍需单独评估。

## 一个可运行的列表

在带 `--react-native` 的模板中用下面的代码替换 `App.tsx`。普通模板可把导入路径改为 `sinex/react-native`。

```tsx
import { useState } from 'react'
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native'

const tasks = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), name: 'Task ' + (i + 1) }))
const layout = (_: unknown, index: number) => ({ index, offset: index * 52, length: 52 })

export default function App() {
  const [selected, select] = useState('')
  return (
    <View style={styles.page}>
      <FlatList
        data={tasks}
        getItemLayout={layout}
        extraData={selected}
        ListHeaderComponent={<Text style={styles.title}>Inbox</Text>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityLabel={item.name}
            style={[styles.task, selected === item.id && styles.active]}
            onPress={() => select(item.id)}
          >
            <Text numberOfLines={1} ellipsizeMode="clip">
              {item.name}
            </Text>
          </Pressable>
        )}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { padding: 16, backgroundColor: '#f5f5f4' },
  title: { fontWeight: '700', fontSize: 24, lineHeight: 48 },
  task: {
    height: 48,
    borderRadius: 10,
    backgroundColor: 'white',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  active: { backgroundColor: '#d8f9be' },
})
```

每行 52 逻辑像素，其中卡片高 48，剩余 4 用作间隔。行偏移相对于列表数据区，表头不计入首行偏移。Sinex 用[按需读取的行索引](api.md#不等高列表)定位首行，只挂载视口和缓冲区附近的行。列表外的状态会在卸载再挂载后继续生效。

## 可移植范围

| 接口                            | 当前约定                                                                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `View`、`SafeAreaView`          | 支持静态样式、子节点和 accessibilityLabel。SafeAreaView 与 View 等价，可用区域由宿主提供，组件本身不再加边距。                                                                              |
| `Text`                          | 支持字符串、数值及其数组。共享段落换行，可限制 numberOfLines 并在尾部截断。固定单行标签可用 numberOfLines={1} 和 ellipsizeMode="clip"。不支持嵌套富文本。                                   |
| `Pressable`、`TouchableOpacity` | 回调为无参数 onPress，支持 disabled、静态子节点、静态样式和按钮角色。提供 accessibilityLabel，或直接包裹一个 Text。TouchableOpacity 与 Pressable 共用实现。                                 |
| `Button`                        | title、onPress、disabled、accessibilityLabel 和作为背景色的 color。                                                                                                                         |
| `TextInput`                     | 单行受控输入，传 value 与 onChangeText，使用 accessibilityLabel 或 placeholder。支持 editable、autoCorrect 和 onSubmitEditing，通过 event.nativeEvent.text 取得提交值。用 height 控制高度。 |
| `Image`                         | source 为 `{ uri: 'asset://mark' }` 等已登记的本地 PNG。支持 cover、contain、stretch 和 accessibilityLabel。                                                                                |
| `FlatList`                      | 必须提供 getItemLayout。支持 data、renderItem、keyExtractor、extraData、contentContainerStyle 以及表头、表尾、空态组件。滚动容器为页面根节点。                                              |
| `StyleSheet`                    | create 冻结每个样式对象，flatten 与 compose 支持嵌套数组和条件样式。后面的同名值覆盖前面。                                                                                                  |
| `useWindowDimensions`           | width、height 和 scale 随宿主视口变化。当前 fontScale 固定为 1。                                                                                                                            |
| `Platform`                      | OS 是构建目标名。select 先匹配具体目标，再在五个原生目标上尝试 native，最后回退到 default。脱离 CLI 且无目标注入时 OS 为 unknown。                                                          |

布局使用非负数值逻辑尺寸。支持 width、height、minHeight、maxWidth、padding 及横纵向 padding、gap、rowGap、columnGap、行列方向、主轴与交叉轴对齐、flex 和 flexGrow。统一布局模型见[布局与绘制](api.md#布局与绘制)。支持圆角、纯色边框、背景、文字颜色、字号、行高、文本对齐以及 400 和 700 字重。颜色支持 3、4、6、8 位十六进制和 black、white、transparent、red、green、blue。

`display: 'none'` 会卸载子树。传入不支持的属性或样式通常会触发类型错误或运行时报错。百分比尺寸、完整 Yoga 算法、绝对定位、Animated、手势库、命令式视图引用和 NativeModules 都需要另行处理。可用[按平台选文件](targets.md#共用业务代码分别打包宿主实现)隔离实现，并把宿主设备调用放在 [Runtime](api.md#hooks-和运行时) 中。查看[组件源码](../packages/sinex/src/react-native.tsx)及[样式映射](../packages/sinex/src/portable/rn-style.ts)可核对具体属性。

## 接入 Shopify Restyle

[训练日志](../examples/restyle/README.md)安装了 `@shopify/restyle@2.4.5`。它使用 [Restyle 的 Box 和 Text](https://shopify.github.io/restyle/fundamentals/components/predefined-components/)、响应式主题以及 [FlatList](https://reactnative.dev/docs/flatlist) 接口的上述子集。[主题和数据](../examples/restyle/src/training.ts)定义 640 宽度的断点、间距、颜色和行几何。[业务界面](../examples/restyle/src/App.tsx)只引入 React、Restyle、react-native 和本地数据，宿主初始化留给入口。Restyle 这个版本的两个声明文件引用了裸模块 types，示例通过 [env.d.ts](../examples/restyle/src/env.d.ts) 只补齐 BaseTheme，保留严格类型检查。

从工作区根目录可运行下列命令。浏览器检查需要先安装 Playwright 的 Chromium 和 WebKit，微信检查另需本机开发者工具。最后一个命令需要本机 Rust 工具链。

```sh
npm run restyle -- dev
# 在另一个终端中执行
npm run restyle -- verify
npm run test:restyle
npm run test:restyle:parity -- --web
npm run test:restyle:wechat
npm run bench:restyle
```

为避免重渲染整个列表，训练日志用稳定的 renderItem 和不可变数据，只让总计、单位开关和每行的距离标签订阅单位变化。标签按固定高度裁切，避免重新计算段落换行。使用这种写法时要先核对最长内容和最窄屏幕，需换行的文字保留段落路径。对照实现见[整行更新版本](../tests/bench/stride.tsx)，实测范围见[性能报告](performance.md#第三方组件与列表更新)。

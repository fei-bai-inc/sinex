# Sinex 色谱

从 12 个色样中筛选深浅，打开颜色详情，切换下一色，再返回原筛选结果。两个宿主页面共用 React、色值和字体。下图为微信、抖音开发者工具的模拟器画面，点击图片可查看[采集记录](../../docs/results/mini-hosts.md)。

[![微信与抖音模拟器中的晴空详情](../../docs/results/screens/hosts-palette.png)](../../docs/results/mini-hosts.md)

在仓库根目录运行以下命令。

```sh
npm ci
npm run mini -- verify
npm run mini -- build wechat
npm run mini -- dev wechat
```

将 `examples/mini-pages/dist/wechat/` 导入对应工具。微信模板只提供占位 ID，请通过环境变量 `SINEX_WECHAT_APPID` 填入自己的公开测试 ID。也可以把目标换成 `alipay`、`baidu`、`douyin` 或 `kuaishou`。

- [项目配置](sinex.config.ts) 注册详情页和平台扩展。色谱的文案来自本地模块，启用 `miniFontSubset` 只打包用到的中文预设字形，微信未压缩目录预算定为 350,000 字节。如果已设置 `SINEX_WCC_DIR` 指向 wcc 和 wcsc，`verify` 还会调用本机编译器检查两页的模板与样式。
- [首页](src/App.tsx) 使用不等高行、稳定业务键和 `page.push`。
- [详情页](src/Color.tsx) 读取 `usePage().query`，通过 `page.replace` 切换颜色，使用 `page.back` 返回。没有上级页面时尝试打开首页。
- [共享扩展](src/clipboard.ts) 用 `setClipboardData({ data })` 连接[微信](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts)、[抖音](https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/develop/api/device/pasting-board/tt-set-clipboard-data)、[快手](https://open.kuaishou.com/docs/develop/api-next/device/clipboard/ks.setClipboardData)与[百度](https://m.w3cschool.cn/baiduapp/baiduapp-jdti39rq.html)。[支付宝扩展](src/clipboard.alipay.ts)使用 [my.setClipboard](https://miniprogram.alipay.com/docs/miniprogram/mpdev/API_Device_Clipboard_setClipboard) 的 `text` 参数。业务代码统一调用 `clipboard.write`，接口缺失时隐藏入口。五端的写入和返回结果均使用模拟 API 测试。

安装微信开发者工具后，可在仓库根目录执行 `npm run test:wechat:pages -- --view`。下方预览来自本机 WCC、WCSC 编译结果在 Chromium 内的投影。该测试中的路由和剪贴板使用模拟 API，没有访问系统剪贴板。

<img alt="颜色列表" width="290" src="../../docs/results/screens/mini-colors.png" /> <img alt="远山的详情页" width="290" src="../../docs/results/screens/mini-color-detail.png" />

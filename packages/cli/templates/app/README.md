# My App

[中文快速开始](README.zh.md)

Run `npm install` and `npm run dev`. Edit the shared React component in `App.tsx`. Set the application identifier in `sinex.config.ts`.

- `npm run build` checks TypeScript and prepares `dist/web`.
- `npm run sinex -- verify` builds the mini-programs in temporary directories and runs the SDK's standard Page interaction checks. Append a target name to select one platform.
- `npm run sinex -- probe wechat` builds a standalone device check. Open `dist/_probe/wechat` in its host, tap Run test and inspect the local SINEX_PROBE summary. It measures delivery up to the callback, not screen presentation.
- `npm run sinex -- build wechat` emits a mini-program directory. Set `SINEX_WECHAT_APPID` to your public test AppID for the IDE. The default value is a placeholder. Use `douyin`, `alipay`, `baidu` or `kuaishou` for other dialects. Use `npm run sinex -- dev wechat` to watch sources and rebuild.
- `npm run sinex -- sync android` produces the JS bundle without a native compiler.
- `npm run sinex -- build android` builds ARM64 with Rust, JDK 17, Android SDK 36, NDK, libclang and Gradle 8.14.3.
- `npm run sinex -- build ios` targets the simulator with Xcode, XcodeGen, Rust and the iOS simulator toolchain.
- Run `npm run sinex -- build macos`, `windows` or `linux` on the corresponding desktop OS with Rust and a C compiler installed.

The root scene scrolls. Sizes are logical pixels. Colors use #RRGGBB or #RRGGBBAA.
Keep DOM components in a dedicated web entry. Configure platform credentials and distribution signing separately.

If this project was created with `--react-native`, keep `vendor/react-native`. It maps `react-native` imports to the portable component subset in `sinex/react-native`. FlatList requires getItemLayout. Native modules and full Yoga layout are outside the subset.

Enable `fontPreset: 'zh-Hans'` for the bundled Simplified Chinese font. Set `nativeHttp: true` for the native HTTP client and use `useRuntime().invoke('http.request', { url })` in a component callback. Use `mini.wechat.extension` for a per-page module exporting a `MiniExtension` from `sinex/mini`. Include additional TypeScript source files in `tsconfig.json`.

Add `miniPages` for extra host routes. Each entry has a path such as `pages/detail/index`, an optional React component module in `entry` and optional JSON overrides in `config`. Read the initial path and query via `usePage()`. Relative imports like `./Card` prefer `Card.ios.tsx`, then `Card.native.tsx`, then the shared file on iOS. A mini-program similarly prefers its own platform suffix and then `.mini`.

## License

This starter defaults to [MIT](LICENSE). Keep the copyright and permission notices when distributing copies or substantial portions of the starter or Sinex. You can choose terms for your own code. Preserve the applicable third-party and font notices separately.

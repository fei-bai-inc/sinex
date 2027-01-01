# @sinex/cli

Build portable React applications for native GPU hosts, browsers and mini-programs. Node.js 22.13+ is required.
After the matching SDK and CLI are published, use `npm exec --package=@sinex/cli@0.1.0 -- sinex create my-app`, then run `npm install` and `npm run dev` inside `my-app`. For an unpublished checkout use the workspace command below.

```ts
import { defineConfig } from '@sinex/cli'

export default defineConfig({
  id: 'dev.example.app',
  name: 'My App',
  entry: 'src/App.tsx',
})
```

Run `sinex doctor` to inspect local tools and `sinex targets` to list built-in and custom targets. Use `sinex dev` for the browser, `sinex build wechat` for a mini-program, or `sinex build macos` on a Mac with Rust. Native mobile builds additionally need their respective platform SDKs. Use `sinex sync android` for a JS and asset bundle only.

The project template includes a TypeScript application and a web mount. Development builds do not configure distribution credentials. The source workspace supports `sinex create my-app --local` to vendor both workspace packages before publication.

To reuse compatible React Native components, run `sinex create my-app --local --react-native`. This template adds a local `file:vendor/react-native` dependency forwarding to the Sinex component subset. Keep it in a separate project from an existing Metro application. The regular starter has no such alias.

The built-in mini-program dialects are `wechat`, `douyin`, `alipay`, `baidu` and `kuaishou`. Add a dialect through `miniPrograms`, a host API module through `mini[platform].extension`, or an independent build target through `plugins`. `sinex dev <target>` watches application dependencies, platform modules and assets. Enable the optional Simplified Chinese font with `fontPreset: 'zh-Hans'`. Native HTTP requires `nativeHttp: true`.

Add `miniPages: [{ path: 'pages/detail/index', entry: 'src/Detail.tsx' }]` for host navigation. Multiple pages share a CommonJS runtime and one global font stylesheet. Platform suffixes on relative source imports and conditional package exports allow applications to select dependencies at build time.

WeChat groups pages with private entries by directory when every additional page has its own entry outside the home directory and the app has no tab bar or declared packages. Set `mini.wechat.splitPages` to `false` for one bundle, or set `subpackage` on individual WeChat page entries. `mini.wechat.packageBudgets` limits local bytes by `main` and subpackage root. Verify the final size with the vendor tools.

Set `nativeScheme` to register a private URL scheme on Android and iOS. Mount a navigation owner from `sinex/navigation` and validate incoming links in the application.

Run `sinex verify` for all project mini-programs or `sinex verify wechat --json` for one dialect. Each check builds the app in a temporary directory and exercises a separate reference page. Configure `mini[platform].maxBytes` to enforce an output budget. Use `setDataMode: 'coalesce'` only when the host reliably invokes the setData completion callback. Static pages using the Chinese preset can opt into `miniFontSubset` when all required text is known at build time.

Use `sinex probe wechat` to build an independent test page in `dist/_probe/wechat`, or `sinex probe` for every mini-program dialect. Open the project in the host and tap Run test. It checks 24 values after each update and prints a local SINEX_PROBE summary with render times, setData callback times and patch sizes. The callback is not a display timestamp. No timing data is uploaded.

## License

The CLI and starter code use the [MIT License](LICENSE). Generated projects include this notice. Third-party dependencies retain their own terms. See the [font notices](templates/fonts) for Manrope, Noto Emoji and Noto Sans SC under the SIL Open Font License 1.1.

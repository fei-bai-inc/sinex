import type { MiniAPI, MiniExtension } from 'sinex/mini'

type ClipboardHost = MiniAPI & {
  setClipboard?(options: { text: string; success(): void; fail(reason: unknown): void }): void
}

const extension: MiniExtension<ClipboardHost> = ({ api }) => {
  if (!api.setClipboard) return {}
  return {
    methods: {
      'clipboard.write': ({ text }) =>
        new Promise<null>((resolve, reject) => {
          api.setClipboard!({ text, success: () => resolve(null), fail: reject })
        }),
    },
  }
}
export default extension

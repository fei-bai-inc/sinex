import type { MiniAPI, MiniExtension } from 'sinex/mini'

type ClipboardHost = MiniAPI & {
  setClipboardData?(options: { data: string; success(): void; fail(reason: unknown): void }): void
}

const extension: MiniExtension<ClipboardHost> = ({ api }) => {
  if (!api.setClipboardData) return {}
  return {
    methods: {
      'clipboard.write': ({ text }) =>
        new Promise<null>((resolve, reject) => {
          api.setClipboardData!({ data: text, success: () => resolve(null), fail: reject })
        }),
    },
  }
}
export default extension

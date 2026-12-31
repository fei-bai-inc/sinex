declare module 'subset-font' {
  export default function subsetFont(
    source: Buffer,
    text: string,
    options: { targetFormat: 'woff2' },
  ): Promise<Buffer>
}

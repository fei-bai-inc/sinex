// A self-contained, hand-bound native mini-program page. No harness, renderer
// or frame clock. Match the same two buttons and color toggles as Grid.tsx.
function values(count, first, others) {
  const patch = { activeFirst: !!(first % 2) }
  if (count === 24) patch.activeRest = !!(others % 2)
  for (let i = 0; i < count; i++) {
    patch['v' + i] = String(i * 200 + (i === 0 ? first : others)).padStart(4, '0')
  }
  return patch
}
Page({
  data: values(24, 0, 0),
  onLoad() {
    this.first = this.others = 0
  },
  updateOne() {
    this.setData(values(1, ++this.first, this.others))
  },
  updateAll() {
    this.setData(values(24, ++this.first, ++this.others))
  },
})

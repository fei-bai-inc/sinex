import type { Color } from 'sinex'
export const colors = [
  ['晴空', 'Blue hour', '#345DDD', true],
  ['薄荷', 'Mint', '#A5E4CA', false],
  ['远山', 'Pine', '#204F46', true],
  ['晨光', 'Daylight', '#FAD573', false],
  ['海盐', 'Sea salt', '#D8E9EF', false],
  ['晚霞', 'Apricot', '#FFA675', false],
  ['山茶', 'Camellia', '#AC3548', true],
  ['靛蓝', 'Indigo', '#272B56', true],
  ['春芽', 'Sprout', '#C8E38A', false],
  ['陶土', 'Clay', '#934825', true],
  ['雾紫', 'Lilac', '#DFD4FE', false],
  ['墨色', 'Ink', '#1B2224', true],
] as const satisfies readonly [string, string, Color, boolean][]
export const paper = '#FAF9F5'
export const ink = '#1B2224'
export const detail = '/pages/color/index'
export function notice(e: unknown) {
  return (e as { code?: string })?.code === 'ABORTED' ? '' : '页面打开失败，请重试'
}

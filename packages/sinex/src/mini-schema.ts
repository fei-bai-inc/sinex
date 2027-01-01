/** Shared by the template compiler and the page writer. The optional last two
 * columns are read only by image and input elements. Keep all values JSON-safe. */
export const columns = Object.freeze({
  id: 0,
  style: 1,
  y: 2,
  role: 3,
  text: 4,
  label: 5,
  disabled: 6,
  checked: 7,
  extra: 8,
  mode: 9,
} as const)
export type MiniTuple = [
  id: number,
  style: number,
  y: number,
  role: string,
  text: string,
  label: string | null,
  disabled: boolean,
  checked: boolean,
  sourceOrPlaceholder?: string,
  mode?: string,
]
/** Rows bind the paint array directly and replace it when the tree changes order. */
export type MiniDataFormat = 'plain' | 'indexed' | 'rows'

/** Static reLaunch control available when the page module cannot be loaded. */
export const recoveryStyle =
  'position:absolute;left:0px;top:0px;width:240px;height:44px;line-height:44px;'

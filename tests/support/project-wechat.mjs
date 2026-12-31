// Interpret already compiled WCC nodes in a sized browser container.
export async function project(page, root, top = 0) {
  await page.evaluate(
    ({ root, top }) => {
      const container = document.createElement('div')
      container.style.cssText = root.attr.style
      for (const row of root.children) {
        const { tag, attr, children } = row
        const node = document.createElement(
          { 'wx-view': 'div', 'wx-input': 'input', 'wx-image': 'img' }[tag],
        )
        node.className = attr.class
        node.style.cssText = attr.style
        if (tag === 'wx-image') {
          node.src = attr.src
          node.style.objectFit = { scaleToFill: 'fill', aspectFit: 'contain', aspectFill: 'cover' }[
            attr.mode
          ]
        } else if (tag === 'wx-input') {
          node.value = attr.value
          node.disabled = attr.disabled
          node.placeholder = attr.placeholder
          node.classList.add('sx-input')
          const style = document.createElement('style')
          style.textContent = '.sx-input::placeholder{' + attr.placeholderStyle + '}'
          container.append(style)
        } else if (tag === 'wx-view') node.textContent = children.join('')
        else throw Error('Unexpected WCC tag ' + tag)
        container.append(node)
      }
      // Use the same sized scroll container in both documents. Scrolling
      // window instead changes the compositor's pixel snapping at 2.625x.
      const viewport = document.createElement('div')
      viewport.style.cssText =
        'height:100%;width:100%;overflow:auto;overflow-anchor:none;position:relative;isolation:isolate'
      viewport.append(container)
      document.body.replaceChildren(viewport)
      viewport.scrollTop = top
    },
    { root, top },
  )
}

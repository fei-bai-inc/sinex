import { mount } from 'sinex/web'
import App from './App'

const surface = mount(document.getElementById('root')!, <App />)
if (import.meta.hot) import.meta.hot.dispose(() => surface.unmount())

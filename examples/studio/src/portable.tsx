import { mount } from 'sinex/web'
import App from './App'
import './portable.css'

const surface = mount(document.getElementById('root')!, <App />)
import.meta.hot?.dispose(() => surface.unmount())

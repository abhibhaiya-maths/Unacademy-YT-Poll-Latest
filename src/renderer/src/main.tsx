import { createRoot } from 'react-dom/client'
import App from './App'
import Bubble from './Bubble'
import Analytics from './Analytics'
import './styles.css'
import './studio.css'

const isBubble = window.location.hash === '#bubble'
if (isBubble) document.documentElement.classList.add('bubble')
if (window.location.hash === '#analytics') document.documentElement.classList.add('anw') // its own normal window: no rounded panel
createRoot(document.getElementById('root')!).render(isBubble ? <Bubble /> : window.location.hash === '#analytics' ? <Analytics privateWindow onClose={() => window.close()} /> : <App />)

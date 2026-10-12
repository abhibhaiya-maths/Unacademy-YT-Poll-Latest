import { createRoot } from 'react-dom/client'
import App from './App'
import Bubble from './Bubble'
import './styles.css'

const isBubble = window.location.hash === '#bubble'
if (isBubble) document.documentElement.classList.add('bubble')
createRoot(document.getElementById('root')!).render(isBubble ? <Bubble /> : <App />)

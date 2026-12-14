import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/newsreader'
import '@fontsource-variable/newsreader/opsz-italic.css'
import './styles.css'
import './panel.css'
import { App } from './App'
import { IntroWindow } from './Intro'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {location.hash === '#intro' ? <IntroWindow /> : <App />}
  </StrictMode>
)

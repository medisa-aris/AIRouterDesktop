import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import 'highlight.js/styles/github.css'
import './styles/app.css'
import './styles/chat.css'
import './styles/config.css'
import './styles/routeviz.css'
import './styles/tokens.css'
import './styles/workspace.css'
import './styles/proxy.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

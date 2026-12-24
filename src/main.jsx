import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import './index.css'
import ErrorBoundary from './components/ErrorBoundary'
import { installErrorReporting } from './lib/errorLog'
import { keepAppOnPhone } from './lib/push'

installErrorReporting()
if (import.meta.env.PROD) keepAppOnPhone()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
)

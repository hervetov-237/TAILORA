import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
}

class PwaErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="ask-overlay" style={{ background: '#F1F5FB' }}>
          <div className="ask-box" style={{ textAlign: 'center' }}>
            <h2 style={{ marginTop: 0, color: '#023A8F' }}>Tailora</h2>
            <p style={{ color: '#0F1B33' }}>
              Une ressource indispensable n&apos;a pas pu être chargée. Vérifiez
              votre connexion Internet puis réessayez. Vos données locales sont
              conservées.
            </p>
            <button
              type="button"
              className="btn"
              onClick={() => window.location.reload()}
            >
              Réessayer
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <PwaErrorBoundary>
    <App />
  </PwaErrorBoundary>
);


import {StrictMode, Component, ErrorInfo, ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Intercept and suppress cross-origin / iframe script errors gracefully
if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    if (event.message === 'Script error.' || event.message?.includes('Script error')) {
      console.warn('Gracefully suppressed cross-origin or sandboxed Script error event:', event);
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  const originalOnError = window.onerror;
  window.onerror = function (message, source, lineno, colno, error) {
    const msgStr = String(message || '');
    if (msgStr === 'Script error.' || msgStr.includes('Script error')) {
      console.warn('Gracefully suppressed cross-origin or sandboxed Script error via window.onerror:', message);
      return true; // Prevents default browser handling
    }
    if (originalOnError) {
      return originalOnError.apply(this, arguments as any);
    }
    return false;
  };

  window.addEventListener('unhandledrejection', (event) => {
    const reasonStr = String(event.reason || '');
    if (reasonStr.includes('Script error')) {
      console.warn('Gracefully handled unhandled rejection related to script errors:', event.reason);
      event.preventDefault();
      event.stopPropagation();
    } else {
      console.warn('Gracefully handled unhandled rejection:', event.reason);
    }
  });
}

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public props!: ErrorBoundaryProps;
  public state: ErrorBoundaryState = {
    hasError: false,
    error: null
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const errorMsg = error?.message || '';
    if (errorMsg === 'Script error.' || errorMsg.includes('Script error')) {
      // Return normal state since this is a benign cross-origin exception we want to ignore
      return { hasError: false, error: null };
    }
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    const errorMsg = error?.message || '';
    if (errorMsg === 'Script error.' || errorMsg.includes('Script error')) {
      console.warn('React caught benign cross-origin Script error:', error, errorInfo);
      return;
    }
    console.error('Uncaught error inside React tree:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          backgroundColor: '#0A0B0E',
          color: '#E2E8F0',
          fontFamily: 'system-ui, sans-serif',
          padding: '24px',
          textAlign: 'center'
        }}>
          <div style={{
            maxWidth: '500px',
            background: '#111317',
            border: '1px solid #1E293B',
            borderRadius: '16px',
            padding: '32px',
            boxShadow: '0 4px 30px rgba(0,0,0,0.5)'
          }}>
            <h1 style={{ fontSize: '20px', fontWeight: 'bold', color: '#EF4444', marginBottom: '16px' }}>
              System Error Encountered
            </h1>
            <p style={{ fontSize: '14px', color: '#94A3B8', marginBottom: '24px', lineHeight: '1.5' }}>
              RAYZ Pro has encountered a temporary runtime script exception. You can clear cache or reload to restore active terminal connection.
            </p>
            <div style={{
              background: '#0C0E12',
              border: '1px solid #1E293B',
              borderRadius: '8px',
              padding: '12px',
              fontFamily: 'monospace',
              fontSize: '12px',
              color: '#F8FAFC',
              textAlign: 'left',
              overflowX: 'auto',
              marginBottom: '24px',
              maxHeight: '120px'
            }}>
              {this.state.error?.message || 'Script error'}
            </div>
            <button
              onClick={() => {
                try {
                  window.localStorage.clear();
                  window.location.reload();
                } catch (e) {
                  window.location.reload();
                }
              }}
              style={{
                background: '#3B82F6',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                padding: '10px 20px',
                fontSize: '13px',
                fontWeight: 'bold',
                cursor: 'pointer',
                transition: 'background 0.2s'
              }}
              onMouseOver={(e) => (e.currentTarget.style.backgroundColor = '#2563EB')}
              onMouseOut={(e) => (e.currentTarget.style.backgroundColor = '#3B82F6')}
            >
              Reset Session & Reload
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

// Register PWA Service Worker Safely
try {
  let isIframe = false;
  try {
    isIframe = typeof window !== 'undefined' && window.self !== window.top;
  } catch (e) {
    isIframe = true;
  }
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    const sw = navigator.serviceWorker;
    if (sw) {
      if (isIframe) {
        // Unregister any active service workers inside iframes to prevent interception issues
        sw.getRegistrations().then((registrations) => {
          for (const registration of registrations) {
            registration.unregister().catch(() => {});
          }
        }).catch((err) => {
          console.warn('Service Worker getRegistrations caught error in iframe:', err);
        });
      } else {
        window.addEventListener('load', () => {
          try {
            sw.register('/sw.js')
              .then((reg) => console.log('Service Worker registered successfully!', reg.scope))
              .catch((err) => console.warn('Service Worker registration failed:', err));
          } catch (err) {
            console.warn('Service Worker registration threw an exception:', err);
          }
        });
      }
    }
  }
} catch (err) {
  console.warn('Service Worker is not accessible or allowed in this frame:', err);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);


import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/manrope';
import App from './App';
import LiveTv from './components/LiveTv';
import './styles.css';
import './mobile.css';
import './live.css';
import './watch.css';

function Root() {
  const [demo, setDemo] = React.useState(false);
  React.useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    function fitDialog() {
      if (!viewport || viewport.scale !== 1) {
        root.style.removeProperty('--visible-height');
        root.style.removeProperty('--visible-bottom');
        return;
      }
      const bottom = Math.max(0, root.clientHeight - viewport.height - viewport.offsetTop);
      root.style.setProperty('--visible-height', `${Math.floor(viewport.height)}px`);
      root.style.setProperty('--visible-bottom', `${Math.ceil(bottom)}px`);
    }
    fitDialog();
    viewport.addEventListener('resize', fitDialog);
    viewport.addEventListener('scroll', fitDialog);
    window.addEventListener('resize', fitDialog);
    return () => {
      viewport.removeEventListener('resize', fitDialog);
      viewport.removeEventListener('scroll', fitDialog);
      window.removeEventListener('resize', fitDialog);
    };
  }, []);
  return demo ? <App onLive={() => setDemo(false)} /> : <LiveTv onDemo={() => setDemo(true)} />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Root /></React.StrictMode>,
);

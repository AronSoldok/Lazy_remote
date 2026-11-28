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
  return demo ? <App onLive={() => setDemo(false)} /> : <LiveTv onDemo={() => setDemo(true)} />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Root /></React.StrictMode>,
);

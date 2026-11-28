import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { listen } from '@tauri-apps/api/event';
import Icon from './Icon';
import type { IconName } from './Icon';
import Modal from './Modal';
import LiveChannels from './LiveChannels';
import LiveVolume from './LiveVolume';
import { nativeTvAvailable, platformNames, tv, tvError } from '../lib/tv';
import type { Candidate, Device, Paired, Platform, RememberedTv, TvApp, TvKey } from '../lib/tv';

type Work = 'discover' | 'connect' | 'restore' | 'pin' | 'disconnect' | 'apps' | 'launch' | 'key' | 'channel' | 'volume';
const platforms = Object.keys(platformNames) as Platform[];

export default function LiveTv({ onDemo }: { onDemo: () => void }) {
  const [device, setDevice] = useState<Device | null>(null);
  const [remembered, setRemembered] = useState<RememberedTv | null>(null);
  const [foreground, setForeground] = useState(!document.hidden);
  const [address, setAddress] = useState('');
  const [platform, setPlatform] = useState<Platform>('androidTv');
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [pairingName, setPairingName] = useState('');
  const [pin, setPin] = useState('');
  const [work, setWork] = useState<Work | null>(null);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const [apps, setApps] = useState<TvApp[] | null>(null);
  const [query, setQuery] = useState('');
  const [remotePanel, setRemotePanel] = useState<'remote' | 'sources' | null>(null);
  const [confirmPower, setConfirmPower] = useState(false);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [page, setPage] = useState<'channels' | 'apps'>('channels');
  const [lastNumber, setLastNumber] = useState<string | null>(null);
  const operation = useRef<Work | null>(null);
  const activeNow = useRef(!document.hidden);
  const triedRestore = useRef(false);
  const suspendRequest = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(undefined), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const connected = device !== null;
  useEffect(() => {
    if (!nativeTvAvailable) return;
    let stopped = false;
    let nativeActive = true;
    function onVisibility() {
      const active = nativeActive && !document.hidden;
      if (active === activeNow.current || stopped) return;
      activeNow.current = active;
      setForeground(active);
      if (!active) {
        triedRestore.current = false;
        suspendRequest.current = tv.suspend().catch(() => {});
        setPairingName('');
        setPin('');
      }
    }
    const registration = listen<boolean>('tv-app-active', event => {
      nativeActive = event.payload;
      onVisibility();
    }).catch(() => undefined);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
      void registration.then(unlisten => unlisten?.());
    };
  }, []);

  const restoreOnActivation = useEffectEvent(restore);
  useEffect(() => {
    if (!nativeTvAvailable || !foreground || work || triedRestore.current) return;
    triedRestore.current = true;
    restoreOnActivation();
  }, [foreground, work]);

  useEffect(() => {
    if (!connected || !foreground) return;
    let disposed = false;
    const timer = window.setInterval(() => {
      if (operation.current || !activeNow.current) return;
      void tv.status().then(status => {
        if (disposed || operation.current || !activeNow.current) return;
        updateDevice(status);
        if (!status) {
          setNotice({ message: 'Связь с телевизором потеряна. Подключитесь снова.', error: true });
        }
      }).catch(() => { /* A busy native session can be checked again on the next tick. */ });
    }, 2000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [connected, foreground]);

  async function run(kind: Work, action: () => Promise<void>) {
    if (operation.current || !activeNow.current) return;
    operation.current = kind;
    setWork(kind);
    setNotice(undefined);
    try {
      await action();
    } catch (error) {
      setNotice({ message: tvError(error), error: true });
    } finally {
      operation.current = null;
      setWork(null);
    }
  }

  function updateDevice(next: Device | null) {
    setDevice(next);
    if (next) return;
    setApps(null);
    setRemotePanel(null);
    setConfirmPower(false);
    setDeviceOpen(false);
    setPage('channels');
    setLastNumber(null);
  }

  function restore() {
    void run('restore', async () => {
      await suspendRequest.current;
      if (!activeNow.current) return;
      setPairingName('');
      setPin('');
      try {
        const result = await tv.restore();
        if (!activeNow.current) return;
        if (result.remembered || !result.device) setRemembered(result.remembered);
        if (result.remembered) {
          setAddress(result.remembered.address);
          setPlatform(result.remembered.platform);
        }
        updateDevice(result.device);
      } catch (error) {
        updateDevice(null);
        throw error;
      }
    });
  }

  function acceptPairing(result: Paired, targetAddress: string) {
    setDevice(result.device);
    setRemembered(result.saved ? {
      address: targetAddress.trim(), name: result.device.name, platform: result.device.platform,
    } : null);
    if (!result.saved) {
      setNotice({ message: 'Телевизор подключён, но сохранить сопряжение не удалось.', error: true });
    }
  }

  function discover() {
    void run('discover', async () => {
      setCandidates(null);
      setCandidates(await tv.discover());
    });
  }

  function connect(targetAddress: string, targetPlatform: Platform) {
    setAddress(targetAddress);
    setPlatform(targetPlatform);
    void run('connect', async () => {
      const result = await tv.connect(targetAddress, targetPlatform);
      if (result.stage === 'pin') {
        if (!activeNow.current) return;
        setPin('');
        setPairingName(result.name);
        return;
      }
      acceptPairing(result, targetAddress);
    });
  }

  function submitPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run('pin', async () => {
      const entered = pin;
      setPin('');
      try {
        acceptPairing(await tv.finishPairing(entered), address);
      } finally {
        setPairingName('');
      }
    });
  }

  function cancelPairing() {
    void run('disconnect', async () => {
      await tv.suspend();
      setPairingName('');
      setPin('');
    });
  }

  function forget() {
    void run('disconnect', async () => {
      await tv.disconnect();
      updateDevice(null);
      setRemembered(null);
      setPairingName('');
      setPin('');
      setQuery('');
    });
  }

  async function refreshDevice() {
    const next = await tv.status().catch(() => undefined);
    if (next !== undefined && activeNow.current) updateDevice(next);
  }

  function send(key: TvKey) {
    void run('key', async () => {
      try { await tv.send(key); }
      finally { await refreshDevice(); }
    });
  }

  function tune(number: string, confirm: boolean) {
    void run('channel', async () => {
      await tv.tune(number, confirm);
      setLastNumber(number);
      setNotice({ message: `На ТВ отправлен номер ${number}.` });
    });
  }

  function setVolume(percent: number) {
    void run('volume', async () => {
      try { await tv.setVolume(percent); }
      finally { await refreshDevice(); }
    });
  }

  function loadApps() {
    void run('apps', async () => { setApps(await tv.apps()); });
  }

  function launchApp(app: TvApp) {
    void run('launch', async () => {
      await tv.launch(app.id);
      setNotice({ message: `Телевизор принял запрос на запуск «${app.name}».` });
    });
  }

  const busy = work !== null || !foreground;
  const status = work === 'restore' ? 'Восстанавливаем связь…' : device?.poweredOn === false ? 'Режим ожидания' : 'Подключён';
  const visibleApps = apps?.filter(app => app.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')));
  const feedback = notice && <p className={`live-feedback ${notice.error ? 'live-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>;

  function action(label: string, icon: IconName, key: TvKey) {
    return <button type="button" className="secondary-button" disabled={busy} onClick={() => send(key)}><Icon name={icon} size={17}/>{label}</button>;
  }

  if (device) return (
    <div className="watch-shell">
      <aside className="watch-sidebar">
        <div className="watch-brand"><span aria-hidden="true">L.</span> lazy<span>remote.</span></div>
        <button className="watch-device" disabled={busy} onClick={() => setDeviceOpen(true)}>
          <span className="watch-device-icon"><Icon name="monitor" size={21}/></span>
          <span className="watch-device-copy"><strong>{device.name}</strong><small><span className="status-dot"/> {status}</small></span>
          <Icon name="chevronDown" size={15}/>
        </button>
        <nav aria-label="Разделы">
          <button className="watch-nav-button" aria-current={page === 'channels' ? 'page' : undefined} onClick={() => setPage('channels')}><Icon name="tv" size={19}/>Телеканалы</button>
          {device.apps && <button className="watch-nav-button" aria-current={page === 'apps' ? 'page' : undefined} onClick={() => setPage('apps')}><Icon name="grid" size={19}/>Приложения</button>}
          {device.keys && <button className="watch-nav-button watch-mobile-remote" onClick={() => setRemotePanel('remote')}><Icon name="sliders" size={19}/>Управление</button>}
        </nav>
      </aside>
      <main className="watch-main">
        {page === 'channels' && <LiveChannels
          busy={busy}
          canTune={device.channelKeys && device.poweredOn !== false}
          lastNumber={lastNumber}
          onTune={tune}
          onSources={device.inputPicker ? () => setRemotePanel('sources') : undefined}
          channelControls={device.channelKeys && <>
            {action('Предыдущий', 'skipBack', 'channelDown')}
            {action('Следующий', 'skipForward', 'channelUp')}
          </>}
        />}
        {page === 'apps' && device.apps && <section className="live-panel">
          <div className="live-heading"><h1>Приложения на ТВ</h1><button className="secondary-button" disabled={busy} onClick={loadApps}>{apps ? 'Обновить' : 'Загрузить список'}</button></div>
          {apps && <label className="live-app-search">Найти приложение<input value={query} onChange={event => setQuery(event.target.value)} type="search"/></label>}
          {visibleApps?.length === 0 && <p>Приложения не найдены.</p>}
          {!!visibleApps?.length && <ul className="live-list live-apps">{visibleApps.map(app => <li key={app.id}>
            <button className="live-option" disabled={busy} onClick={() => launchApp(app)}><Icon name="grid"/><strong>{app.name}</strong><Icon name="play" size={16}/></button>
          </li>)}</ul>}
        </section>}
      </main>
      {!remotePanel && !confirmPower && !deviceOpen && notice && <div className={notice.error ? 'watch-notice has-error' : 'watch-notice'}>{feedback}
        {notice.error && <button className="icon-button" aria-label="Закрыть сообщение" onClick={() => setNotice(undefined)}><Icon name="close" size={16}/></button>}
      </div>}
      <footer className="watch-player" aria-label="Громкость и управление телевизором">
        <div className="watch-player-device"><span className="watch-device-icon"><Icon name="tv" size={22}/></span><div><strong>{device.name}</strong><small>{status}</small></div></div>
        <LiveVolume volume={device.volume} adjustable={device.volumeControl} muted={device.muted}
          busy={busy || device.poweredOn === false} applying={work === 'volume'} canStep={device.keys}
          onMute={() => send('mute')} onStep={direction => send(direction === -1 ? 'quieter' : 'louder')} onSet={setVolume}/>
        {device.keys && <button className="secondary-button player-remote" onClick={() => setRemotePanel('remote')}><Icon name="sliders" size={17}/> Управление</button>}
      </footer>
      {remotePanel && <Modal title={remotePanel === 'sources' ? 'Источники сигнала' : 'Управление телевизором'} className="watch-remote-dialog" onClose={() => setRemotePanel(null)}>
        {remotePanel === 'sources' && <>
          <p className="modal-description">Если на ТВ откроется меню входов, выберите источник стрелками и нажмите OK. Для отдельного ресивера выберите его HDMI-вход.</p>
          <div className="live-actions watch-source-actions">
            {device.platform === 'androidTv' && action('Открыть ТВ', 'tv', 'liveTv')}
            {action('Входы на ТВ', 'cable', 'source')}
            {device.platform === 'androidTv' && <>
              {action('Антенна / кабель', 'tv', 'antennaCable')}
              {action('Спутник', 'cable', 'satellite')}
            </>}
          </div>
        </>}
        <div className="direction-pad">{([
          ['up', 'Вверх', 'up'], ['left', 'Влево', 'left'], ['ok', 'OK'], ['right', 'Вправо', 'right'], ['down', 'Вниз', 'down'],
        ] as [TvKey, string, IconName?][]).map(([key, label, icon]) => (
          <button type="button" key={key} className={`direction-${key}`} disabled={busy} aria-label={label} onClick={() => send(key)}>{icon ? <Icon name={icon} size={24}/> : label}</button>
        ))}</div>
        <div className="live-actions">
          {action('Назад', 'left', 'back')}
          {remotePanel === 'remote' && <>
            {action('Домой', 'home', 'home')}
            {action('Воспроизвести', 'play', 'play')}{action('Пауза', 'pause', 'pause')}
            {device.inputPicker && <button type="button" className="secondary-button" disabled={busy} onClick={() => setRemotePanel('sources')}><Icon name="cable" size={17}/>Источники</button>}
          </>}
        </div>
        {feedback}
      </Modal>}
      {deviceOpen && <Modal title="Телевизор" onClose={() => setDeviceOpen(false)}>
        <p className="modal-description">{device.name} · {platformNames[device.platform]}</p>
        <div className="live-actions">
          <button className="secondary-button" disabled={busy} onClick={forget}><Icon name="unplug" size={17}/> {remembered ? 'Забыть телевизор' : 'Отключиться'}</button>
          {device.power && <button className="secondary-button" disabled={busy} onClick={() => { setDeviceOpen(false); setConfirmPower(true); }}><Icon name="power" size={17}/> Питание</button>}
        </div>
      </Modal>}
      {confirmPower && <Modal title="Питание телевизора" onClose={() => setConfirmPower(false)}>
        <p className="modal-description">В режиме глубокого сна телевизор может потерять соединение с сетью.</p>
        <button className="primary-button" disabled={busy} onClick={() => { setConfirmPower(false); send('power'); }}>
          <Icon name="power" size={17}/>{device.platform === 'webos' ? 'Выключить ТВ' : 'Переключить питание'}
        </button>
      </Modal>}
    </div>
  );

  return (
    <div className="live-shell">
      <header className="live-header">
        <div className="live-brand"><span aria-hidden="true">L.</span> Lazy Remote</div>
        <button className="secondary-button" disabled={busy || !!pairingName} onClick={onDemo}>Демо-режим</button>
      </header>
      <main className="live-main">
        {!device && <>
          <h1>Подключите телевизор</h1>
          <p className="live-intro">Подключите телевизор и это устройство к одной домашней сети.</p>
          {!nativeTvAvailable ? <section className="live-panel">
            <Icon name="monitor" size={30}/>
            <h2>Подключение доступно в приложении</h2>
            <p>Откройте установленный Lazy Remote для Windows или Android. В браузере можно попробовать демо.</p>
          </section> : pairingName ? <section className="live-panel">
            <h2>Код с экрана телевизора</h2>
            <p>Введите шестизначный код, который показывает {pairingName}.</p>
            <form className="live-form" onSubmit={submitPin}>
              <label>Код подключения<input value={pin} onChange={event => setPin(event.target.value.toUpperCase())} minLength={6} maxLength={6} pattern="[0-9A-F]{6}" required autoFocus autoComplete="off" spellCheck={false}/></label>
              <div className="live-actions">
                <button className="primary-button" disabled={busy}>{work === 'pin' ? 'Подключаем…' : 'Подключить'}</button>
                <button type="button" className="secondary-button" disabled={busy} onClick={cancelPairing}>Отмена</button>
              </div>
            </form>
          </section> : <>
            {(remembered || work === 'restore') && <section className="live-panel">
              <h2>{remembered?.name ?? 'Проверяем сохранённое подключение'}</h2>
              {work === 'restore' ? <p role="status">Восстанавливаем связь…</p> : <>
                <p>Телевизор сейчас недоступен. Проверьте, что он включён и подключён к той же сети.</p>
                <div className="live-actions">
                  <button type="button" className="primary-button" disabled={busy} onClick={restore}>Подключиться снова</button>
                  <button type="button" className="secondary-button" disabled={busy} onClick={forget}>Забыть телевизор</button>
                </div>
              </>}
            </section>}
            <section className="live-panel">
              <div className="live-heading">
                <div><h2>Устройства в сети</h2><p>Поиск Android TV, Google TV, LG webOS и Samsung Tizen.</p></div>
                <button className="primary-button" disabled={busy} onClick={discover}><Icon name="search" size={17}/>{work === 'discover' ? 'Ищем…' : 'Найти ТВ'}</button>
              </div>
              {candidates?.length === 0 && <p role="status">Устройства не найдены. Используйте ручное подключение.</p>}
              {!!candidates?.length && <ul className="live-list">{candidates.map(candidate => <li key={`${candidate.platform}/${candidate.address}`}>
                <button className="live-option" disabled={busy} onClick={() => connect(candidate.address, candidate.platform)}><Icon name="tv"/><span><strong>{candidate.name}</strong><small>{candidate.address} · {platformNames[candidate.platform]}</small></span><Icon name="chevronRight" size={17}/></button>
              </li>)}</ul>}
            </section>
            <section className="live-panel">
              <h2>Подключить по IP</h2>
              <p>Адрес можно посмотреть в сетевых настройках телевизора.</p>
              <form className="live-form" onSubmit={event => { event.preventDefault(); connect(address, platform); }}>
                <div className="live-fields">
                  <label>Система телевизора<select value={platform} onChange={event => setPlatform(event.target.value as Platform)} disabled={busy}>{platforms.map(item => <option key={item} value={item}>{platformNames[item]}</option>)}</select></label>
                  <label>Локальный IP-адрес<input value={address} onChange={event => setAddress(event.target.value)} placeholder="Введите адрес из настроек ТВ" inputMode="decimal" autoComplete="off" spellCheck={false} required maxLength={15} disabled={busy}/></label>
                </div>
                <div className="live-actions"><button className="secondary-button" disabled={busy}>{work === 'connect' ? 'Подключаем…' : 'Подключить'}</button></div>
                {work === 'connect' && <p role="status">{platform === 'androidTv' ? 'Дождитесь кода на телевизоре.' : 'Разрешите запрос на экране телевизора, если он появился.'}</p>}
              </form>
            </section>
          </>}
        </>}

        {feedback}
      </main>
    </div>
  );
}

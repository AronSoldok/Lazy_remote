import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import Icon from './Icon';
import type { IconName } from './Icon';
import Modal from './Modal';
import { nativeTvAvailable, platformNames, tv, tvError } from '../lib/tv';
import type { Candidate, Device, Platform, TvApp, TvKey } from '../lib/tv';

type Work = 'discover' | 'connect' | 'pin' | 'disconnect' | 'apps' | 'launch' | 'key';
const platforms = Object.keys(platformNames) as Platform[];

export default function LiveTv({ onDemo }: { onDemo: () => void }) {
  const [device, setDevice] = useState<Device | null>(null);
  const [address, setAddress] = useState('');
  const [platform, setPlatform] = useState<Platform>('androidTv');
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [pairingName, setPairingName] = useState('');
  const [pin, setPin] = useState('');
  const [work, setWork] = useState<Work | null>(null);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const [apps, setApps] = useState<TvApp[] | null>(null);
  const [query, setQuery] = useState('');
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [confirmPower, setConfirmPower] = useState(false);
  const operation = useRef<Work | null>(null);

  const connected = device !== null;
  useEffect(() => {
    if (!connected) return;
    let disposed = false;
    const timer = window.setInterval(() => {
      if (operation.current) return;
      void tv.status().then(status => {
        if (disposed || operation.current) return;
        setDevice(status);
        if (!status) {
          setApps(null);
          setRemoteOpen(false);
          setConfirmPower(false);
          setNotice({ message: 'Связь с телевизором потеряна. Подключитесь снова.', error: true });
        }
      }).catch(() => { /* A busy native session can be checked again on the next tick. */ });
    }, 2000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [connected]);

  async function run(kind: Work, action: () => Promise<void>) {
    if (operation.current) return;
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
        setPin('');
        setPairingName(result.name);
        return;
      }
      setDevice(result.device);
    });
  }

  function submitPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run('pin', async () => {
      const entered = pin;
      setPin('');
      try {
        setDevice(await tv.finishPairing(entered));
      } finally {
        setPairingName('');
      }
    });
  }

  function disconnect() {
    void run('disconnect', async () => {
      await tv.disconnect();
      setDevice(null);
      setPairingName('');
      setPin('');
      setApps(null);
      setQuery('');
      setRemoteOpen(false);
    });
  }

  function send(key: TvKey) {
    void run('key', async () => {
      try {
        await tv.send(key);
      } finally {
        const next = await tv.status().catch(() => undefined);
        if (next === null) {
          setDevice(null);
          setApps(null);
          setRemoteOpen(false);
        } else if (next) {
          setDevice(next);
        }
      }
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

  const busy = work !== null;
  const status = device?.poweredOn === false ? 'Режим ожидания' : 'Подключён';
  const visibleApps = apps?.filter(app => app.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')));
  const feedback = notice && <p className={`live-feedback ${notice.error ? 'live-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>;

  function action(label: string, icon: IconName, key: TvKey) {
    return <button type="button" className="secondary-button" disabled={busy} onClick={() => send(key)}><Icon name={icon} size={17}/>{label}</button>;
  }

  return (
    <div className="live-shell">
      <header className="live-header">
        <div className="live-brand"><span aria-hidden="true">L.</span> Lazy Remote</div>
        <button className="secondary-button" disabled={busy || !!device || !!pairingName} onClick={onDemo}>Демо-режим</button>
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
                <button type="button" className="secondary-button" disabled={busy} onClick={disconnect}>Отмена</button>
              </div>
            </form>
          </section> : <>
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

        {device && <>
          <h1>{device.name}</h1>
          <p className="live-intro"><span className="status-dot"/> {status} · {platformNames[device.platform]}</p>
          <section className="live-panel">
            <div className="live-heading">
              <h2>Быстрые действия</h2>
              <button className="secondary-button" disabled={busy} onClick={disconnect}>Отключиться</button>
            </div>
            <div className="live-actions">
              {device.keys && action('Домой', 'home', 'home')}
              {device.inputPicker && action('Меню источников', 'cable', 'source')}
              {device.keys && <button className="secondary-button" onClick={() => setRemoteOpen(true)}><Icon name="sliders" size={17}/>Управление</button>}
              {device.power && <button className="secondary-button" disabled={busy} onClick={() => setConfirmPower(true)}><Icon name="power" size={17}/>Питание</button>}
            </div>
          </section>
          {device.keys && <section className="live-panel">
            <h2>Звук и просмотр</h2>
            {device.volume !== null && <p>Громкость телевизора: {device.volume}%{device.muted ? ' · звук отключён' : ''}</p>}
            <div className="live-actions">
              {action('Тише', 'volume', 'quieter')}
              {action('Громче', 'volume', 'louder')}
              {action('Без звука', 'muted', 'mute')}
              {action('Воспроизвести', 'play', 'play')}
              {action('Пауза', 'pause', 'pause')}
            </div>
            {device.channelKeys && <div className="live-actions">
              {action('Предыдущий канал', 'skipBack', 'channelDown')}
              {action('Следующий канал', 'skipForward', 'channelUp')}
            </div>}
          </section>}
          {device.apps && <section className="live-panel">
            <div className="live-heading"><h2>Приложения на ТВ</h2><button className="secondary-button" disabled={busy} onClick={loadApps}>{apps ? 'Обновить' : 'Загрузить список'}</button></div>
            {apps && <label className="live-app-search">Найти приложение<input value={query} onChange={event => setQuery(event.target.value)} type="search"/></label>}
            {visibleApps?.length === 0 && <p>Приложения не найдены.</p>}
            {!!visibleApps?.length && <ul className="live-list live-apps">{visibleApps.map(app => <li key={app.id}>
              <button className="live-option" disabled={busy} onClick={() => launchApp(app)}><Icon name="grid"/><strong>{app.name}</strong><Icon name="play" size={16}/></button>
            </li>)}</ul>}
          </section>}
          <p className="live-intro">Доступность команд зависит от модели, источника сигнала и текущего режима ТВ.</p>
        </>}
        {!remoteOpen && !confirmPower && feedback}
      </main>
      {remoteOpen && device && <Modal title="Управление телевизором" onClose={() => setRemoteOpen(false)}>
        <div className="direction-pad">{([
          ['up', 'Вверх', 'up'], ['left', 'Влево', 'left'], ['ok', 'OK'], ['right', 'Вправо', 'right'], ['down', 'Вниз', 'down'],
        ] as [TvKey, string, IconName?][]).map(([key, label, icon]) => (
          <button type="button" key={key} className={`direction-${key}`} disabled={busy} aria-label={label} onClick={() => send(key)}>{icon ? <Icon name={icon} size={24}/> : label}</button>
        ))}</div>
        <div className="live-actions">{action('Назад', 'left', 'back')}{action('Домой', 'home', 'home')}</div>
        {feedback}
      </Modal>}
      {confirmPower && device && <Modal title="Питание телевизора" onClose={() => setConfirmPower(false)}>
        <p className="modal-description">В режиме глубокого сна телевизор может потерять соединение с сетью.</p>
        <button className="primary-button" disabled={busy} onClick={() => { setConfirmPower(false); send('power'); }}>
          <Icon name="power" size={17}/>{device.platform === 'webos' ? 'Выключить ТВ' : 'Переключить питание'}
        </button>
      </Modal>}
    </div>
  );
}

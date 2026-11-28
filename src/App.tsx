import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import Icon from './components/Icon';
import type { IconName } from './components/Icon';
import Modal from './components/Modal';
import Scenery from './components/Scenery';
import { apps, channels, DEMO_TIME, signalNames, sources } from './data/demo';
import type { Channel, Source, TvApp } from './data/demo';
import { adjacentChannel, demoReducer, filterChannels, initialState } from './lib/model';
import type { ChannelFilter, Viewing } from './lib/model';

type Page = 'home' | 'channels' | 'apps' | 'sources' | 'favorites';
type Overlay = 'device' | 'settings' | 'remote' | 'shortcuts' | 'movie' | null;
type Preferences = { favorites: string[]; reducedMotion: boolean };
const STORAGE_KEY = 'lazy-remote.demo.v1';
const defaultPreferences: Preferences = { favorites: ['c/planet', 'c/orbit', 'a/youtube', 'a/kinopoisk'], reducedMotion: false };
const navigation: { id: Page; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Главная', icon: 'home' },
  { id: 'channels', label: 'Телеканалы', icon: 'tv' },
  { id: 'apps', label: 'Приложения', icon: 'grid' },
  { id: 'sources', label: 'Источники', icon: 'cable' },
  { id: 'favorites', label: 'Избранное', icon: 'heart' },
];
const headings: Record<Page, { eyebrow: string; title: string; subtitle: string }> = {
  home: { eyebrow: 'ДОМА ЛУЧШЕ', title: 'Что посмотрим?', subtitle: 'Любимые истории, каналы и приложения. Всё здесь.' },
  channels: { eyebrow: 'ПРЯМО СЕЙЧАС', title: 'Телеканалы', subtitle: 'Меньше переключений. Больше того, что нравится.' },
  apps: { eyebrow: 'БОЛЬШЕ ВОЗМОЖНОСТЕЙ', title: 'Ваши приложения', subtitle: 'Один клик — и приложение на большом экране.' },
  sources: { eyebrow: 'НА БОЛЬШОМ ЭКРАНЕ', title: 'Выберите источник', subtitle: 'Телевидение, игровая консоль или что-то ещё.' },
  favorites: { eyebrow: 'ВСЕГДА ПОД РУКОЙ', title: 'Ваше избранное', subtitle: 'Место для каналов и приложений, к которым хочется вернуться.' },
};

function readPreferences(): Preferences {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!data || typeof data !== 'object') return defaultPreferences;
    const value = data as Partial<Preferences>;
    const allowed = new Set([...channels.map(item => `c/${item.id}`), ...apps.map(item => `a/${item.id}`)]);
    return { favorites: Array.isArray(value.favorites) ? [...new Set(value.favorites.filter(id => typeof id === 'string' && allowed.has(id)))] : defaultPreferences.favorites, reducedMotion: value.reducedMotion === true };
  } catch { return defaultPreferences; }
}

function AppMark() {
  return <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 40 40"><path d="M11 10v21h22"/><circle cx="29" cy="11" r="5"/></svg></span>;
}

export default function App({ onLive }: { onLive: () => void }) {
  const [page, setPage] = useState<Page>('home');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ChannelFilter>('all');
  const [genre, setGenre] = useState('Все жанры');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [program, setProgram] = useState<Channel | null>(null);
  const [preferences, setPreferences] = useState(readPreferences);
  const [state, dispatch] = useReducer(demoReducer, initialState);
  const [toast, setToast] = useState('');
  const [remoteTab, setRemoteTab] = useState<'navigation' | 'numbers' | 'more'>('navigation');
  const [digits, setDigits] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const heading = headings[page];
  const isFavorite = (id: string) => preferences.favorites.includes(id);
  const notify = useCallback((message: string) => {
    clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 3600);
  }, []);

  useEffect(() => () => clearTimeout(toastTimer.current), []);
  useEffect(() => { window.scrollTo(0, 0); }, [page]);
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences)); } catch { /* Demo works with storage disabled. */ }
    document.documentElement.dataset.motion = preferences.reducedMotion ? 'reduced' : 'full';
  }, [preferences]);

  function navigate(next: Page) { setPage(next); setQuery(''); setGenre('Все жанры'); }
  function toggleFavorite(id: string) {
    setPreferences(current => ({ ...current, favorites: current.favorites.includes(id) ? current.favorites.filter(value => value !== id) : [...current.favorites, id] }));
  }
  function watch(viewing: Viewing) {
    if (!state.power) { notify('Сначала включите демонстрационный телевизор'); return; }
    dispatch({ type: 'watch', viewing });
    notify(`На демо-телевизоре: ${viewing.kind === 'channel' ? viewing.subtitle.split(' · ')[0] : viewing.title}`);
  }
  const watchChannel = useCallback((channel: Channel) => {
    if (!state.power) { notify('Сначала включите демонстрационный телевизор'); return; }
    dispatch({ type: 'watch', viewing: { kind: 'channel', id: channel.id, title: channel.program, subtitle: `${channel.name} · ${signalNames[channel.signal]} ТВ` } });
    notify(`Демо: включён канал «${channel.name}»`);
  }, [state.power, notify]);
  const stepChannel = useCallback((direction: -1 | 1) => {
    const current = channels.find(channel => channel.id === state.viewing.id);
    const group = current ? channels.filter(channel => channel.signal === current.signal) : channels;
    watchChannel(adjacentChannel(group, state.viewing.id, direction));
  }, [state.viewing.id, watchChannel]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !overlay && !program) {
        event.preventDefault(); searchInput.current?.focus(); return;
      }
      const element = event.target as HTMLElement;
      if (overlay || program || element.closest('input, textarea, select, button, [contenteditable="true"]')) return;
      if (event.key === ' ') { event.preventDefault(); dispatch({ type: 'playback' }); }
      if (event.key.toLowerCase() === 'm') dispatch({ type: 'mute' });
      if (event.key === '+' || event.key === '=') dispatch({ type: 'volume', value: state.volume + 5 });
      if (event.key === '-') dispatch({ type: 'volume', value: state.volume - 5 });
      if (event.key === 'PageUp') { event.preventDefault(); stepChannel(1); }
      if (event.key === 'PageDown') { event.preventDefault(); stepChannel(-1); }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [overlay, program, state.volume, stepChannel]);

  function selectSource(source: Source) {
    if (!source.available) return;
    if (!state.power) { notify('Сначала включите демонстрационный телевизор'); return; }
    if (source.kind === 'tv') {
      const channel = channels.find(item => item.signal === source.id)!;
      watchChannel(channel); setFilter(source.id as ChannelFilter); navigate('channels');
    } else watch({ kind: 'source', id: source.id, title: source.name, subtitle: source.subtitle });
  }
  function resetDemo() {
    setPreferences(defaultPreferences); dispatch({ type: 'reset' }); setFilter('all'); setDigits('');
    navigate('home'); setOverlay(null); notify('Демонстрация начата заново');
  }
  function remoteCommand(label: string) { notify(state.power ? `Демо-команда: ${label}` : 'Сначала включите демонстрационный телевизор'); }
  const matchingApps = apps.filter(app => `${app.name} ${app.subtitle}`.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')));
  const matchingChannels = filterChannels(channels, query, page === 'channels' ? filter : 'all', page === 'favorites' ? preferences.favorites.filter(id => id.startsWith('c/')).map(id => id.slice(2)) : undefined).filter(channel => page !== 'channels' || genre === 'Все жанры' || channel.genre === genre);
  const favoriteApps = matchingApps.filter(app => isFavorite(`a/${app.id}`));
  const selectedChannel = channels.find(channel => state.viewing.kind === 'channel' && channel.id === state.viewing.id);
  const activeSource = selectedChannel?.signal ?? (state.viewing.kind === 'source' ? state.viewing.id : null);

  function appCards(items: TvApp[]) {
    return <div className="app-grid">{items.map(app => <article className="app-card" key={app.id}>
      <button className="app-launch" disabled={!state.power} onClick={() => watch({ kind: 'app', id: app.id, title: app.name, subtitle: 'Приложение · Демо' })} aria-label={`Открыть ${app.name} на демо-телевизоре`}>
        <span className={`app-symbol app-${app.id}`} style={{ '--app-color': app.color, '--app-bg': app.background } as CSSProperties}>{app.mark === 'youtube' ? <Icon name="youtube" size={33}/> : app.mark === 'globe' ? <Icon name="globe" size={31}/> : app.mark}</span>
        <span className="app-name">{app.name}</span><span className="app-description">{app.subtitle}</span>
        <span className="app-launch-arrow"><Icon name="right" size={16}/></span>
      </button>
      <button className={`favorite-button ${isFavorite(`a/${app.id}`) ? 'is-favorite' : ''}`} onClick={() => toggleFavorite(`a/${app.id}`)} aria-pressed={isFavorite(`a/${app.id}`)} aria-label={`${isFavorite(`a/${app.id}`) ? 'Убрать' : 'Добавить'} ${app.name} ${isFavorite(`a/${app.id}`) ? 'из избранного' : 'в избранное'}`}><Icon name="heart" size={16}/></button>
    </article>)}</div>;
  }

  function channelCards(items: Channel[]) {
    return <div className="channel-grid">{items.map(channel => <article className={`channel-card ${state.viewing.id === channel.id && state.power ? 'is-playing' : ''}`} key={channel.id}>
      <div className="channel-top"><span className="channel-logo" style={{ '--channel-color': channel.color } as CSSProperties}>{channel.mark}<span className="logo-dot"/></span>
        <span className="channel-identity"><strong>{channel.name}</strong><span>{String(channel.number).padStart(2, '0')} <span className="dot-separator">·</span> {channel.genre}</span></span>
        <button className={`favorite-button ${isFavorite(`c/${channel.id}`) ? 'is-favorite' : ''}`} onClick={() => toggleFavorite(`c/${channel.id}`)} aria-pressed={isFavorite(`c/${channel.id}`)} aria-label={`${isFavorite(`c/${channel.id}`) ? 'Убрать' : 'Добавить'} канал ${channel.name} ${isFavorite(`c/${channel.id}`) ? 'из избранного' : 'в избранное'}`}><Icon name="heart" size={16}/></button>
      </div>
      <button className="channel-watch" disabled={!state.power} onClick={() => watchChannel(channel)} aria-label={`Смотреть канал ${channel.name}`}>
        <span className="channel-program">{channel.program}</span><span className="channel-time">20:00 <span>21:30</span></span>
        <span className="program-progress"><span style={{ width: `${channel.progress}%` }}/></span>
        <span className="channel-watch-bottom">{state.viewing.id === channel.id && state.power ? <span className="watching-label"><Icon name="audio" size={14}/> Смотрите сейчас</span> : <span>{signalNames[channel.signal]}</span>}<span className="channel-play"><Icon name="play" size={13}/></span></span>
      </button>
      <button className="program-button" onClick={() => setProgram(channel)}>Далее: {channel.next}<Icon name="chevronRight" size={13}/></button>
    </article>)}</div>;
  }

  function sectionTitle(title: string, subtitle: string, target?: Page) {
    return <div className="section-heading"><div><h2>{title}</h2><p>{subtitle}</p></div>{target && <button className="text-button" onClick={() => navigate(target)}>Все {target === 'apps' ? 'приложения' : 'каналы'}<Icon name="right" size={16}/></button>}</div>;
  }
  function emptyState(label = 'Ничего не нашлось') {
    return <div className="empty-state"><Icon name={page === 'favorites' && !query ? 'heart' : 'search'} size={32}/><h3>{label}</h3><p>{page === 'favorites' && !query ? 'Нажмите на сердечко у канала или приложения — и оно появится здесь.' : 'Попробуйте другое название или измените фильтры.'}</p><button className="secondary-button" onClick={() => { if (page === 'favorites' && !query) navigate('channels'); else { setQuery(''); setFilter('all'); setGenre('Все жанры'); } }}>{page === 'favorites' && !query ? 'Выбрать каналы' : 'Сбросить поиск'}</button></div>;
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#home" onClick={event => { event.preventDefault(); navigate('home'); }} aria-label="Lazy Remote — главная"><AppMark/><span>lazy<span className="brand-light">remote</span><span className="brand-period">.</span></span></a>
      <button className="device-selector" onClick={() => setOverlay('device')}><span className="device-icon"><Icon name="monitor" size={24}/></span><span><strong>Artel TV</strong><span className="connection-status"><i className={state.power ? 'status-dot' : 'status-dot is-off'}/>{state.power ? 'Демо · подключён' : 'Демо · выключен'}</span></span><Icon name="chevronDown" size={14}/></button>
      <span className="nav-caption">ВАШ ТЕЛЕВИЗОР</span>
      <nav aria-label="Основная навигация">{navigation.map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} aria-current={page === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}><Icon name={item.icon}/><span>{item.label}</span>{item.id === 'favorites' && <span className="nav-count">{preferences.favorites.length}</span>}{page === item.id && <span className="nav-active-dot"/>}</button>)}</nav>
      <div className="sidebar-spacer"/>
      <div className="sidebar-tip"><span className="tip-icon"><Icon name="sparkles" size={18}/></span><strong>Управлять проще</strong><p>Найдите нужное здесь.<br/>Смотрите на телевизоре.</p><button onClick={() => setOverlay('shortcuts')}>Горячие клавиши <Icon name="right" size={14}/></button></div>
      <div className="sidebar-bottom"><button className="nav-item" onClick={() => setOverlay('settings')}><Icon name="settings"/><span>Настройки</span></button><span className="version">ПРОТОТИП <span>v0.2.1</span></span></div>
    </aside>

    <div className="workspace">
      <header className="topbar"><div className="breadcrumb">Пространство <Icon name="chevronRight" size={13}/><span>{navigation.find(item => item.id === page)?.label}</span></div>
        <button className="mobile-device" onClick={() => setOverlay('device')}>
          <Icon name="monitor" size={22}/>
          <span><strong>Artel TV</strong><small>{state.power ? 'Демо · подключён' : 'Демо · выключен'}</small></span>
          <Icon name="chevronDown" size={14}/>
        </button>
        <div className="topbar-actions"><span className="demo-badge"><span/>Демо-режим</span><span className="topbar-divider"/>
          <button className="icon-button" onClick={onLive} aria-label="Подключить настоящий телевизор" title="Подключить телевизор"><Icon name="wifi" size={21}/></button>
          <button className="icon-button mobile-settings" onClick={() => setOverlay('settings')} aria-label="Настройки"><Icon name="settings" size={21}/></button>
          <button className={`icon-button power-button ${!state.power ? 'power-off' : ''}`} aria-label={state.power ? 'Выключить демо-телевизор' : 'Включить демо-телевизор'} aria-pressed={state.power} onClick={() => { dispatch({ type: 'power' }); notify(state.power ? 'Демо-телевизор выключен' : 'Демо-телевизор включён'); }}><Icon name="power" size={19}/></button></div>
      </header>

      <main id="main-content" className="main-content">
        <div className="page-heading"><div><div className="eyebrow">{heading.eyebrow}<span/></div><h1>{heading.title}</h1><p>{heading.subtitle}</p></div><div className="demo-clock"><span>{DEMO_TIME}</span><span>Хорошего вечера</span></div></div>
        <div className="search-row"><label className="search-box"><Icon name="search" size={19}/><input ref={searchInput} aria-label="Поиск каналов и приложений" placeholder={page === 'channels' ? 'Канал, номер или передача…' : page === 'sources' ? 'Найти источник…' : 'Найти канал или приложение…'} value={query} onChange={event => setQuery(event.target.value)}/>{query ? <button className="clear-search" onClick={() => { setQuery(''); searchInput.current?.focus(); }} aria-label="Очистить поиск"><Icon name="close" size={16}/></button> : <kbd>Ctrl K</kbd>}</label><button className="source-shortcut" aria-label={page === 'sources' ? 'Телеканалы' : 'Сменить источник'} onClick={() => navigate(page === 'sources' ? 'channels' : 'sources')}><Icon name={page === 'sources' ? 'tv' : 'cable'} size={17}/><span>{page === 'sources' ? 'Телеканалы' : 'Сменить источник'}</span><Icon name="chevronDown" size={14}/></button></div>

        {!state.power && <div className="off-banner"><Icon name="moon"/><div><strong>Телевизор отдыхает</strong><span>Можно выбрать, что посмотреть. Для запуска включите демо-телевизор.</span></div><button className="secondary-button" onClick={() => dispatch({ type: 'power' })}>Включить</button></div>}

        {page === 'home' && !query.trim() && <>
          <section className="hero" aria-label="Демонстрационная рекомендация"><Scenery/><div className="hero-shade"/><div className="hero-content"><span className="hero-label"><span/>ПЛАН НА ВЕЧЕР</span><h2>За пределами<br/><span>тишины</span></h2><div className="movie-meta"><span>2026</span><span>Приключения</span><span>1 ч 48 мин</span><span className="age-rating">12+</span></div><p>Иногда, чтобы найти себя,<br/>нужно оказаться дальше от всего.</p><div className="hero-buttons"><button className="primary-button" disabled={!state.power} onClick={() => watch({ kind: 'movie', id: 'beyond-silence', title: 'За пределами тишины', subtitle: 'Кинопоиск · Демонстрационный фильм' })}><Icon name="play" size={17}/>Смотреть на ТВ</button><button className="hero-details" onClick={() => setOverlay('movie')} aria-label="Подробнее о фильме За пределами тишины"><Icon name="info" size={21}/></button></div></div><span className="hero-art-note">ВЫМЫШЛЕННЫЙ ФИЛЬМ · ДЕМО</span><span className="hero-corner">БОЛЬШОЙ ЭКРАН.<br/>ВАШИ ПРАВИЛА.</span></section>
          <section className="content-section">{sectionTitle('Ваши приложения', 'Всё, что любите. В одном месте.', 'apps')}{appCards(apps)}</section>
          <section className="content-section">{sectionTitle('Сейчас в эфире', 'Есть что посмотреть прямо сейчас.', 'channels')}{channelCards(channels.slice(0, 4))}</section>
          <div className="local-note"><Icon name="wifi" size={14}/><span>Создано для вашей домашней сети</span><span className="note-dot">·</span><span>Сейчас все действия демонстрационные</span></div>
        </>}

        {page === 'home' && query.trim() && <div className="search-results"><p className="results-count">Найдено: {matchingApps.length + matchingChannels.length}</p>{matchingApps.length > 0 && <section className="content-section">{sectionTitle('Приложения', 'Результаты поиска')}{appCards(matchingApps)}</section>}{matchingChannels.length > 0 && <section className="content-section">{sectionTitle('Телеканалы', 'Совпадения по названию, номеру и передаче')}{channelCards(matchingChannels)}</section>}{matchingApps.length + matchingChannels.length === 0 && emptyState()}</div>}

        {page === 'channels' && <section className="content-section channel-section"><div className="channel-toolbar"><div className="segmented-control" aria-label="Тип телевидения">{(['all', 'cable', 'satellite', 'air'] as ChannelFilter[]).map(value => <button key={value} aria-pressed={filter === value} className={filter === value ? 'selected' : ''} onClick={() => setFilter(value)}>{value === 'all' ? 'Все каналы' : signalNames[value]}</button>)}</div><label className="genre-select"><Icon name="filter" size={16}/><select aria-label="Жанр канала" value={genre} onChange={event => setGenre(event.target.value)}>{['Все жанры', ...new Set(channels.map(channel => channel.genre))].map(value => <option key={value}>{value}</option>)}</select></label></div><div className="list-caption"><span>{matchingChannels.length} из {channels.length} каналов</span><span className="schedule-note"><span className="status-dot"/>Демо-эфир · {DEMO_TIME}</span></div>{matchingChannels.length ? channelCards(matchingChannels) : emptyState()}<div className="inline-note"><Icon name="info" size={16}/><p>Каналы и телепрограмма вымышлены. Возможность получить список каналов Artel проверим при подключении конкретной модели.</p></div></section>}

        {page === 'apps' && <section className="content-section"><div className="list-caption"><span>Приложения на демо-телевизоре</span><span>{matchingApps.length} приложений</span></div>{matchingApps.length ? appCards(matchingApps) : emptyState()}<div className="info-panel"><span className="info-panel-icon"><Icon name="grid" size={24}/></span><div><h3>Ваш телевизор, ваши приложения</h3><p>В прототипе показан пример библиотеки. Список установленных приложений и их запуск зависят от модели и системы телевизора.</p></div></div></section>}

        {page === 'sources' && <section className="content-section"><div className="source-grid">{sources.filter(source => `${source.name} ${source.subtitle}`.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru'))).map(source => <button key={source.id} disabled={!source.available || !state.power} className={`source-card ${activeSource === source.id ? 'source-active' : ''}`} onClick={() => selectSource(source)}><span className="source-card-top"><span className="source-icon"><Icon name={source.kind === 'hdmi' ? 'cable' : source.kind === 'usb' ? 'usb' : 'tv'} size={27}/></span>{activeSource === source.id && <span className="source-current"><Icon name="check" size={13}/>Активен</span>}{!source.available && <span className="source-disconnected">Нет подключения</span>}</span><strong>{source.name}</strong><span>{source.subtitle}</span><span className="source-card-bottom">{!source.available ? 'Ожидание устройства' : activeSource === source.id ? 'Текущий источник' : 'Переключить'}<Icon name="right" size={17}/></span></button>)}</div>{!sources.some(source => `${source.name} ${source.subtitle}`.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru'))) && emptyState()}<div className="inline-note"><Icon name="info" size={17}/><p>Если каналы идут через HDMI-приставку, для их переключения нужна отдельная поддержка приставки. Выбор HDMI переключает только вход телевизора.</p></div></section>}

        {page === 'favorites' && <>{favoriteApps.length > 0 && <section className="content-section">{sectionTitle('Любимые приложения', 'Сразу к тому, что нравится')}{appCards(favoriteApps)}</section>}{matchingChannels.length > 0 && <section className="content-section">{sectionTitle('Любимые каналы', 'Ваш собственный короткий список')}{channelCards(matchingChannels)}</section>}{!favoriteApps.length && !matchingChannels.length && emptyState(query ? 'Ничего не нашлось' : 'Здесь будет ваше любимое')}</>}
      </main>
    </div>

    <footer className={`playback-bar ${!state.power ? 'tv-off' : ''}`} aria-label="Управление текущим просмотром"><div className="now-playing"><span className="now-art">{state.power ? <Scenery small/> : <Icon name="moon" size={26}/>}</span><span className="now-details"><span className="now-label"><span className="status-dot"/>{state.power ? 'НА ДЕМО-ТЕЛЕВИЗОРЕ' : 'ТЕЛЕВИЗОР ВЫКЛЮЧЕН'}</span><strong>{state.power ? state.viewing.title : 'До следующей истории'}</strong><span>{state.power ? state.viewing.subtitle : 'Включите Artel TV, чтобы продолжить'}</span></span></div>
      <div className="playback-controls"><button className="icon-button" disabled={!state.power} onClick={() => stepChannel(-1)} aria-label="Предыдущий канал"><Icon name="skipBack" size={19}/></button>{state.viewing.kind === 'channel' || state.viewing.kind === 'source' ? <span className="live-pill"><span/>{state.viewing.kind === 'source' ? 'ВХОД' : 'ЭФИР'}</span> : <button className="play-pause-button" disabled={!state.power} aria-label={state.playing ? 'Пауза' : 'Продолжить просмотр'} onClick={() => dispatch({ type: 'playback' })}><Icon name={state.playing ? 'pause' : 'play'} size={19}/></button>}<button className="icon-button" disabled={!state.power} onClick={() => stepChannel(1)} aria-label="Следующий канал"><Icon name="skipForward" size={19}/></button></div>
      <div className="volume-controls"><button className="icon-button" disabled={!state.power} onClick={() => dispatch({ type: 'mute' })} aria-label={state.muted ? 'Включить звук' : 'Выключить звук'} aria-pressed={state.muted}><Icon name={state.muted || state.volume === 0 ? 'muted' : 'volume'} size={21}/></button><input type="range" min="0" max="100" aria-label="Громкость" disabled={!state.power} value={state.muted ? 0 : state.volume} style={{ '--range': `${state.muted ? 0 : state.volume}%` } as CSSProperties} onChange={event => dispatch({ type: 'volume', value: Number(event.target.value) })}/><span className="volume-value">{state.muted ? 0 : state.volume}</span></div>
      <span className="player-divider"/><button className="remote-button" aria-label="Управление" onClick={() => setOverlay('remote')}><Icon name="sliders" size={19}/><span>Управление</span><Icon name="chevronRight" size={15}/></button>
    </footer>

    {toast && <div className="toast" role="status"><span className="toast-check"><Icon name="check" size={15}/></span>{toast}<button aria-label="Скрыть уведомление" onClick={() => { clearTimeout(toastTimer.current); setToast(''); }}><Icon name="close" size={15}/></button></div>}

    {overlay === 'device' && <Modal title="Ваш телевизор" onClose={() => setOverlay(null)}><div className="device-preview"><Icon name="monitor" size={65}/><span className="device-preview-glow"/></div><div className="device-modal-name"><h3>Artel TV</h3><span className="demo-badge"><span/>Демонстрационное устройство</span></div><div className="device-facts"><div><span>Состояние</span><strong>{state.power ? 'Включён · демо' : 'Выключен · демо'}</strong></div><div><span>Подключение</span><strong>Симуляция без сети</strong></div><div><span>Модель и система</span><strong>Пока не определены</strong></div></div><div className="inline-note"><Icon name="info" size={17}/><p>В демо показан вымышленный телевизор. Чтобы отправлять команды, выберите устройство в домашней сети.</p></div><button className="primary-button full-width" onClick={onLive}>Подключить телевизор<Icon name="right" size={17}/></button></Modal>}

    {overlay === 'settings' && <Modal title="Настройки" onClose={() => setOverlay(null)}><div className="settings-intro"><span className="settings-icon"><Icon name="settings" size={25}/></span><p>Немного настроек.<br/><strong>Больше удобства.</strong></p></div><div className="setting-row"><div><strong>Меньше анимаций</strong><p>Спокойные переходы без движения</p></div><button className={`toggle ${preferences.reducedMotion ? 'toggle-on' : ''}`} role="switch" aria-checked={preferences.reducedMotion} aria-label="Меньше анимаций" onClick={() => setPreferences(current => ({ ...current, reducedMotion: !current.reducedMotion }))}><span/></button></div><div className="setting-row"><div><strong>Горячие клавиши</strong><p>Управление с клавиатуры</p></div><button className="icon-button" aria-label="Открыть горячие клавиши" onClick={() => setOverlay('shortcuts')}><Icon name="chevronRight"/></button></div><div className="privacy-card"><Icon name="wifi" size={21}/><div><strong>Всё остаётся у вас</strong><p>Избранное и настройки сохраняются только в этом приложении. Телеметрии, аккаунтов и внешних запросов нет.</p></div></div><button className="secondary-button full-width" onClick={resetDemo}><Icon name="reset" size={17}/>Сбросить демонстрацию</button><p className="modal-footnote">Lazy Remote 0.2.1 · Прототип интерфейса</p></Modal>}

    {overlay === 'shortcuts' && <Modal title="Быстрее с клавиатурой" onClose={() => setOverlay(null)}><p className="modal-description">Когда фокус вне кнопок и полей ввода.</p><div className="shortcut-list">{[['Поиск каналов и приложений', 'Ctrl + K'], ['Выключить / включить звук', 'M'], ['Громче / тише', '+ / −'], ['Следующий / предыдущий канал', 'PgUp / PgDn'], ['Пауза в приложении или фильме', 'Пробел'], ['Закрыть окно', 'Esc']].map(([label, key]) => <div key={label}><span>{label}</span><kbd>{key}</kbd></div>)}</div><p className="modal-footnote">В прототипе клавиши управляют только демонстрацией.</p></Modal>}

    {overlay === 'movie' && <Modal title="За пределами тишины" wide onClose={() => setOverlay(null)}><div className="movie-modal-art"><Scenery/></div><div className="movie-meta"><span>2026</span><span>Приключения</span><span>1 ч 48 мин</span><span className="age-rating">12+</span></div><p className="movie-synopsis">Молодой картограф отправляется к затерянному озеру в горах. Вдали от привычных маршрутов он открывает мир, в котором самые важные вещи слышны только в тишине.</p><div className="inline-note"><Icon name="info" size={17}/><p>Это вымышленный фильм для демонстрации интерфейса. Кнопка изменит состояние прототипа; реального видео и интеграции с каталогом нет.</p></div><button className="primary-button" disabled={!state.power} onClick={() => { watch({ kind: 'movie', id: 'beyond-silence', title: 'За пределами тишины', subtitle: 'Кинопоиск · Демонстрационный фильм' }); setOverlay(null); }}><Icon name="play" size={17}/>Смотреть на демо-ТВ</button></Modal>}

    {program && <Modal title="Телепрограмма" onClose={() => setProgram(null)}><div className="program-modal-title"><span className="channel-logo" style={{ '--channel-color': program.color } as CSSProperties}>{program.mark}</span><div><h3>{program.name}</h3><span>{signalNames[program.signal]} · Канал {program.number}</span></div></div><span className="schedule-demo-label">ВЫМЫШЛЕННАЯ ПРОГРАММА · {DEMO_TIME}</span><div className="schedule"><div className="schedule-current"><time>20:00</time><div><span className="watching-label"><span className="status-dot"/>Сейчас в эфире</span><strong>{program.program}</strong><span className="program-progress"><span style={{ width: `${program.progress}%` }}/></span></div></div><div><time>21:30</time><div><strong>{program.next}</strong><span>{program.genre} · 60 мин</span></div></div><div><time>22:30</time><div><strong>Ночная коллекция</strong><span>Специальный выпуск · 90 мин</span></div></div></div><button className="primary-button full-width" disabled={!state.power} onClick={() => { watchChannel(program); setProgram(null); }}><Icon name="play" size={17}/>Смотреть {program.name}</button></Modal>}

    {overlay === 'remote' && <Modal title="Управление телевизором" onClose={() => setOverlay(null)}><p className="modal-description">Дополнительные команды для Artel TV · демо</p><div className="segmented-control remote-tabs">{([['navigation', 'Навигация'], ['numbers', 'Каналы'], ['more', 'Ещё']] as const).map(([id, label]) => <button key={id} className={remoteTab === id ? 'selected' : ''} aria-pressed={remoteTab === id} onClick={() => setRemoteTab(id)}>{label}</button>)}</div>
      {remoteTab === 'navigation' && <><div className="remote-quick"><button onClick={() => remoteCommand('Домой')}><Icon name="home"/>Домой</button><button onClick={() => remoteCommand('Назад')}><Icon name="left"/>Назад</button><button onClick={() => { setOverlay(null); navigate('sources'); }}><Icon name="cable"/>Источник</button></div><div className="direction-pad"><button className="direction-up" onClick={() => remoteCommand('Вверх')} aria-label="Вверх"><Icon name="up" size={24}/></button><button className="direction-left" onClick={() => remoteCommand('Влево')} aria-label="Влево"><Icon name="left" size={24}/></button><button className="direction-ok" onClick={() => remoteCommand('OK')}>OK</button><button className="direction-right" onClick={() => remoteCommand('Вправо')} aria-label="Вправо"><Icon name="right" size={24}/></button><button className="direction-down" onClick={() => remoteCommand('Вниз')} aria-label="Вниз"><Icon name="down" size={24}/></button></div><div className="remote-quick"><button onClick={() => stepChannel(-1)}><Icon name="chevronLeft"/>Канал −</button><button onClick={() => dispatch({ type: 'mute' })}><Icon name={state.muted ? 'muted' : 'volume'}/>Звук</button><button onClick={() => stepChannel(1)}><Icon name="chevronRight"/>Канал +</button></div></>}
      {remoteTab === 'numbers' && <><div className="channel-number-display" aria-live="polite">{digits || <span>Номер канала</span>}</div><div className="number-pad">{[1, 2, 3, 4, 5, 6, 7, 8, 9].map(number => <button key={number} onClick={() => setDigits(current => (current + number).slice(-3))}>{number}</button>)}<button onClick={() => setDigits('')} aria-label="Очистить номер"><Icon name="reset" size={18}/></button><button onClick={() => setDigits(current => (current + '0').slice(-3))}>0</button><button className="number-go" onClick={() => { const channel = channels.find(item => item.number === Number(digits)); if (channel) { watchChannel(channel); setDigits(''); } else notify('В демо доступны каналы с 1 по 8'); }} aria-label="Перейти на канал"><Icon name="right"/></button></div></>}
      {remoteTab === 'more' && <div className="more-commands">{[['Телепрограмма', 'tv'], ['Информация', 'info'], ['Субтитры', 'film'], ['Аудиодорожка', 'audio'], ['Меню телевизора', 'settings'], ['Выход', 'unplug']] .map(([label, icon]) => <button key={label} onClick={() => { if (label === 'Телепрограмма' && selectedChannel) { setOverlay(null); setProgram(selectedChannel); } else remoteCommand(label); }}><Icon name={icon as IconName}/>{label}<Icon name="chevronRight" size={15}/></button>)}<div className="color-buttons">{[['Красная', '#df7776'], ['Зелёная', '#86c79d'], ['Жёлтая', '#d8c17f'], ['Синяя', '#8aaee0']].map(([label, color]) => <button key={label} aria-label={`${label} кнопка`} style={{ background: color }} onClick={() => remoteCommand(`${label} кнопка`)}/>)}</div></div>}
      <div className="remote-volume"><button className="icon-button" disabled={!state.power} onClick={() => dispatch({ type: 'mute' })} aria-label={state.muted ? 'Включить звук в панели' : 'Выключить звук в панели'}><Icon name={state.muted ? 'muted' : 'volume'}/></button><label><span>Громкость <strong>{state.muted ? 0 : state.volume}</strong></span><input type="range" aria-label="Громкость в панели управления" min="0" max="100" disabled={!state.power} value={state.muted ? 0 : state.volume} style={{ '--range': `${state.muted ? 0 : state.volume}%` } as CSSProperties} onChange={event => dispatch({ type: 'volume', value: Number(event.target.value) })}/></label></div>
      <p className="modal-footnote">Команды симулируются. Возможности Artel зависят от модели.</p></Modal>}
  </div>;
}

import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { channelNumber, matchingChannels, parseSavedChannels } from '../lib/channels';
import type { SavedChannel } from '../lib/channels';
import Icon from './Icon';
import Modal from './Modal';

const CHANNELS_KEY = 'lazy-remote.channels.v1';
const CONFIRM_KEY = 'lazy-remote.channel-confirm.v1';

function readLocal(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeLocal(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Controls still work without persistence. */ }
}

type Props = {
  busy: boolean;
  canTune: boolean;
  lastNumber: string | null;
  onTune: (number: string, confirm: boolean) => void;
  onSources?: () => void;
  channelControls: ReactNode;
};

export default function LiveChannels({ busy, canTune, lastNumber, onTune, onSources, channelControls }: Props) {
  const [channels, setChannels] = useState(() => parseSavedChannels(readLocal(CHANNELS_KEY)));
  const [confirm, setConfirm] = useState(() => readLocal(CONFIRM_KEY) === 'true');
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState<SavedChannel | 'new' | null>(null);
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const matches = matchingChannels(channels, query);
  const quickNumber = channelNumber(query);
  const target = quickNumber ?? (query.trim() && matches.length === 1 ? matches[0].number : null);

  useEffect(() => { writeLocal(CHANNELS_KEY, JSON.stringify(channels)); }, [channels]);
  useEffect(() => { writeLocal(CONFIRM_KEY, String(confirm)); }, [confirm]);

  function openEditor(channel: SavedChannel | 'new') {
    setEditor(channel);
    setNumber(channel === 'new' ? quickNumber ?? '' : channel.number);
    setName(channel === 'new' ? (quickNumber ? '' : query.trim().slice(0, 70)) : channel.name);
    setError('');
  }

  function saveChannel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validNumber = channelNumber(number);
    const validName = name.trim();
    if (!validNumber || !validName || validName.length > 70) {
      setError('Укажите номер из 1–4 цифр и название канала.');
      return;
    }
    const original = editor && editor !== 'new' ? editor.number : null;
    if (validNumber !== original && channels.some(channel => channel.number === validNumber)) {
      setError('Канал с таким номером уже есть в списке.');
      return;
    }
    if (channels.length >= 500 && !original) {
      setError('В списке уже 500 каналов. Удалите один, чтобы добавить новый.');
      return;
    }
    setChannels(items => [...items.filter(item => item.number !== original), { number: validNumber, name: validName }]);
    setQuery('');
    setEditor(null);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && canTune && target) onTune(target, confirm);
  }

  return (
    <>
      <section className="channel-hero">
        <div className="channel-hero-content">
          <div className="channel-hero-heading">
            <h1>Телеканалы</h1>
            {onSources && <button type="button" className="secondary-button" disabled={busy} onClick={onSources}>
              <Icon name="cable" size={17}/> Источники
            </button>}
          </div>
          <form className="channel-search" onSubmit={submitSearch}>
            <label className="search-box">
              <Icon name="search" size={19}/>
              <input type="search" aria-label="Поиск по номеру или названию" placeholder="Номер или название" value={query} onChange={event => setQuery(event.target.value)}/>
            </label>
            <button className="primary-button" disabled={busy || !canTune || !target}>
              <Icon name="play" size={16}/> Включить
            </button>
          </form>
        </div>
        <div className="channel-hero-art" aria-hidden="true"><Icon name="tv" size={62}/></div>
      </section>

      <section className="channel-library" aria-labelledby="my-channels-heading">
        <div className="channel-library-heading">
          <h2 id="my-channels-heading">Мои каналы</h2>
          <button className="secondary-button" onClick={() => openEditor('new')} aria-label="Добавить канал"><Icon name="plus" size={17}/> Добавить</button>
        </div>
        {matches.length > 0 ? (
          <ul className="saved-channels">{matches.map(channel => (
            <li key={channel.number} className={lastNumber === channel.number ? 'last-channel' : ''}>
              <button className="tune-channel" disabled={busy || !canTune} aria-label={`Включить ${channel.name}, канал ${channel.number}`} onClick={() => onTune(channel.number, confirm)}>
                <span className="saved-channel-number">{channel.number}</span>
                <span className="saved-channel-title"><strong>{channel.name}</strong>{lastNumber === channel.number && <small>Последний выбор</small>}</span>
                <span className="saved-channel-play"><Icon name="play" size={16}/></span>
              </button>
              <button className="icon-button edit-channel" aria-label={`Изменить ${channel.name}`} onClick={() => openEditor(channel)}><Icon name="more" size={19}/></button>
            </li>
          ))}</ul>
        ) : (
          <div className="channel-empty">
            <span className="channel-empty-icon"><Icon name={query ? 'search' : 'tv'} size={22}/></span>
            <div>
              <strong>{query ? 'В списке нет совпадений' : 'Список пока пуст'}</strong>
              <p>{query && quickNumber ? 'Нажмите «Включить», чтобы отправить номер на ТВ.' : query ? 'Попробуйте другой запрос или добавьте канал.' : 'Добавьте номер и название канала из списка на телевизоре.'}</p>
            </div>
          </div>
        )}
        <div className="channel-options">
          <div className="channel-steps">{channelControls}</div>
          <label className="channel-confirm"><input type="checkbox" checked={confirm} onChange={event => setConfirm(event.target.checked)}/> Нажимать OK после номера</label>
        </div>
      </section>

      {editor && <Modal title={editor === 'new' ? 'Добавить канал' : 'Изменить канал'} className="channel-editor" onClose={() => setEditor(null)}>
        <form className="live-form" onSubmit={saveChannel}>
          <div className="live-fields">
            <label>Номер<input required inputMode="numeric" enterKeyHint="next" pattern="[0-9]{1,4}" maxLength={4} value={number} onChange={event => setNumber(event.target.value)}/></label>
            <label>Название<input required enterKeyHint="done" maxLength={70} value={name} onChange={event => setName(event.target.value)}/></label>
          </div>
          {error && <p role="alert" className="live-feedback live-error">{error}</p>}
          <div className="live-actions">
            <button className="primary-button">Сохранить</button>
            {editor !== 'new' && <button type="button" className="secondary-button" onClick={() => {
              setChannels(items => items.filter(item => item.number !== editor.number));
              setEditor(null);
            }}>Удалить</button>}
          </div>
        </form>
      </Modal>}
    </>
  );
}

export type Signal = 'cable' | 'satellite' | 'air';
export type Channel = {
  id: string;
  number: number;
  name: string;
  mark: string;
  color: string;
  genre: string;
  signal: Signal;
  program: string;
  next: string;
  progress: number;
};
export type TvApp = { id: string; name: string; subtitle: string; mark: string; color: string; background: string };
export type Source = { id: string; name: string; subtitle: string; kind: 'tv' | 'hdmi' | 'usb'; available: boolean };

// Entirely fictional schedule, channels, device and viewing history. No network access.
export const DEMO_TIME = '20:40';
export const signalNames: Record<Signal, string> = { cable: 'Кабельное', satellite: 'Спутниковое', air: 'Эфирное' };
export const channels: Channel[] = [
  { id: 'orbit', number: 1, name: 'Орбита', mark: 'о', color: '#d7c4ff', genre: 'Кино', signal: 'cable', program: 'По ту сторону горизонта', next: 'Город после полуночи', progress: 36 },
  { id: 'planet', number: 2, name: 'Планета', mark: 'п', color: '#bfdec0', genre: 'Познание', signal: 'cable', program: 'Земля: удивительное рядом', next: 'Жизнь большого океана', progress: 62 },
  { id: 'pulse', number: 3, name: 'Пульс', mark: 'п', color: '#ffb4a1', genre: 'Спорт', signal: 'cable', program: 'Игра на высоте', next: 'За пределами стадиона', progress: 48 },
  { id: 'frame', number: 4, name: 'Кадр', mark: 'к', color: '#f2d59b', genre: 'Кино', signal: 'cable', program: 'Маленькие большие истории', next: 'Разговор о кино', progress: 23 },
  { id: 'wave', number: 5, name: 'Волна', mark: 'в', color: '#a1c8ff', genre: 'Музыка', signal: 'satellite', program: 'Вечерний лайв', next: 'Музыка без границ', progress: 70 },
  { id: 'home', number: 6, name: 'Дом', mark: 'д', color: '#efb5d0', genre: 'Развлечения', signal: 'air', program: 'Вкус путешествий', next: 'Дом с историей', progress: 43 },
  { id: 'north', number: 7, name: 'Север', mark: 'с', color: '#a0ddd9', genre: 'Познание', signal: 'satellite', program: 'Тропами северного ветра', next: 'Экспедиция на край света', progress: 15 },
  { id: 'city', number: 8, name: 'Город', mark: 'г', color: '#d0d5de', genre: 'Новости', signal: 'air', program: 'Вечер. Главные события', next: 'Люди и места', progress: 58 },
];
export const apps: TvApp[] = [
  { id: 'youtube', name: 'YouTube', subtitle: 'Видео и вдохновение', mark: 'youtube', color: '#ff5656', background: '#32191c' },
  { id: 'kinopoisk', name: 'Кинопоиск', subtitle: 'Кино на вечер', mark: 'К', color: '#ffac6b', background: '#34251b' },
  { id: 'ivi', name: 'Иви', subtitle: 'Фильмы и сериалы', mark: 'иви', color: '#ff7fa3', background: '#331e2a' },
  { id: 'okko', name: 'Okko', subtitle: 'Большие истории', mark: 'okko', color: '#b7a4ff', background: '#272239' },
  { id: 'browser', name: 'Браузер', subtitle: 'Открыть новое', mark: 'globe', color: '#a5d9dc', background: '#1b3033' },
];
export const sources: Source[] = [
  { id: 'cable', name: 'Кабельное ТВ', subtitle: 'Демонстрационный список каналов', kind: 'tv', available: true },
  { id: 'satellite', name: 'Спутниковое ТВ', subtitle: 'Демонстрационный список каналов', kind: 'tv', available: true },
  { id: 'air', name: 'Эфирное ТВ', subtitle: 'Демонстрационный список каналов', kind: 'tv', available: true },
  { id: 'hdmi1', name: 'HDMI 1', subtitle: 'Игровая консоль · демо', kind: 'hdmi', available: true },
  { id: 'hdmi2', name: 'HDMI 2', subtitle: 'Устройство не подключено · демо', kind: 'hdmi', available: false },
  { id: 'usb', name: 'USB', subtitle: 'Накопитель не подключён · демо', kind: 'usb', available: false },
];

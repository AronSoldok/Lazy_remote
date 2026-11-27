import type { Channel, Signal } from '../data/demo.ts';

export type ChannelFilter = 'all' | Signal;
export type Viewing = { kind: 'channel' | 'app' | 'source' | 'movie'; id: string; title: string; subtitle: string };
export type DemoState = { power: boolean; volume: number; muted: boolean; playing: boolean; viewing: Viewing };
export const initialState: DemoState = {
  power: true, volume: 32, muted: false, playing: true,
  viewing: { kind: 'channel', id: 'planet', title: 'Земля: удивительное рядом', subtitle: 'Планета · Кабельное ТВ' },
};
export type DemoCommand =
  | { type: 'watch'; viewing: Viewing }
  | { type: 'power' }
  | { type: 'volume'; value: number }
  | { type: 'mute' }
  | { type: 'playback' }
  | { type: 'reset' };

export function demoReducer(state: DemoState, command: DemoCommand): DemoState {
  if (command.type === 'reset') return initialState;
  if (command.type === 'power') return { ...state, power: !state.power };
  if (!state.power) return state;
  switch (command.type) {
    case 'watch': return { ...state, viewing: command.viewing, playing: true };
    case 'volume': return { ...state, volume: Math.max(0, Math.min(100, Math.round(command.value))), muted: false };
    case 'mute': return { ...state, muted: !state.muted };
    case 'playback': return state.viewing.kind === 'channel' || state.viewing.kind === 'source' ? state : { ...state, playing: !state.playing };
  }
}
export function filterChannels(items: Channel[], query: string, filter: ChannelFilter = 'all', favorites?: string[]) {
  const normalized = query.trim().toLocaleLowerCase('ru');
  return items.filter(channel =>
    (filter === 'all' || channel.signal === filter)
    && (!favorites || favorites.includes(channel.id))
    && `${channel.number} ${channel.name} ${channel.program} ${channel.genre}`.toLocaleLowerCase('ru').includes(normalized),
  );
}
export function adjacentChannel(items: Channel[], currentId: string, direction: -1 | 1) {
  const index = items.findIndex(channel => channel.id === currentId);
  if (index < 0) return items[direction === 1 ? 0 : items.length - 1];
  return items[(index + direction + items.length) % items.length];
}

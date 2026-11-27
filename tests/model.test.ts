import test from 'node:test';
import assert from 'node:assert/strict';
import { channels } from '../src/data/demo.ts';
import { adjacentChannel, demoReducer, filterChannels, initialState } from '../src/lib/model.ts';

test('power-off prevents launching content and changing volume', () => {
  const off = demoReducer(initialState, { type: 'power' });
  assert.equal(off.power, false);
  assert.deepEqual(demoReducer(off, { type: 'watch', viewing: { kind: 'app', id: 'youtube', title: 'YouTube', subtitle: 'Демо' } }), off);
  assert.deepEqual(demoReducer(off, { type: 'volume', value: 80 }), off);
  assert.equal(demoReducer(off, { type: 'power' }).viewing.id, initialState.viewing.id);
});
test('volume is clamped, rounded and unmutes on an explicit volume change', () => {
  const muted = demoReducer(initialState, { type: 'mute' });
  assert.equal(muted.muted, true);
  assert.deepEqual(demoReducer(muted, { type: 'volume', value: 120 }).volume, 100);
  assert.equal(demoReducer(muted, { type: 'volume', value: -10 }).volume, 0);
  const changed = demoReducer(muted, { type: 'volume', value: 35.7 });
  assert.equal(changed.volume, 36);
  assert.equal(changed.muted, false);
});
test('channel lookup combines case-insensitive search, signal and favorites', () => {
  assert.deepEqual(filterChannels(channels, '  ПЛАНЕТА  ', 'cable', ['planet']).map(item => item.id), ['planet']);
  assert.equal(filterChannels(channels, 'Планета', 'satellite').length, 0);
  assert.equal(filterChannels(channels, '2')[0].id, 'planet');
  assert.equal(filterChannels(channels, 'Земля')[0].id, 'planet');
  assert.equal(filterChannels(channels, '', 'all', []).length, 0);
});
test('next channel wraps within a chosen signal group', () => {
  const cable = channels.filter(channel => channel.signal === 'cable');
  assert.equal(adjacentChannel(cable, cable.at(-1)!.id, 1).id, cable[0].id);
  assert.equal(adjacentChannel(cable, cable[0].id, -1).id, cable.at(-1)!.id);
  assert.equal(adjacentChannel(cable, 'youtube', 1).id, cable[0].id);
  assert.equal(adjacentChannel(cable, 'hdmi1', -1).id, cable.at(-1)!.id);
});
test('live channels cannot pause; launching a movie enables playback control', () => {
  assert.equal(demoReducer(initialState, { type: 'playback' }).playing, true);
  const movie = demoReducer(initialState, { type: 'watch', viewing: { kind: 'movie', id: 'demo', title: 'Фильм', subtitle: 'Демо' } });
  assert.equal(demoReducer(movie, { type: 'playback' }).playing, false);
  assert.deepEqual(demoReducer(movie, { type: 'reset' }), initialState);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { channelNumber, matchingChannels, parseSavedChannels } from '../src/lib/channels.ts';

test('channel numbers accept one to four digits and retain leading zeroes', () => {
  assert.equal(channelNumber(' 0012 '), '0012');
  for (const value of ['', '-1', '12345', '1.2', '1x', '１２']) assert.equal(channelNumber(value), null);
});

test('channel search ignores case and yo, matches numbers and sorts numerically', () => {
  const channels = [
    { number: '12', name: 'Лёгкая музыка' },
    { number: '2', name: 'Вечер' },
    { number: '1', name: 'Новости' },
  ];
  assert.deepEqual(matchingChannels(channels, '2').map(channel => channel.number), ['2', '12']);
  assert.deepEqual(matchingChannels(channels, ' ЛЕГКАЯ '), [channels[0]]);
});

test('malformed storage leaves a usable list', () => {
  const raw = '[null, {"number":"2","name":" Новости "},{"number":"-1","name":"bad"}]';
  assert.deepEqual(parseSavedChannels(raw), [{ number: '2', name: 'Новости' }]);
  assert.deepEqual(parseSavedChannels('{bad JSON'), []);
});

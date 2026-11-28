import { invoke, isTauri } from '@tauri-apps/api/core';

export type Platform = 'androidTv' | 'webos' | 'tizen';
export const platformNames: Record<Platform, string> = {
  androidTv: 'Android TV / Google TV',
  webos: 'LG webOS',
  tizen: 'Samsung Tizen',
};

export type Candidate = { name: string; address: string; platform: Platform };
export type Device = {
  name: string;
  platform: Platform;
  poweredOn: boolean | null;
  volume: number | null;
  muted: boolean | null;
  power: boolean;
  keys: boolean;
  apps: boolean;
  inputPicker: boolean;
  channelKeys: boolean;
  volumeControl: boolean;
};
export type Paired = { device: Device; saved: boolean };
export type Connection = { stage: 'pin'; name: string } | ({ stage: 'connected' } & Paired);
export type RememberedTv = Candidate;
export type Restoration = { remembered: RememberedTv | null; device: Device | null };
export type TvApp = { id: string; name: string };
export type TvKey = 'home' | 'back' | 'up' | 'down' | 'left' | 'right' | 'ok' | 'louder' |
  'quieter' | 'mute' | 'power' | 'play' | 'pause' | 'channelUp' | 'channelDown' | 'source' | 'liveTv' | 'antennaCable' | 'satellite';

export const nativeTvAvailable = isTauri();

export const tv = {
  discover: () => invoke<Candidate[]>('tv_discover'),
  connect: (address: string, platform: Platform) => invoke<Connection>('tv_connect', { address, platform }),
  finishPairing: (pin: string) => invoke<Paired>('tv_finish_pairing', { pin }),
  restore: () => invoke<Restoration>('tv_restore'),
  status: () => invoke<Device | null>('tv_status'),
  suspend: () => invoke<void>('tv_suspend'),
  disconnect: () => invoke<void>('tv_disconnect'),
  send: (key: TvKey) => invoke<void>('tv_send', { key }),
  tune: (number: string, confirm: boolean) => invoke<void>('tv_tune_channel', { number, confirm }),
  setVolume: (percent: number) => invoke<void>('tv_set_volume', { percent }),
  apps: () => invoke<TvApp[]>('tv_apps'),
  launch: (id: string) => invoke<void>('tv_launch_app', { id }),
};

export function tvError(error: unknown): string {
  return typeof error === 'string' ? error : 'Не удалось выполнить действие. Попробуйте снова.';
}

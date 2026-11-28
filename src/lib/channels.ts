export type SavedChannel = { number: string; name: string };

export function channelNumber(value: string): string | null {
  const number = value.trim();
  return /^[0-9]{1,4}$/.test(number) ? number : null;
}

export function parseSavedChannels(stored: string | null): SavedChannel[] {
  try {
    const parsed: unknown = JSON.parse(stored ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const channels = new Map<string, SavedChannel>();
    for (const item of parsed.slice(0, 500)) {
      if (!item || typeof item.number !== 'string' || typeof item.name !== 'string') continue;
      const number = channelNumber(item.number);
      const name = item.name.trim();
      if (number && name && name.length <= 70) channels.set(number, { number, name });
    }
    return [...channels.values()];
  } catch {
    return [];
  }
}

export function matchingChannels(items: SavedChannel[], query: string): SavedChannel[] {
  const needle = query.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е');
  return items
    .filter(({ number, name }) =>
      number.includes(needle) || name.toLocaleLowerCase('ru').replace(/ё/g, 'е').includes(needle))
    .sort((a, b) => Number(a.number) - Number(b.number));
}

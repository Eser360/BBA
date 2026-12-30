export interface RidePackEntry {
  itemId: string;
  quantity: number;
  addedAt: number;
}

const RIDE_PACK_STORAGE_KEY = 'ridePackEntriesV1';

export function getRidePackEntries(): RidePackEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RIDE_PACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RidePackEntry[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e) => e && typeof e.itemId === 'string' && Number.isFinite(e.quantity) && e.quantity >= 1
    );
  } catch {
    return [];
  }
}

export function saveRidePackEntries(entries: RidePackEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(RIDE_PACK_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // private mode / quota
  }
}

export function addOrUpdateRidePackItem(
  itemId: string,
  quantity: number
): RidePackEntry[] {
  const safeQty = Math.max(1, Math.min(20, Math.round(quantity) || 1));
  const entries = getRidePackEntries();
  const idx = entries.findIndex((e) => e.itemId === itemId);
  if (idx >= 0) {
    entries[idx] = { ...entries[idx], quantity: safeQty };
  } else {
    entries.push({ itemId, quantity: safeQty, addedAt: Date.now() });
  }
  saveRidePackEntries(entries);
  return entries;
}

export function removeRidePackItem(itemId: string): RidePackEntry[] {
  const next = getRidePackEntries().filter((e) => e.itemId !== itemId);
  saveRidePackEntries(next);
  return next;
}

export function getRidePackQuantity(itemId: string): number {
  const found = getRidePackEntries().find((e) => e.itemId === itemId);
  return found ? found.quantity : 0;
}

export function isInRidePack(itemId: string): boolean {
  return getRidePackEntries().some((e) => e.itemId === itemId);
}

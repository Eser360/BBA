import type {
  AppExportBundle,
  CalibrationState,
  FuelItem,
  IntakeLog,
  RidePlan,
} from '../../domain/types.ts';
import {
  DEFAULT_CALIBRATION_STATE,
  DEFAULT_FUEL_ITEMS,
} from '../../domain/seedData.ts';

const DB_NAME = 'bisiklet-beslenme-db';
const DB_VERSION = 1;

const STORES = {
  fuelItems: 'fuelItems',
  ridePlans: 'ridePlans',
  intakeLogs: 'intakeLogs',
  meta: 'meta',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB bu tarayıcıda desteklenmiyor.'));
      return;
    }

    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.fuelItems)) {
        db.createObjectStore(STORES.fuelItems, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.ridePlans)) {
        const rideStore = db.createObjectStore(STORES.ridePlans, { keyPath: 'id' });
        rideStore.createIndex('status', 'status', { unique: false });
        rideStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.intakeLogs)) {
        const logStore = db.createObjectStore(STORES.intakeLogs, { keyPath: 'id' });
        logStore.createIndex('rideId', 'rideId', { unique: false });
        logStore.createIndex('timestamp', 'timestamp', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.meta)) {
        db.createObjectStore(STORES.meta, { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB açılamadı.'));
  });

  return dbPromise;
}

function txPromise<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

// --- Fuel Items ---

const FUEL_CACHE_KEY = 'fuelItemsCacheV1';

export function getCachedFuelItemsSync(): FuelItem[] | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(FUEL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FuelItem[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeFuelCache(items: FuelItem[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(FUEL_CACHE_KEY, JSON.stringify(items));
  } catch {
    // quota / private mode
  }
}

export async function getAllFuelItems(): Promise<FuelItem[]> {
  const items = await txPromise<FuelItem[]>(STORES.fuelItems, 'readonly', (s) =>
    s.getAll()
  );
  if (items.length === 0) {
    await seedDefaultFuelItems();
    const seeded = [...DEFAULT_FUEL_ITEMS];
    writeFuelCache(seeded);
    return seeded;
  }
  // Eski IndexedDB kayıtlarında yeni varsayılan 'fuel-plain-water' eksikse otomatik ekle
  const hasWater = items.some((x) => x.id === 'fuel-plain-water');
  if (!hasWater) {
    const waterItem = DEFAULT_FUEL_ITEMS.find((x) => x.id === 'fuel-plain-water');
    if (waterItem) {
      await txPromise(STORES.fuelItems, 'readwrite', (s) => s.put(waterItem));
      items.unshift(waterItem);
    }
  }
  writeFuelCache(items);
  return items;
}

export async function seedDefaultFuelItems(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.fuelItems, 'readwrite');
    const store = tx.objectStore(STORES.fuelItems);
    for (const item of DEFAULT_FUEL_ITEMS) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveFuelItem(item: FuelItem): Promise<void> {
  await txPromise(STORES.fuelItems, 'readwrite', (s) => s.put(item));
  const cached = getCachedFuelItemsSync();
  if (cached) {
    const idx = cached.findIndex((x) => x.id === item.id);
    if (idx >= 0) cached[idx] = item;
    else cached.push(item);
    writeFuelCache(cached);
  }
}

export async function deleteFuelItem(id: string): Promise<void> {
  await txPromise(STORES.fuelItems, 'readwrite', (s) => s.delete(id));
  const cached = getCachedFuelItemsSync();
  if (cached) {
    writeFuelCache(cached.filter((x) => x.id !== id));
  }
}

export async function resetFuelItemsToDefault(): Promise<FuelItem[]> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.fuelItems, 'readwrite');
    const store = tx.objectStore(STORES.fuelItems);
    store.clear();
    for (const item of DEFAULT_FUEL_ITEMS) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const fresh = [...DEFAULT_FUEL_ITEMS];
  writeFuelCache(fresh);
  return fresh;
}

// --- Ride Plans ---

export async function getAllRidePlans(): Promise<RidePlan[]> {
  const plans = await txPromise<RidePlan[]>(STORES.ridePlans, 'readonly', (s) =>
    s.getAll()
  );
  return plans.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getRidePlan(id: string): Promise<RidePlan | undefined> {
  return txPromise<RidePlan | undefined>(STORES.ridePlans, 'readonly', (s) =>
    s.get(id)
  );
}

export async function getActiveRidePlan(): Promise<RidePlan | undefined> {
  const plans = await getAllRidePlans();
  return plans.find((p) => p.status === 'active');
}

export async function getLatestCompletedRide(): Promise<RidePlan | undefined> {
  const plans = await getAllRidePlans();
  return plans.find((p) => p.status === 'completed');
}

export async function saveRidePlan(plan: RidePlan): Promise<void> {
  plan.updatedAt = Date.now();
  await txPromise(STORES.ridePlans, 'readwrite', (s) => s.put(plan));
  if (typeof localStorage !== 'undefined') {
    if (plan.status === 'active') {
      localStorage.setItem('activeRideStatus', 'active');
      localStorage.setItem('activeRideId', plan.id);
    } else if (localStorage.getItem('activeRideId') === plan.id) {
      localStorage.setItem('activeRideStatus', plan.status);
    }
  }
}

export async function deleteRidePlan(id: string): Promise<void> {
  await txPromise(STORES.ridePlans, 'readwrite', (s) => s.delete(id));
}

// --- Intake Logs ---

export async function getAllIntakeLogs(): Promise<IntakeLog[]> {
  const logs = await txPromise<IntakeLog[]>(STORES.intakeLogs, 'readonly', (s) =>
    s.getAll()
  );
  return logs.sort((a, b) => a.timestamp - b.timestamp);
}

export async function getLogsForRide(rideId: string): Promise<IntakeLog[]> {
  const db = await openDb();
  return new Promise<IntakeLog[]>((resolve, reject) => {
    const tx = db.transaction(STORES.intakeLogs, 'readonly');
    const store = tx.objectStore(STORES.intakeLogs);
    const index = store.index('rideId');
    const req = index.getAll(IDBKeyRange.only(rideId));
    req.onsuccess = () =>
      resolve((req.result as IntakeLog[]).sort((a, b) => a.timestamp - b.timestamp));
    req.onerror = () => reject(req.error);
  });
}

export async function saveIntakeLog(log: IntakeLog): Promise<void> {
  await txPromise(STORES.intakeLogs, 'readwrite', (s) => s.put(log));
}

export async function markIntakeLogUndone(
  id: string,
  undone: boolean
): Promise<IntakeLog | undefined> {
  const existing = await txPromise<IntakeLog | undefined>(
    STORES.intakeLogs,
    'readonly',
    (s) => s.get(id)
  );
  if (!existing) return undefined;
  existing.undone = undone;
  await txPromise(STORES.intakeLogs, 'readwrite', (s) => s.put(existing));
  return existing;
}

// --- Calibration ---

export async function getCalibrationState(): Promise<CalibrationState> {
  const rec = await txPromise<{ key: string; value: CalibrationState } | undefined>(
    STORES.meta,
    'readonly',
    (s) => s.get('calibration')
  );
  return rec?.value
    ? {
        ...DEFAULT_CALIBRATION_STATE,
        ...rec.value,
        fluidMultiplier: rec.value.fluidMultiplier ?? 1.0,
        buckets: {
          ...DEFAULT_CALIBRATION_STATE.buckets,
          ...rec.value.buckets,
        },
        history: Array.isArray(rec.value.history) ? rec.value.history : [],
      }
    : {
        fluidMultiplier: DEFAULT_CALIBRATION_STATE.fluidMultiplier,
        buckets: { ...DEFAULT_CALIBRATION_STATE.buckets },
        history: [],
      };
}

export async function saveCalibrationState(
  state: CalibrationState
): Promise<void> {
  await txPromise(STORES.meta, 'readwrite', (s) =>
    s.put({ key: 'calibration', value: state })
  );
}

// --- Export / Import ---

export async function exportAllData(): Promise<AppExportBundle> {
  const [fuelItems, ridePlans, intakeLogs, calibration] = await Promise.all([
    getAllFuelItems(),
    getAllRidePlans(),
    getAllIntakeLogs(),
    getCalibrationState(),
  ]);
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    fuelItems,
    ridePlans,
    intakeLogs,
    calibration,
  };
}

export async function importAllData(bundle: AppExportBundle): Promise<{
  fuelItems: number;
  ridePlans: number;
  intakeLogs: number;
}> {
  const db = await openDb();
  const fuelItems = Array.isArray(bundle.fuelItems) ? bundle.fuelItems : [];
  const ridePlans = Array.isArray(bundle.ridePlans) ? bundle.ridePlans : [];
  const intakeLogs = Array.isArray(bundle.intakeLogs) ? bundle.intakeLogs : [];

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [STORES.fuelItems, STORES.ridePlans, STORES.intakeLogs, STORES.meta],
      'readwrite'
    );
    const fStore = tx.objectStore(STORES.fuelItems);
    const rStore = tx.objectStore(STORES.ridePlans);
    const lStore = tx.objectStore(STORES.intakeLogs);
    const mStore = tx.objectStore(STORES.meta);

    for (const item of fuelItems) fStore.put(item);
    for (const plan of ridePlans) rStore.put(plan);
    for (const log of intakeLogs) lStore.put(log);
    if (bundle.calibration?.buckets) {
      mStore.put({ key: 'calibration', value: bundle.calibration });
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return {
    fuelItems: fuelItems.length,
    ridePlans: ridePlans.length,
    intakeLogs: intakeLogs.length,
  };
}

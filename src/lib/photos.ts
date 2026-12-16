// Pictures wait here until there is a good connection. They are too large for the sync queue.
const STORE = 'photos';
const SIDE = 1280;

const nameFor = (userId: string) => `photos-${userId}`;

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('Photo storage failed'));
  });
}

async function withStore<T>(userId: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const opening = indexedDB.open(nameFor(userId), 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
  const db = await request(opening);
  try {
    const tx = db.transaction(STORE, mode);
    const result = await request(run(tx.objectStore(STORE)));
    if (mode === 'readwrite') {
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error('Photo storage failed'));
      });
    }
    return result;
  } finally {
    db.close();
  }
}

// Bytes, not a Blob: iPhones have lost Blobs kept in IndexedDB.
export const savePhoto = async (userId: string, id: string, photo: Blob) => {
  const bytes = await photo.arrayBuffer();
  await withStore(userId, 'readwrite', (s) => s.put(bytes, id));
};
export const loadPhoto = async (userId: string, id: string) => {
  const bytes = await withStore<ArrayBuffer | undefined>(userId, 'readonly', (s) => s.get(id) as IDBRequest<ArrayBuffer | undefined>);
  return bytes && new Blob([bytes], { type: 'image/jpeg' });
};
export const dropPhoto = (userId: string, id: string) => withStore(userId, 'readwrite', (s) => s.delete(id));
export const photosHere = (userId: string) => withStore(userId, 'readonly', (s) => s.getAllKeys());
export const dropAllPhotos = (userId: string) =>
  new Promise<void>((resolve) => {
    const r = indexedDB.deleteDatabase(nameFor(userId));
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });

/** A phone photo of several megabytes becomes about 200 KB, without its hidden location data. */
export async function shrink(file: Blob): Promise<Blob> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This picture cannot be read'))), 'image/jpeg', 0.75));
}

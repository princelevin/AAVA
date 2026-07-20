import type { MerchantLanguage } from "@/lib/language";

export type CaptureDraft = {
  id: "active";
  photos: File[];
  voiceNote: File | null;
  description: string;
  recordingSeconds: number;
  voiceLanguage: MerchantLanguage;
  idempotencyKey: string;
  productId?: string;
  analysisJobId?: string | null;
  updatedAt: string;
};

const DATABASE = "aava-capture-studio";
const STORE = "drafts";
const VERSION = 1;

function openCaptureDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available"));
      return;
    }
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Capture storage could not be opened"));
  });
}

async function withStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await openCaptureDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = database.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Capture storage request failed"));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => reject(transaction.error ?? new Error("Capture storage transaction failed"));
  });
}

export async function readCaptureDraft() {
  return withStore<CaptureDraft | undefined>("readonly", (store) => store.get("active"));
}

export async function saveCaptureDraft(draft: Omit<CaptureDraft, "id" | "updatedAt">) {
  await withStore<IDBValidKey>("readwrite", (store) => store.put({ ...draft, id: "active", updatedAt: new Date().toISOString() }));
}

export async function clearCaptureDraft() {
  await withStore<undefined>("readwrite", (store) => store.delete("active") as IDBRequest<undefined>);
}

export async function clearCaptureDraftForProduct(productId: string) {
  const draft = await readCaptureDraft();
  if (draft?.productId === productId) await clearCaptureDraft();
}

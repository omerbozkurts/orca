import { AsyncEntry } from '@napi-rs/keyring';

export interface SecretStore {
  get(id: string): Promise<string | undefined>;
  set(id: string, value: string): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Anahtarlar Windows Kimlik Bilgisi Yöneticisi'nde durur, veritabanına yazılmaz. */
export const systemSecrets: SecretStore = {
  get: async (id) => {
    const value = await new AsyncEntry('Orca', id).getPassword();
    if (value) return value;
    // Proje eskiden Orke adındaydı, o adla saklanan anahtar ilk okunuşta taşınır.
    const old = new AsyncEntry('Orke', id);
    const saved = await old.getPassword();
    if (!saved) return undefined;
    await new AsyncEntry('Orca', id).setPassword(saved);
    await old.deletePassword().catch(() => undefined);
    return saved;
  },
  set: async (id, value) => { await new AsyncEntry('Orca', id).setPassword(value); },
  delete: async (id) => {
    for (const service of ['Orca', 'Orke']) await new AsyncEntry(service, id).deletePassword().catch(() => undefined);
  },
};

export function memorySecrets(): SecretStore {
  const values = new Map<string, string>();
  return {
    get: async (id) => values.get(id),
    set: async (id, value) => { values.set(id, value); },
    delete: async (id) => { values.delete(id); },
  };
}

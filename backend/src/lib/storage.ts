import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

/**
 * Photo storage. Local disk for development; an S3-compatible implementation
 * replaces this at deployment without changing the routes.
 */
export interface Storage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
}

const KEY_RE = /^[A-Za-z0-9_-]{20,64}\.jpg$/;

class LocalStorage implements Storage {
  constructor(private dir: string) {}
  private file(key: string) {
    if (!KEY_RE.test(key)) throw new Error('bad storage key');
    return path.join(this.dir, key);
  }
  async put(key: string, data: Buffer) {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.file(key), data);
  }
  async get(key: string) {
    try {
      return await fs.readFile(this.file(key));
    } catch {
      return null;
    }
  }
  async remove(key: string) {
    await fs.rm(this.file(key), { force: true });
  }
}

export const storage: Storage = new LocalStorage(path.resolve(import.meta.dirname, '../..', config.UPLOAD_DIR));
export const isStorageKey = (k: string) => KEY_RE.test(k);

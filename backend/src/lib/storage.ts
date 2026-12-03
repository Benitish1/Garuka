import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

/**
 * Photo storage (approved in stage 2): local disk for development, S3-compatible object storage
 * (AWS S3, Cloudflare R2, DigitalOcean Spaces, MinIO...) in production. The routes do not change.
 * The bucket stays private: photos are only served through the API, which checks who may see them (FR-13).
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

export interface S3Options {
  endpoint?: string;
  region: string;
  forcePathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}

const s3FromConfig = (): S3Options => ({
  endpoint: config.S3_ENDPOINT || undefined,
  region: config.S3_REGION,
  forcePathStyle: config.S3_FORCE_PATH_STYLE,
  accessKeyId: config.S3_ACCESS_KEY_ID ?? '',
  secretAccessKey: config.S3_SECRET_ACCESS_KEY ?? '',
});

export class S3Storage implements Storage {
  readonly client: S3Client;
  constructor(private bucket: string, o: S3Options = s3FromConfig()) {
    this.client = new S3Client({
      region: o.region,
      endpoint: o.endpoint,
      forcePathStyle: o.forcePathStyle,
      credentials: { accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey },
    });
  }
  private check(key: string) {
    if (!KEY_RE.test(key)) throw new Error('bad storage key');
    return key;
  }
  /** At start-up: create the bucket if it does not exist yet (self-hosted S3). */
  async ensureBucket() {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (e) {
      if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404) throw e;
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      console.log(`Created storage bucket ${this.bucket}`);
    }
  }
  async put(key: string, data: Buffer) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: this.check(key), Body: data, ContentType: 'image/jpeg' }));
  }
  async get(key: string) {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.check(key) }));
      return r.Body ? Buffer.from(await r.Body.transformToByteArray()) : null;
    } catch (e) {
      if (e instanceof NoSuchKey || (e as { name?: string }).name === 'NoSuchKey') return null;
      throw e;
    }
  }
  async remove(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.check(key) }));
  }
}

export const storage: Storage =
  config.STORAGE === 's3'
    ? new S3Storage(config.S3_BUCKET!)
    : new LocalStorage(path.resolve(import.meta.dirname, '../..', config.UPLOAD_DIR));
export const isStorageKey = (k: string) => KEY_RE.test(k);

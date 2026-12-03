import { describe, expect, it } from 'vitest';
import { S3Storage } from '../src/lib/storage.js';

/**
 * S3-compatible photo storage, tested against the optional local SeaweedFS S3 server:
 *   docker compose --profile s3 up -d
 * Skipped when it is not running.
 */
const endpoint = 'http://localhost:8333';
const up = await fetch(endpoint).then(() => true).catch(() => false);

describe.skipIf(!up)('S3 storage (S3-compatible server)', () => {
  it('stores, reads and deletes a photo; a missing key reads as null', async () => {
    const bucket = `garuka-test-${Date.now()}`;
    const s = new S3Storage(bucket, {
      endpoint, region: 'us-east-1', forcePathStyle: true, accessKeyId: 'garuka', secretAccessKey: 'garuka-dev-secret',
    });
    await s.ensureBucket();
    await s.ensureBucket(); // a second call finds it
    const key = `${'a'.repeat(30)}${Date.now()}.jpg`;
    const data = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
    await s.put(key, data);
    expect(await s.get(key)).toEqual(data);
    await s.remove(key);
    expect(await s.get(key)).toBeNull();
    await expect(s.put('../evil.jpg', data)).rejects.toThrow('bad storage key');

    // The bucket is private: wrong credentials are refused.
    const intruder = new S3Storage(bucket, { endpoint, region: 'us-east-1', forcePathStyle: true, accessKeyId: 'garuka', secretAccessKey: 'wrong' });
    await expect(intruder.put(key, data)).rejects.toThrow();
  });
});

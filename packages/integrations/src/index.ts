import { createHash, randomUUID } from 'node:crypto';
export * from './payment.js';
export * from './mock-payment.js';
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export interface MailMessage {
  idempotencyKey?: string;
  to: string;
  subject: string;
  text: string;
}
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}
export class LocalMailer implements Mailer {
  constructor(
    private readonly directory: string,
    private readonly log: (message: string) => void = console.info,
  ) {}
  async send(message: MailMessage): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const filename = message.idempotencyKey
      ? `order-${createHash('sha256').update(message.idempotencyKey).digest('hex')}.json`
      : `${Date.now()}-${randomUUID()}.json`;
    const path = resolve(this.directory, filename);
    const temporary = resolve(this.directory, `.${randomUUID()}.tmp`);
    await writeFile(
      temporary,
      JSON.stringify(
        { ...message, createdAt: new Date().toISOString() },
        null,
        2,
      ),
      { flag: 'wx', mode: 0o600 },
    );
    try {
      // Linking a complete file publishes atomically and refuses to replace an existing capture.
      await link(temporary, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const prior = JSON.parse(await readFile(path, 'utf8')) as MailMessage;
      if (
        prior.to !== message.to ||
        prior.subject !== message.subject ||
        prior.text !== message.text
      )
        throw new Error('Mail idempotency key reused for different contents');
    } finally {
      await unlink(temporary);
    }
    this.log(`Local email captured: ${path}`);
  }
}

export const mediaTypes = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  svg: 'image/svg+xml',
} as const;
export interface StoredObject {
  key: string;
  contentType: string;
}
export interface ObjectStorage {
  put(
    data: Uint8Array,
    extension: keyof typeof mediaTypes,
  ): Promise<StoredObject>;
  read(key: string): Promise<{ data: Uint8Array; contentType: string } | null>;
}

export class DiskObjectStorage implements ObjectStorage {
  constructor(private readonly directory: string) {}
  async put(
    data: Uint8Array,
    extension: keyof typeof mediaTypes,
  ): Promise<StoredObject> {
    await mkdir(this.directory, { recursive: true });
    const key = `${randomUUID()}.${extension}`;
    await writeFile(resolve(this.directory, key), data, { flag: 'wx' });
    return { key, contentType: mediaTypes[extension] };
  }
  async read(
    key: string,
  ): Promise<{ data: Uint8Array; contentType: string } | null> {
    const match = /^([0-9a-f-]{36})\.(webp|png|jpg|svg)$/.exec(key);
    if (!match) return null;
    try {
      return {
        data: await readFile(resolve(this.directory, key)),
        contentType: mediaTypes[match[2] as keyof typeof mediaTypes],
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
}

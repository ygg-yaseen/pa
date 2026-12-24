import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.ts';

const kdf = (password: string, salt: Buffer) =>
  new Promise<Buffer>((ok, bad) =>
    scrypt(password.normalize('NFKC'), salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 2 ** 20 }, (e, k) => (e ? bad(e) : ok(k))));

export const token = (bytes = 32) => randomBytes(bytes).toString('hex');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function seal(key: Buffer, text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
function open(key: Buffer, sealed: string): string | null {
  const b = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  try { return d.update(b.subarray(28), undefined, 'utf8') + d.final('utf8'); } catch { return null; }
}

/** Encrypt with a password. Opening returns null when the password is wrong. */
export async function sealWithPassword(password: string, text: string) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}.${seal(await kdf(password, salt), text)}`;
}
export async function openWithPassword(password: string, sealed: string) {
  const [salt, body] = sealed.split('.');
  return open(await kdf(password, Buffer.from(salt, 'base64')), body);
}

const tokenKey = (t: string) => Buffer.from(hkdfSync('sha256', t, '', 'pa-session', 32));
export const sealWithToken = (t: string, text: string) => seal(tokenKey(t), text);
export const openWithToken = (t: string, sealed: string) => open(tokenKey(t), sealed);

/** For secrets PA needs while nobody is signed in, such as its way into Google. */
let ownKey: Buffer | undefined;
function keyFromFile(): Buffer {
  if (ownKey) return ownKey;
  mkdirSync(dirname(config.keyFile), { recursive: true, mode: 0o700 });
  try { writeFileSync(config.keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  const key = readFileSync(config.keyFile);
  if (key.length !== 32) throw new Error(`${config.keyFile} is not a key PA wrote`);
  return (ownKey = key);
}
export const sealHere = (text: string) => seal(keyFromFile(), text);
/** Null when it was sealed on another computer, or the key file is gone. */
export const openHere = (sealed: string) => open(keyFromFile(), sealed);

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}.${(await kdf(password, salt)).toString('base64')}`;
}
export async function verifyPassword(password: string, hash: string) {
  const [salt, key] = hash.split('.');
  return timingSafeEqual(await kdf(password, Buffer.from(salt, 'base64')), Buffer.from(key, 'base64'));
}

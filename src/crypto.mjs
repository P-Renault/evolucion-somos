import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function keyFromEnv() {
  const raw = (process.env.MAIL_ENCRYPTION_KEY || '').trim();
  if (!raw) throw new Error('Falta MAIL_ENCRYPTION_KEY.');
  // Accept the 64-character hexadecimal form already used in the configured
  // secret, or standard Base64 (44 chars for 32 bytes).
  let key;
  if (/^[a-f0-9]{64}$/i.test(raw)) key = Buffer.from(raw, 'hex');
  else key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('MAIL_ENCRYPTION_KEY debe ser 32 bytes (64 caracteres hexadecimales o Base64).');
  return key;
}

export function encryptCredentials(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFromEnv(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return JSON.stringify({ v: 1, alg: 'A256GCM', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') });
}

export function decryptCredentials(ciphertext) {
  const payload = JSON.parse(ciphertext);
  if (payload.v !== 1 || payload.alg !== 'A256GCM') throw new Error('Formato de credenciales cifradas no compatible.');
  const decipher = createDecipheriv('aes-256-gcm', keyFromEnv(), Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(payload.data, 'base64')), decipher.final()]).toString('utf8');
  return JSON.parse(plain);
}

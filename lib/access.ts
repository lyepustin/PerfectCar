import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (text: string) => createHash('sha256').update(text).digest();

/** Comprueba el código del enlace secreto. Sin uno bueno, la app no arranca. */
export function requireAccessCode(code = process.env.ACCESS_CODE): string {
  if (!code || !/^[A-Za-z0-9_-]{24,}$/.test(code)) {
    throw new Error('Falta ACCESS_CODE o no vale: usa 24 o más letras, números, "-" o "_". Genera uno con: npm run new-code');
  }
  return code;
}

export const sameCode = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b));

/** Identifica el código sin guardarlo. */
export const accessFingerprint = (code: string): string => digest(`perfectcar:${code}`).toString('hex').slice(0, 32);

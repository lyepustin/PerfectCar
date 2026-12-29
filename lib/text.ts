/** Minúsculas, sin acentos y con cualquier signo convertido en un espacio. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Busca una palabra o frase completa en un texto ya normalizado. Entre letra y
 * número admite un espacio, porque los portales escriben "XC40", "XC 40" o "ID.4".
 */
export function hasPhrase(normalizedText: string, phrase: string): boolean {
  const pattern = normalize(phrase)
    .replace(/([a-z])(\d)/g, '$1 ?$2')
    .replace(/([a-z]) (\d)/g, '$1 ?$2');
  return pattern !== '' && new RegExp(`(?<![a-z0-9])${pattern}(?![a-z0-9])`).test(normalizedText);
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ',
};

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/\s+/g, ' ')
    .trim();
}

/** "36.990 €" -> 36990. Devuelve null si no hay un número positivo. */
export function toInt(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
  if (typeof value !== 'string') return null;
  const match = value.replace(/[\s\u00a0]/g, '').match(/\d{1,3}(?:[.,]\d{3})+|\d+/);
  if (!match) return null;
  const parsed = Number(match[0].replace(/[.,]/g, ''));
  return parsed > 0 ? parsed : null;
}

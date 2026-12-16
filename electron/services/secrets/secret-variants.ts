/**
 * How a secret value looks after a page puts it in an address: percent-encoded, or form-encoded
 * (a form sent with GET writes its fields into the query, spaces as `+`).
 */

/** Form encoding (application/x-www-form-urlencoded) also encodes the marks encodeURIComponent leaves. */
function formEncoded(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+');
}

/** The value as typed and as an address would carry it; each written once. */
export function encodedVariants(value: string): string[] {
  let percent: string;
  try {
    percent = encodeURIComponent(value);
  } catch {
    // A lone surrogate has no UTF-8 form, so no address can carry it encoded.
    return [value];
  }
  return [...new Set([value, percent, formEncoded(value)])];
}

/** Decodes every run of valid %XX escapes, leaving anything that is not one as it is. */
function decodeLeniently(text: string): string {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** The text holds one of the values, as typed or encoded the way an address encodes it. */
export function holdsAnyValue(text: string, values: readonly string[]): boolean {
  if (values.length === 0 || text === '') return false;
  const readings = [text, decodeLeniently(text), decodeLeniently(text.replace(/\+/g, ' '))];
  return values.some((v) => v !== '' && readings.some((r) => r.includes(v)));
}

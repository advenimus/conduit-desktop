/**
 * The texts that give a stored secret away: the value itself, each line of a key file on its own, and
 * how either looks after a page puts it in an address: percent-encoded, or form-encoded (a form sent
 * with GET writes its fields into the query, spaces as `+`).
 */

/** A shorter text is not looked for: it would turn up in ordinary words. */
export const MIN_SCRUB_LENGTH = 6;

/** Also as a JSON file writes it out. */
const LINE_BREAK = /\r\n?|\n|\\r|\\n/;

/** A whole line of a key file: base64 or hex and nothing else. */
const KEY_LINE = /^[A-Za-z0-9+/]{16,}={0,2}$/;
/** In a line with other text only a long run can be told from a name. */
const LONG_RUN = /[A-Za-z0-9+/_-]{40,}={0,2}/g;
const HEX = /^[0-9a-f]+$/i;
/** Not a word or a path. */
const looksRandom = (run: string): boolean => HEX.test(run) || (/[a-z]/.test(run) && /[A-Z]/.test(run));

const keyMaterialIn = (line: string): string[] => (KEY_LINE.test(line) ? [line] : (line.match(LONG_RUN) ?? [])).filter(looksRandom);

/** An OpenSSH key opens with a line that says only what kind of key it is, the same in every such key. */
const OPENSSH_START = 'b3BlbnNzaC1rZXktdjE';
const OPENSSH_LINE_LENGTH = 70;
const saysOnlyTheKind = (part: string): boolean => part.startsWith(OPENSSH_START) && part.length <= OPENSSH_LINE_LENGTH;

const BLOCK_EDGE = /-----(?:BEGIN|END) /;
/** Certificates and public keys are there to be shown, and other files hold the same lines. */
const PUBLIC_BLOCK = /-----BEGIN [^-]*(?:CERTIFICATE|PUBLIC KEY)/;

function keyLines(value: string): string[] {
  const found: string[] = [];
  let isPublic = false;
  for (const line of value.split(LINE_BREAK)) {
    const isEdge = BLOCK_EDGE.test(line);
    if (isEdge) isPublic = PUBLIC_BLOCK.test(line);
    if (isEdge || !isPublic) found.push(...keyMaterialIn(line.trim()));
  }
  return found.filter((part) => !saysOnlyTheKind(part));
}

/**
 * What to look for to find a value: the value without the blanks and line breaks at its ends, which
 * a program may leave out, and each line that is key material, whatever stands between the lines.
 */
export function partsToFind(value: string): string[] {
  const trimmed = value.trim();
  const whole = trimmed.length >= MIN_SCRUB_LENGTH ? trimmed : value;
  return [...new Set([whole, ...keyLines(value)])].filter((part) => part !== '');
}

/** A public SSH key on one line: no secret, but it can repeat whole lines of its private key's file. */
const PUBLIC_SSH_KEY = /(?:ssh|ecdsa)-[\w@.-]{1,60} AAAA[\w+/]+/g;

/** Where a text shows a public key, from and to. */
export function publicKeysIn(text: string): { from: number; to: number }[] {
  return [...text.matchAll(PUBLIC_SSH_KEY)].map((match) => ({ from: match.index, to: match.index + match[0].length }));
}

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

/** The text holds one of the values or a part that gives it away, as typed or encoded the way an address encodes it. */
export function holdsAnyValue(text: string, values: readonly string[]): boolean {
  if (values.length === 0 || text === '') return false;
  const readings = [text, decodeLeniently(text), decodeLeniently(text.replace(/\+/g, ' '))];
  return values.flatMap(partsToFind).some((part) => readings.some((r) => r.includes(part)));
}

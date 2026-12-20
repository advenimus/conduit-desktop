const SECRET_REF = /\{\{secret:[0-9a-fA-F-]{36}(?:\.pending)?(?:\|([^}|\n]{0,80}))?\}\}/g;

/** Memory text as the page shows it: a secret ref reads as "[secret: label]", never the ref itself. */
export function shownMemoryText(text: string): string {
  return text.replace(SECRET_REF, (_ref, label: string | undefined) => (label ? `[secret: ${label}]` : "[secret]"));
}

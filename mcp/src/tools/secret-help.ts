/** Shared text for tools whose input is typed into a session. */
export const SECRET_REF_INPUT_HELP =
  'May contain secret refs such as {{secret:<id>}} or {{cred:<id>}} (from entry notes, knowledge articles or credential_read); ' +
  'Conduit types the real value and you never see it. A secret is typed straight away only into a session of the asset it ' +
  'belongs to (for a web asset, a page on the site saved on it). Anywhere else Conduit asks the user first, and the call ' +
  'waits for their answer.';

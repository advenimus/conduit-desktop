/** Shared text for tools whose input is typed into a session. */
export const SECRET_REF_INPUT_HELP =
  'May contain secret refs such as {{secret:<id>}} or {{cred:<id>}} (from entry notes, knowledge articles or credential_read); ' +
  'Conduit types the real value and you never see it. A secret is typed straight away only with website_fill_input into a ' +
  'password field of a page of the asset it belongs to, on the site saved on it. Anywhere else, including a command line, ' +
  'terminal keys, a remote screen or another field of its own asset, Conduit asks the user first, and the call waits for ' +
  'their answer. A username ref needs only its own asset.';

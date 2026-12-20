/**
 * Fills a page's fields from Conduit's own world in the page (COPY_GUARD_WORLD), where neither the
 * page's scripts nor an agent's page scripts reach. The world sees the browser's own HTMLInputElement,
 * so "a password field" means one: a page cannot pass a text field off as one.
 *
 * A value filled into a password field is noted, with its field, in that same script, so nothing can
 * come between the fill and the note. From then on any real (trusted) edit of that field marks the
 * note edited. page-secret.ts ends a page's mark early only on a note whose field has left the page
 * unedited (FILLS_GLOBAL).
 */

/** Where the world keeps its notes of password fills: [{ el, value, edited }]. */
export const FILLS_GLOBAL = '__conduitFills';

const FIELD_FILL = `function (el, value, focus) {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  if (focus) el.focus();
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  if (focus) el.dispatchEvent(new Event('blur', { bubbles: true }));
  if (!(el instanceof HTMLInputElement && el.type === 'password')) return true;
  var fills = window.${FILLS_GLOBAL} || (window.${FILLS_GLOBAL} = []);
  var note = { el: el, value: value, edited: false };
  fills.push(note);
  var edited = function (event) { if (event.isTrusted) note.edited = true; };
  el.addEventListener('beforeinput', edited, true);
  el.addEventListener('input', edited, true);
  return true;
}`;

const isPassword = `function (el) { return el instanceof HTMLInputElement && el.type === 'password'; }`;

/**
 * An agent's fill of one field. Returns `{ filled, password }`: `filled` is false when no field matches
 * and 'not_password' when only a password field may be filled and this is not one; `password` says the
 * value went into a password field and was noted.
 */
export function fieldFillScript(selector: string, value: string, onlyPassword: boolean): string {
  return `(function (selector, value, onlyPassword) {
  var fill = ${FIELD_FILL};
  var password = ${isPassword};
  var el = document.querySelector(selector);
  if (!el) return { filled: false, password: false };
  if (onlyPassword && !password(el)) return { filled: 'not_password', password: false };
  var filled = fill(el, value, false);
  return { filled: filled, password: filled && password(el) };
})(${JSON.stringify(selector)}, ${JSON.stringify(value)}, ${JSON.stringify(onlyPassword === true)});`;
}

/**
 * Conduit's fill of a login: the username and the password, each into the field its selector names.
 * Returns JSON `{ fieldsFilled, passwordField }` as autofill.ts's FillResult, `passwordField` saying
 * the password went into a password field and was noted.
 */
export function loginFillScript(usernameSelector: string | null, passwordSelector: string | null, username: string | null, password: string | null): string {
  const login = JSON.stringify({ usernameSelector, passwordSelector, username, password });
  return `(function (login) {
  var fill = ${FIELD_FILL};
  var isPassword = ${isPassword};
  var filled = [];
  var passwordField = false;
  try {
    var into = function (selector, value) {
      if (!selector || !value) return null;
      var el = document.querySelector(selector);
      return el && fill(el, value, true) ? el : null;
    };
    if (into(login.usernameSelector, login.username)) filled.push('username');
    var pw = into(login.passwordSelector, login.password);
    if (pw) {
      filled.push('password');
      passwordField = isPassword(pw);
    }
    return JSON.stringify({ fieldsFilled: filled, passwordField: passwordField });
  } catch (err) {
    return JSON.stringify({ fieldsFilled: filled, passwordField: passwordField, error: String(err) });
  }
})(${login});`;
}

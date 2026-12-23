/** The keys typed for an entry's login, worked out in the main process so the window never holds it. */

export type LoginFields = 'username' | 'password' | 'username_tab_password';

/** `secret`: the text is a secret a page it is typed into then holds (page-secret.ts); a username is not. */
export type LoginStep = { text: string; secret?: true } | { tab: true };

function part(value: string | undefined, name: 'username' | 'password'): LoginStep {
  if (value === undefined || value === '') throw new Error(`No ${name} available`);
  return name === 'password' ? { text: value, secret: true } : { text: value };
}

export function loginSteps(login: { username?: string; password?: string }, fields: LoginFields): LoginStep[] {
  switch (fields) {
    case 'username': return [part(login.username, 'username')];
    case 'password': return [part(login.password, 'password')];
    case 'username_tab_password': return [part(login.username, 'username'), { tab: true }, part(login.password, 'password')];
    default: throw new Error('Choose what to type.');
  }
}

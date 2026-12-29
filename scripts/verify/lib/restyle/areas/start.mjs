// The way in: sign-in, no vault open, making and unlocking a vault, an empty vault, starting up.

import { area } from '../area.mjs';
import { closeDialog, pressCss, see, until } from '../steps.mjs';
import { ACME, VAULT_PASSWORD, createVaultShowing, vaultPath } from '../../restyle-data.mjs';
import { enterLocalMode, lockVault, waitForScreen } from '../../flows.mjs';
import { typeInto } from '../../ui.mjs';

const startup = (d, call, value) => d.page.evaluate(async ([name, v]) => {
  const { useStartupVaultStore } = await import('/src/stores/startupVaultStore.ts');
  useStartupVaultStore.getState()[name](v);
}, [call, value]);

export default area({
  id: 'start',
  title: 'Sign-in, no vault open, create and unlock a vault, an empty vault, starting up',
  device: 'rsta',
  // A new install follows the system, so these pictures also prove that light and dark do.
  // Claude Code reads as not signed in, for the notice a new chat then shows.
  stage: { settings: { theme: 'system' }, tapes: { claude: ['signed-out'], codex: ['stream-reply'] } },
  async run(s) {
    const { d } = s;
    await waitForScreen(d, 'auth');
    await s.part('sign-in', () => s.shot('sign-in', { region: 'window' }));
    await enterLocalMode(d);
    await see(d, 'Claude Code is not signed in');
    await s.part('no vault', () => s.shot('no-vault', { region: 'window' }));
    await createVaultShowing(d, vaultPath(d, ACME), { onDialog: () => s.shot('vault-create') });
    await waitForScreen(d, 'main');
    await s.part('empty vault', () => s.shot('empty-vault', { region: 'window' }));
    await lockVault(d);
    await s.part('locked', async () => {
      await s.shot('vault-locked', { region: 'window' });
      await pressCss(d, '[data-cv-vault-unlock]');
      await see(d, 'Unlock vault');
      await s.shot('vault-unlock');
      await typeInto(d, 'input[placeholder="Enter master password"]', `${VAULT_PASSWORD}-wrong`);
      await pressCss(d, '[data-dialog-content] form button[type=submit]');
      await until(d, () => document.querySelector('[data-dialog-content] [data-cv-error]') !== null, null, 'the password is wrong');
      await s.shot('vault-unlock-wrong');
      await closeDialog(d);
    });
    await s.part('opening', async () => {
      await startup(d, 'setOpening', { text: `Opening ${ACME}...`, cancellable: true });
      await see(d, `Opening ${ACME}`);
      await s.shot('vault-opening', { region: 'window' });
      await startup(d, 'setOpening', null);
    });
  },
});

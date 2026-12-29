// New entry: the type picker and the form of every type, then every page of a filled entry.

import { area } from '../area.mjs';
import { NARROW, WIDE, openAcme, sizeWindow } from '../stage.mjs';
import { closeDialog, emit, press, see, seeElement } from '../steps.mjs';

const DIALOG = '[data-dialog-content]';
/** [picture name, what the picker opens, the pages its form has after General] */
const FORMS = [
  ['ssh', { type: 'ssh' }, ['Credentials', 'Information']],
  ['rdp', { type: 'rdp' }, ['Credentials', 'Information', 'Display', 'Resources', 'Security', 'Gateway']],
  ['vnc', { type: 'vnc' }, ['Credentials']],
  ['web', { type: 'web' }, ['Credentials', 'Autofill', 'Security']],
  ['gateway', { type: 'credential', credentialType: 'rd_gateway' }, ['Server', 'Login']],
  ['document', { type: 'document' }, []],
  ['command', { type: 'command' }, ['Credentials', 'Command']],
  ['password', { type: 'credential', credentialType: 'generic' }, ['Credentials']],
  ['ssh-key', { type: 'credential', credentialType: 'ssh_key' }, ['Credentials']],
];

export default area({
  id: 'new-entry',
  title: 'New entry: the type picker, the form of every type and its pages, Edit entry, icon and color pickers',
  device: 'rnew',
  async run(s) {
    const { d } = s;
    const { ids } = await openAcme(d);
    await s.part('type picker', async () => {
      await emit(d, 'conduit:new-entry');
      await see(d, 'RD Gateway', { scope: DIALOG });
      await s.shot('new-entry-types');
      await closeDialog(d);
    });
    for (const [name, request, pages] of FORMS) {
      await s.part(name, async () => {
        await emit(d, 'conduit:new-entry', request);
        await seeElement(d, `${DIALOG} input`);
        await s.shot(`new-entry-${name}`);
        for (const page of pages) {
          await press(d, page, { scope: DIALOG });
          await s.shot(`new-entry-${name}-${page.toLowerCase()}`);
        }
        await closeDialog(d);
      });
    }
    await s.part('edit', async () => {
      await emit(d, 'conduit:edit-entry', ids.dc);
      await see(d, 'Edit RDP entry');
      await s.shot('edit-entry');
      await press(d, 'Default icon');
      await s.shot('edit-entry-icon-picker', { region: 'window' });
      await press(d, 'Default icon');
      await press(d, 'Default color');
      await s.shot('edit-entry-color-picker', { region: 'window' });
      await press(d, 'Default color');
      await closeDialog(d);
    });
    await s.part('narrow', async () => {
      await sizeWindow(d, NARROW);
      await emit(d, 'conduit:new-entry', { type: 'rdp' });
      await seeElement(d, `${DIALOG} input`);
      await s.shot('new-entry-narrow');
      await closeDialog(d);
      await sizeWindow(d, WIDE);
    });
  },
});

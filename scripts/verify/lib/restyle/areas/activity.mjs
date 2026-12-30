// Agent activity: the timeline, one action open, filters with no match, and nothing yet.

import { area } from '../area.mjs';
import { activityLog } from '../data.mjs';
import { openAcme } from '../stage.mjs';
import { answerCalls, closeTabs, openPage, press, pressCss, see, seeElement } from '../steps.mjs';
import { typeInto } from '../../ui.mjs';

const VIEW = '[data-cv-agent-activity]';
const NOTHING = { items: [], total: 0, hiddenLocked: 0 };

export default area({
  id: 'activity',
  title: 'Agent activity: the timeline, one action, no match, nothing yet',
  device: 'ract',
  async run(s) {
    const { d } = s;
    const { ids } = await openAcme(d);
    const log = activityLog(ids);
    const answer = (page) => answerCalls(d, { agent_activity_list: { ...log, page: { ...log.page, ...page } } });
    await s.part('nothing yet', async () => {
      await answer(NOTHING);
      await openPage(d, 'openAgentActivityView');
      await see(d, 'No agent activity yet');
      await s.shot('activity-none');
      await closeTabs(d);
    });
    await s.part('timeline', async () => {
      await answer({});
      await openPage(d, 'openAgentActivityView');
      await seeElement(d, '[data-cv-activity-row]');
      await s.shot('activity', { region: 'window' });
      await pressCss(d, '[data-cv-activity-row]');
      await seeElement(d, '[data-cv-activity-detail]');
      await s.shot('activity-detail', { region: 'content' });
      await press(d, 'Close details', { scope: '[data-cv-activity-detail]' });
    });
    await s.part('no match', async () => {
      await answer(NOTHING);
      await typeInto(d, `${VIEW} input`, 'printer');
      await see(d, 'No actions match these filters');
      await s.shot('activity-no-match');
    });
  },
});

// Memory on the owner's real Claude Code and Codex (opt-in real-providers suite): "remember that"
// saves a memory a new chat loads, "forget that" removes it, and a one-time task is not saved.

import { firstLoad, memoryView } from './memory-scenarios.mjs';
import { checkNoErrorNotes, chatState, CHAT, checkRealStarts, MODE, openRealChat, replyAnsweringOnce, send } from './real-provider-scenarios.mjs';
import { selectOption } from './ui-forms.mjs';

const REMEMBER = 'Remember that I like quokka facts in my examples.';
const ONE_TIME = 'Just this once, write the number 12 in binary. Reply with the binary number only.';
const RECALL = 'What do I like in my examples? Answer in a few words.';
const FORGET = 'Forget that.';
const NAMES = { claude: 'Claude', codex: 'Codex' };

const savedMemories = async (ctx, device) =>
  (await ctx.ui.invoke(device, 'memory_overview')).vaults.flatMap((v) => v.memories.map((m) => m.text));

async function latestChatId(ctx, device) {
  const [latest] = (await ctx.ui.invoke(device, 'chat_list')).chats;
  return latest.chatId;
}

async function newChatOn(ctx, device, program) {
  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="New chat"]`);
  if (program === 'codex') await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, `Chat with ${NAMES[program]}`);
  await selectOption(device, MODE, 'full_auto');
}

export async function realMemory(ctx, program, name) {
  const { device, file } = await openRealChat(ctx, name, program);
  await selectOption(device, MODE, 'full_auto');

  await send(ctx, device, REMEMBER);
  await replyAnsweringOnce(ctx, device, 1);
  const saved = await savedMemories(ctx, device);
  ctx.check(saved.length === 1 && /quokka/i.test(saved[0]), `"Remember that" saved one memory about quokka facts: ${JSON.stringify(saved)}`);
  ctx.step(`${NAMES[program]} saved the memory`);

  await send(ctx, device, ONE_TIME);
  await replyAnsweringOnce(ctx, device, 2);
  ctx.checkEqual(await savedMemories(ctx, device), saved, 'a one-time task saved nothing');
  ctx.step('a one-time task was not saved');

  await newChatOn(ctx, device, program);
  await send(ctx, device, RECALL);
  await replyAnsweringOnce(ctx, device, 1);
  const chatId = await latestChatId(ctx, device);
  ctx.checkEqual((await firstLoad(ctx, device, chatId))?.count, 1, 'a new chat got the memory with its first message');
  ctx.check((await memoryView(device)).loaded?.includes('1 memory loaded'), 'the new chat shows "1 memory loaded"');
  const recalled = (await chatState(device)).agent[0] ?? '';
  ctx.check(/quokka/i.test(recalled), `the agent answered from the memory: ${JSON.stringify(recalled.slice(0, 120))}`);
  ctx.step('a new chat loaded the memory and used it');

  await send(ctx, device, FORGET);
  await replyAnsweringOnce(ctx, device, 2);
  ctx.checkEqual(await savedMemories(ctx, device), [], '"Forget that" removed the memory');
  checkNoErrorNotes(ctx, await chatState(device));
  await checkRealStarts(ctx, device, program, file);
  await ctx.shot(device, `${program}-real-memory`);
  ctx.step('"Forget that" removed it');
}

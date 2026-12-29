// How a waiting question reads outside the window: in the tray menu and in a desktop notification.

import type { Question } from '../approval-queue.js';
import { visibleText } from '../visible-text.js';
import { chatTitleNow } from '../chats/chat-title-now.js';

const SUMMARY_MAX = 80;

function toolWords(tool: string): string {
  const words = tool.replace(/^kb_/, 'knowledge_').replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function oneLine(text: string): string {
  return visibleText(text.replace(/[\t\n\r ]+/g, ' ').trim());
}

function cut(text: string): string {
  const line = oneLine(text);
  return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX).trimEnd()}…` : line;
}

/** The question's action doesn't fit the tray's few words, so only part of it shows there. */
export function summaryShortened(question: Question): boolean {
  const { detail } = question;
  if (detail.type !== 'tool_call' || !detail.summary?.trim()) return false;
  return detail.summary_cut === true || oneLine(detail.summary).length > SUMMARY_MAX;
}

/** Who asks: the chat by its current name, or the agent outside any chat, its own name marked as its claim. */
export function askerOf(question: Question): string {
  if (question.chat) return chatTitleNow(question.chat.id, question.chat.name);
  if (!question.agent_name) return 'An external agent';
  const name = visibleText(question.agent_name);
  return question.self_declared ? `${name} (self-declared)` : name;
}

/** What the agent wants, in a few words, for example "Terminal execute on web-01: uptime". */
export function wantOf(question: Question): string {
  const { detail } = question;
  if (detail.type === 'reveal') {
    const owner = detail.owner_name ? ` on ${visibleText(detail.owner_name)}` : '';
    return `See the ${detail.secret_kind} ${visibleText(detail.target_name)}${owner}`;
  }
  if (detail.type === 'type_secret') return `Type a secret into ${visibleText(detail.destination.name)}`;
  const target = detail.target ? ` on ${visibleText(detail.target)}` : '';
  const summary = detail.summary?.trim() ? `: ${cut(detail.summary)}` : '';
  return `${toolWords(detail.tool)}${target}${summary}`;
}

/**
 * Allow once and Deny can be answered away from the chat; an always-ask question, or one whose action
 * shows only in part, must be read in full first.
 */
export function quickAnswers(question: Question): boolean {
  return question.kind === 'normal' && !summaryShortened(question) && question.choices.includes('once') && question.choices.includes('deny');
}

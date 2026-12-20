// @vitest-environment node
// The vectors a paired phone checks its approvals in the chat against: which row a waiting question
// opens on, and the words a folded row and a receipt show.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyChatEvents, newTranscript, type ChatEvent, type QuestionOutcome } from '../../chats/chat-events.js';
import { questionRow } from '../../chats/question-rows.js';
import { answerWords, phoneAnswerWords, receiptWords } from '../../chats/answer-words.js';

interface Vectors {
  rows: Array<{ about: string; events: ChatEvent[]; question: { toolCallId: string | null }; opens: string | null }>;
  answers: Array<{ outcome: QuestionOutcome; line: string; tone: string; note: string | null }>;
  receipts: Array<{ title: string; outcome: QuestionOutcome; head: string }>;
  phoneAnswers: Array<{ outcome: QuestionOutcome; hostName: string; ownLinkId: string; line: string; tone: string; note: string | null }>;
}

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, '../__vectors__/remote-approval-rows.json'), 'utf8')) as Vectors;

describe('approvals in the chat, as the phone vectors say', () => {
  it.each(vectors.rows)('$about', ({ events, question, opens }) => {
    expect(questionRow(applyChatEvents(newTranscript('claude'), events).messages, { tool_call_id: question.toolCallId })).toBe(opens);
  });

  it.each(vectors.answers)('words $outcome.choice by $outcome.by.via as "$line"', ({ outcome, line, tone, note }) => {
    expect(answerWords(outcome)).toEqual({ line, tone, note });
  });

  it.each(vectors.receipts)('words the receipt "$head"', ({ title, outcome, head }) => {
    expect(receiptWords(title, outcome)).toEqual({ head, who: answerWords(outcome) });
  });

  it.each(vectors.phoneAnswers)('words $outcome.choice by $outcome.by.via on the phone as "$line"', ({ outcome, hostName, ownLinkId, line, tone, note }) => {
    expect(phoneAnswerWords(outcome, { hostName, linkId: ownLinkId })).toEqual({ line, tone, note });
  });
});

import { describe, expect, it } from 'vitest';
import { cleanTitle, NAMED_TITLE_MAX } from '../chat-title.js';

describe("a small model's reply, as a chat title", () => {
  it('keeps a plain title as it came', () => {
    expect(cleanTitle('Backup failure on db-01')).toBe('Backup failure on db-01');
  });

  it('takes the first line only, with its spaces collapsed', () => {
    expect(cleanTitle('\n  Nginx   restart on web-01 \nHere is why I chose it.')).toBe('Nginx restart on web-01');
  });

  it('drops quotes, markdown and a "Title:" label around the title', () => {
    expect(cleanTitle('"Disk space on db-01"')).toBe('Disk space on db-01');
    expect(cleanTitle('“Disk space on db-01”')).toBe('Disk space on db-01');
    expect(cleanTitle('**Disk space on db-01**')).toBe('Disk space on db-01');
    expect(cleanTitle('# Disk space on db-01')).toBe('Disk space on db-01');
    expect(cleanTitle('`Disk space on db-01`')).toBe('Disk space on db-01');
    expect(cleanTitle('Title: Disk space on db-01')).toBe('Disk space on db-01');
    expect(cleanTitle('- Disk space on db-01')).toBe('Disk space on db-01');
  });

  it('keeps no closing punctuation, as titles taken from a sentence do', () => {
    expect(cleanTitle('Why is web-01 slow?')).toBe('Why is web-01 slow');
    expect(cleanTitle('"Restart nginx."')).toBe('Restart nginx');
  });

  it('keeps punctuation and quotes inside the title', () => {
    expect(cleanTitle("Fix db-01's cron, then web-01")).toBe("Fix db-01's cron, then web-01");
  });

  it(`cuts a long title on a word boundary at ${NAMED_TITLE_MAX} characters, with no dangling punctuation`, () => {
    const long = 'Investigate the intermittent replication lag between primary, and the two read replicas in staging';
    const title = cleanTitle(long) as string;
    expect(title.length).toBeLessThanOrEqual(NAMED_TITLE_MAX);
    expect(long.startsWith(title)).toBe(true);
    expect(long[title.length]).toBe(' ');
    expect(title).toBe('Investigate the intermittent replication lag between');
    expect(cleanTitle(`${'x'.repeat(NAMED_TITLE_MAX + 10)} tail`)).toBe('x'.repeat(NAMED_TITLE_MAX));
  });

  it('removes control characters a reply could hide in it', () => {
    expect(cleanTitle('Disk\u0007 space‮ on db-01')).toBe('Disk space on db-01');
  });

  it('refuses an empty reply or one that is only punctuation', () => {
    expect(cleanTitle('')).toBeNull();
    expect(cleanTitle('   \n  ')).toBeNull();
    expect(cleanTitle('"..."')).toBeNull();
    expect(cleanTitle('**')).toBeNull();
  });

  it('refuses a reply that turns the request down instead of naming the chat', () => {
    expect(cleanTitle("I'm sorry, but I can't help with that.")).toBeNull();
    expect(cleanTitle('I cannot create a title for this message')).toBeNull();
    expect(cleanTitle('Sorry, I am unable to do that')).toBeNull();
    expect(cleanTitle('As an AI language model, I')).toBeNull();
    expect(cleanTitle("I can't comply with that request")).toBeNull();
  });
});

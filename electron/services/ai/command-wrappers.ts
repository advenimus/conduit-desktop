/** Programs that run another command, and the words of their own that stand before it. */

/** What a wrapper such as sudo takes before the command it runs. */
export interface Wrapper {
  /** Options that take the next word as their value. Any other option is taken to stand alone. */
  readonly valued: ReadonlySet<string>;
  /** Words before the command that are not options, such as ssh's host. */
  readonly operands: number;
  /** Its options may start with `/`, and are read in lower case. */
  readonly windows: boolean;
  /** A quoted text may come first that is a title, not the command. */
  readonly titled?: true;
}

export const names = (list: string): string[] => list.split(' ').filter(Boolean);
export const wrapper = (valued = '', operands = 0): Wrapper => ({ valued: new Set(names(valued)), operands, windows: false });
const windowsWrapper = (valued = '', operands = 0): Wrapper => ({ ...wrapper(valued, operands), windows: true });

const SHELL = wrapper('-o -O --rcfile --init-file');
export const POWERSHELL = windowsWrapper(
  '-executionpolicy -ex -exec -execu -ep -windowstyle -w -version -inputformat -outputformat -workingdirectory -wd -configurationname',
);

export const UNIX_SHELLS: readonly string[] = names('sh bash zsh ksh dash ash');

/** Every shell the check knows, as it starts another command. */
export const SHELLS: ReadonlyMap<string, Wrapper> = new Map([
  ...[...UNIX_SHELLS, 'fish'].map((name) => [name, SHELL] as const),
  ...names('cmd %comspec%').map((name) => [name, windowsWrapper()] as const),
  ['powershell', POWERSHELL],
  ['pwsh', POWERSHELL],
]);

export const SHELL_NAMES: readonly string[] = [...SHELLS.keys()];

/** Words that run what is held in the variable after them, in every shell. */
export const CALLS: ReadonlySet<string> = new Set(names('. source eval iex invoke-expression'));

const SSH_VALUES = '-i -l -o -p -F -J -L -R -D -b -c -E -m -B -I -O -P -Q -S -W -w -e';

export const WRAPPERS: ReadonlyMap<string, Wrapper> = new Map([
  ...SHELLS,
  ...[...CALLS, ...names('nohup busybox trap')].map((name) => [name, wrapper()] as const),
  ['setsid', wrapper()],
  ['call', windowsWrapper()],
  ['start', { ...windowsWrapper('/d /node /affinity'), titled: true }],
  ['start-process', windowsWrapper()],
  ['sudo', wrapper('-u -g -p -h -C -D -R -T -U -r -t --user --group --chdir --prompt --host')],
  ['doas', wrapper('-u -C')],
  ['su', wrapper('-s -g -G -w', 1)],
  ['runuser', wrapper('-s -g -G -w', 1)],
  ['env', wrapper('-u -C --unset --chdir')],
  // `command -v x` only looks x up, so x is read as a value.
  ['command', wrapper('-v -V')],
  ['exec', wrapper('-a')],
  ['time', wrapper('-f -o --format --output')],
  ['nice', wrapper('-n --adjustment')],
  ['ionice', wrapper('-c -n --class --classdata')],
  ['timeout', wrapper('-k -s --kill-after --signal', 1)],
  ['watch', wrapper('-n --interval')],
  ['xargs', wrapper('-I -n -P -L -d -s -a -E -J -R -S')],
  ['chroot', wrapper('', 1)],
  ['nsenter', wrapper('-t -S -G --target')],
  ['stdbuf', wrapper('-i -o -e')],
  ['sshpass', wrapper('-f -d -p -P')],
  ['plink', wrapper('-i -l -P -pw -load -D -L -R -m', 1)],
  ['winrs', windowsWrapper()],
  ['runas', windowsWrapper()],
  ['ssh', wrapper(SSH_VALUES, 1)],
  [
    'systemd-run',
    wrapper('-u -p -H -M -E --on-active --on-boot --on-calendar --unit --property --uid --gid --setenv --slice --description --host --machine'),
  ],
  ['pkexec', wrapper('--user')],
  ['flock', wrapper('-w -E --timeout --wait --conflict-exit-code', 1)],
  ['parallel', wrapper('-a -I -j -L -N -n -S --jobs')],
  ['strace', wrapper('-a -b -e -E -I -o -O -p -P -s -S -u -U -X')],
  ['unshare', wrapper('-G -R -S -w')],
  ['wsl', wrapper('-d -u --distribution --user --cd')],
  ...names('psexec psexec64').map((name) => [name, windowsWrapper('-u -p -n -r -w -a')] as const),
  ['forfiles', windowsWrapper('/p /m /d')],
  ...names('exist defined errorlevel').map((name) => [name, wrapper('', 1)] as const),
]);

/** Runs a program in a project's own environment, after `run`. */
export const RUNS_IN_PROJECT: ReadonlySet<string> = new Set(names('uv poetry pipenv'));
export const RUN_IN_PROJECT = wrapper('--with --with-requirements --python -p --project --directory -C -P --extra --group --env-file --index');

/** What takes a container and then a command after its `exec`. */
export const IN_CONTAINER: ReadonlySet<string> = new Set(names('docker docker-compose podman kubectl oc lxc incus pct'));
export const EXEC_IN_CONTAINER = wrapper('-c -e -f -n -u -w --container --env --env-file --index --namespace --user --workdir', 1);

const GCLOUD_SSH = wrapper(
  `${SSH_VALUES} --zone --project --region --network --dest-group --container --worker --output-directory --ssh-flag --ssh-key-file --ssh-key-expiration --ssh-key-expire-after --strict-host-key-checking --account --configuration --format --verbosity --impersonate-service-account --billing-project`,
  1,
);
const FLY_VALUES = '-a -c -o -r -g -u -A -t --app --config --org --region --process-group --user --address --machine --container --timeout --access-token';
const FLY = new Map([
  ['ssh console', wrapper(FLY_VALUES)],
  ...names('machine machines m').map((name) => [`${name} exec`, wrapper(FLY_VALUES, 1)] as const),
]);
/** A cloud's own tools that send a command to a machine, by the last two words before the machine's own. */
export const TO_MACHINE: ReadonlyMap<string, ReadonlyMap<string, Wrapper>> = new Map([
  ['gcloud', new Map([['compute ssh', GCLOUD_SSH], ['tpu-vm ssh', GCLOUD_SSH]])],
  ['fly', FLY],
  ['flyctl', FLY],
  ['az', new Map([['run-command invoke', wrapper('-g -n -o --resource-group --name --command-id --instance-id --ids --subscription --output --query --parameters')]])],
  ['doctl', new Map([['compute ssh', wrapper('-c -o -t -u --config --output --access-token --api-url --context --ssh-user --ssh-port --ssh-key-path --ssh-retry-max', 1)]])],
  ['hcloud', new Map([['server ssh', wrapper(`${SSH_VALUES} -u --user --port`, 1)]])],
]);

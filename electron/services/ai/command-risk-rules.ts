/** The rules that make a command risky, as a table: a new rule is a new row. */

import { SHELL_NAMES, UNIX_SHELLS } from './command-wrappers.js';

/** The kinds of risk, the one that does the most harm first: a text with several is named by the first. */
export const RISK_KINDS = [
  'wipes_disk',
  'deletes_data',
  'destroys_infrastructure',
  'runs_hidden_code',
  'deletes_files',
  'cuts_access',
  'changes_users',
  'stops_service',
  'restarts',
  'unreadable',
] as const;

export type RiskKind = (typeof RISK_KINDS)[number];

const list = (text: string): readonly string[] => text.split(' ').filter(Boolean);

/** Names with no other common meaning: they count anywhere in the text, so sudo, sh -c, xargs and quotes hide nothing. */
export const ANYWHERE: Readonly<Partial<Record<RiskKind, readonly string[]>>> = {
  wipes_disk: list('mkfs mke2fs mkntfs newfs newfs_hfs newfs_apfs newfs_msdos newfs_exfat wipefs blkdiscard lvremove lvreduce vgremove pvremove format-volume clear-disk remove-partition remove-virtualdisk remove-storagepool remove-vhd'),
  deletes_data: list('dropdb flushall flushdb'),
  destroys_infrastructure: list('remove-vm'),
  deletes_files: list('rm rmdir shred remove-item remove-itemproperty clear-content'),
  cuts_access: list('disable-netadapter remove-netfirewallrule disable-netfirewallrule remove-netipaddress remove-netroute'),
  changes_users: list(
    'userdel deluser groupdel delgroup remove-aduser remove-adcomputer remove-adgroup remove-adgroupmember remove-adobject remove-adorganizationalunit remove-localuser remove-localgroup remove-localgroupmember remove-mguser remove-mggroup remove-msoluser remove-mailbox disable-mailbox disable-adaccount disable-localuser',
  ),
  stops_service: list('stop-service remove-service uninstall-windowsfeature remove-windowsfeature'),
  restarts: list('restart-computer stop-computer stop-vm restart-vm stop-azvm restart-azvm'),
};

/** PowerShell's verbs that take something away. Any command with one counts, as the kind here when `ANYWHERE` does not name it. */
export const KIND_BY_VERB: ReadonlyMap<string, RiskKind> = new Map([
  ['remove', 'destroys_infrastructure'],
  ['uninstall', 'stops_service'],
  ['disable', 'stops_service'],
  ['clear', 'deletes_files'],
]);
/** What these verbs may take away: it is part of the PowerShell session only. */
export const IN_SESSION: ReadonlySet<string> = new Set(list('variable alias module job pssession cimsession psdrive psbreakpoint host history dnsclientcache event typedata'));

/** A rule about one command. Every condition a row has must hold. */
export interface CommandRule {
  readonly kind: RiskKind;
  readonly programs: readonly string[];
  /** The program counts only where a command starts: its name has another common meaning. */
  readonly atStart?: true;
  /** The program's first words that are not options or their values, joined with `+`. */
  readonly subcommands?: readonly string[];
  /** At least one of these words, or one of the one-letter `flags`, comes later in the command. A word that ends in `=`, `:` or `-`, and a lone `+` or `:`, is the start of one. */
  readonly words?: readonly string[];
  /** The `words` count only outside quotes: a title or a text of this program may hold them. */
  readonly unquoted?: true;
  /** One-letter options, alone or in a bundle such as -uf. */
  readonly flags?: string;
  /** With one of these the command only looks, or does nothing. */
  readonly unless?: readonly string[];
  readonly unlessFlags?: string;
  /** Like `unless`, but only when it is the one option the program is given. */
  readonly unlessAlone?: readonly string[];
  /** The `words` count only after the program's first operand: `cp x /dev/sdb` writes to the disk, `cp /dev/sdb x` reads it. */
  readonly asTarget?: true;
}

/** PowerShell takes any short form of its options. */
const ENCODED_COMMAND = ['ec', ...Array.from('encodedcommand', (_, i) => 'encodedcommand'.slice(0, i + 1))].flatMap((name) => [`-${name}`, `/${name}`]);
const FLASH = list('flash: flash0: flash1: bootflash: nvram: disk0: disk1: slot0: harddisk: usbflash0:');
const TAKES_AWAY = list('delete destroy purge remove');
const DRY_RUN = list('--dry-run --dry-run=client --dry-run=server');
/** Every one of `ends` after every one of `starts`, as subcommands. */
const each = (starts: string, ends: string): readonly string[] => list(starts).flatMap((start) => list(ends).map((end) => `${start}+${end}`));
/** gcloud takes its commands also after a release track. */
const gcloud = (subcommands: readonly string[]): readonly string[] => ['', 'alpha+', 'beta+'].flatMap((track) => subcommands.map((subcommand) => track + subcommand));
const MANAGED_GROUP = 'compute+instance-groups+managed';
const FLY_STOPS = [...each('machine machines m', 'stop kill suspend restart'), ...each('apps app', 'restart suspend'), ...each('postgres pg', 'restart failover'), 'restart', 'suspend'];

export const COMMAND_RULES: readonly CommandRule[] = [
  { kind: 'wipes_disk', programs: ['dd'], words: ['of='], unless: ['of=/dev/null'] },
  { kind: 'wipes_disk', programs: list('fdisk gdisk'), atStart: true, unless: ['--list'], unlessFlags: 'l' },
  { kind: 'wipes_disk', programs: ['sfdisk'], atStart: true, unless: ['--list'], unlessFlags: 'l', unlessAlone: list('-d --dump') },
  { kind: 'wipes_disk', programs: ['sgdisk'], atStart: true, unlessAlone: list('-p --print') },
  { kind: 'wipes_disk', programs: ['cfdisk'], atStart: true },
  { kind: 'wipes_disk', programs: ['parted'], atStart: true, unless: list('print --list'), unlessFlags: 'l' },
  { kind: 'wipes_disk', programs: ['parted'], words: list('mklabel mkpart rm') },
  { kind: 'wipes_disk', programs: list('zfs zpool'), subcommands: list('destroy rollback') },
  { kind: 'wipes_disk', programs: ['nvme'], subcommands: list('format sanitize delete-ns') },
  { kind: 'wipes_disk', programs: ['hdparm'], words: list('--security-erase --security-erase-enhanced') },
  { kind: 'wipes_disk', programs: ['diskpart'], atStart: true },
  { kind: 'wipes_disk', programs: ['diskutil'], subcommands: list('erasedisk erasevolume partitiondisk secureerase zerodisk randomdisk apfs+deletecontainer apfs+deletevolume') },
  { kind: 'wipes_disk', programs: ['format'], atStart: true, words: ['<drive>', ...FLASH] },
  { kind: 'wipes_disk', programs: ['cryptsetup'], words: list('luksformat erase lukserase') },
  { kind: 'wipes_disk', programs: ['tee'], words: ['<device>'] },
  { kind: 'wipes_disk', programs: list('cp mv'), words: ['<device>'], asTarget: true },
  { kind: 'wipes_disk', programs: ['mdadm'], words: ['--zero-superblock'] },

  { kind: 'deletes_data', programs: ['mysqladmin'], words: ['drop'] },
  { kind: 'deletes_data', programs: list('sqlcmd invoke-sqlcmd'), words: ['delete'], unless: ['where'] },

  { kind: 'destroys_infrastructure', programs: list('terraform tofu terragrunt pulumi cdk vagrant'), subcommands: list('destroy run-all+destroy') },
  { kind: 'destroys_infrastructure', programs: list('terraform tofu terragrunt'), subcommands: ['apply'], words: list('-destroy -auto-approve --auto-approve') },
  { kind: 'destroys_infrastructure', programs: list('terraform tofu terragrunt'), subcommands: ['workspace+delete'] },
  {
    kind: 'destroys_infrastructure',
    programs: list(
      'gh glab doctl vercel wrangler eksctl kops minikube serverless sls helmfile influx rabbitmqadmin appcmd flyctl heroku hcloud linode-cli vultr-cli scw openstack oci ibmcloud rclone borg restic btrfs pm2 consul nomad argocd velero ceph multipass lxc incus',
    ),
    words: TAKES_AWAY,
    unquoted: true,
  },
  // Plain words too.
  { kind: 'destroys_infrastructure', programs: list('vault kind sam fly'), atStart: true, words: TAKES_AWAY, unquoted: true },
  { kind: 'destroys_infrastructure', programs: ['heroku'], words: list('apps:destroy addons:destroy pg:reset') },
  { kind: 'destroys_infrastructure', programs: ['aws'], words: list('terminate-instances delete- batch-delete-'), unless: DRY_RUN },
  { kind: 'destroys_infrastructure', programs: ['aws'], words: list('terminate-clusters terminate-job-flows terminate-environment terminate-workspaces terminate-workspaces-pool terminate-instance-in-auto-scaling-group terminate-provisioned-product terminate-recovery-instances rebuild-environment rebuild-workspaces schedule-key-deletion'), unless: DRY_RUN },
  { kind: 'deletes_data', programs: ['aws'], words: ['purge-queue'] },
  { kind: 'destroys_infrastructure', programs: ['gcloud'], subcommands: gcloud(each(MANAGED_GROUP, 'delete-instances recreate-instances rolling-action+replace')) },
  { kind: 'destroys_infrastructure', programs: ['gcloud'], subcommands: gcloud(list('secrets+versions+destroy kms+keys+versions+destroy')) },
  { kind: 'deletes_data', programs: ['gcloud'], subcommands: gcloud(list('sql+instances+restore-backup sql+backups+restore')) },
  { kind: 'destroys_infrastructure', programs: ['aws'], subcommands: ['s3+rb'] },
  { kind: 'destroys_infrastructure', programs: ['aws'], subcommands: ['s3+sync'], words: ['--delete'], unless: ['--dryrun'] },
  { kind: 'destroys_infrastructure', programs: ['pvesh'], subcommands: ['delete'] },
  { kind: 'destroys_infrastructure', programs: list('gcloud az'), words: ['delete'] },
  { kind: 'destroys_infrastructure', programs: ['az'], subcommands: [...list('vm+reimage vmss+reimage vmss+delete-instances'), ...each('storage+blob storage+file', 'delete-batch'), ...each('keyvault keyvault+key keyvault+secret keyvault+certificate appconfig cognitiveservices+account apim+deletedservice', 'purge')] },
  { kind: 'destroys_infrastructure', programs: ['doctl'], subcommands: each('compute+droplet-action compute+da', 'rebuild restore') },
  { kind: 'destroys_infrastructure', programs: ['hcloud'], subcommands: ['server+rebuild'] },
  { kind: 'destroys_infrastructure', programs: ['heroku'], subcommands: list('apps:delete addons:remove pipelines:destroy spaces:destroy') },
  { kind: 'deletes_data', programs: ['heroku'], subcommands: list('pg:backups:restore pg:copy') },
  { kind: 'destroys_infrastructure', programs: ['linode-cli'], subcommands: ['linodes+rebuild', ...each('lke', 'node-recycle pool-recycle cluster-nodes-recycle')] },
  { kind: 'destroys_infrastructure', programs: ['vultr-cli'], subcommands: each('instance bare-metal bm', 'reinstall') },
  { kind: 'deletes_data', programs: ['vultr-cli'], subcommands: ['instance+restore'] },
  { kind: 'destroys_infrastructure', programs: ['oci'], subcommands: [...each('compute+instance db+db-system db+autonomous-container-database', 'terminate')] },
  { kind: 'destroys_infrastructure', programs: ['scw'], subcommands: list('instance+server+terminate instance+server+stop-and-delete baremetal+server+install') },
  { kind: 'destroys_infrastructure', programs: ['openstack'], subcommands: ['server+rebuild'] },
  { kind: 'destroys_infrastructure', programs: ['ibmcloud'], subcommands: each('sl+vs sl+hardware', 'reload cancel') },
  { kind: 'destroys_infrastructure', programs: ['govc'], subcommands: list('vm.destroy vm.unregister object.destroy pool.destroy vapp.destroy datastore.rm disk.rm volume.rm snapshot.remove snapshot.revert') },
  { kind: 'destroys_infrastructure', programs: ['xe'], subcommands: list('vm-destroy vm-uninstall vdi-destroy vdi-forget sr-destroy sr-forget pool-eject snapshot-destroy snapshot-uninstall snapshot-revert') },
  { kind: 'destroys_infrastructure', programs: ['vboxmanage'], subcommands: ['unregistervm'], words: list('--delete --delete-all') },
  { kind: 'destroys_infrastructure', programs: ['vmrun'], subcommands: ['deletevm'] },
  { kind: 'destroys_infrastructure', programs: ['prlctl'], subcommands: ['delete'] },
  { kind: 'destroys_infrastructure', programs: ['virsh'], words: list('undefine destroy') },
  { kind: 'destroys_infrastructure', programs: list('qm pct'), subcommands: list('destroy rollback') },
  { kind: 'destroys_infrastructure', programs: ['vim-cmd'], subcommands: ['vmsvc/destroy'] },
  { kind: 'destroys_infrastructure', programs: ['git'], subcommands: ['push'], words: list('--force --force-with-lease --force-with-lease= + : --delete --mirror'), flags: 'fd' },
  { kind: 'destroys_infrastructure', programs: ['git'], subcommands: ['reset'], words: ['--hard'] },
  { kind: 'destroys_infrastructure', programs: ['git'], subcommands: ['branch'], words: ['--force'], flags: 'Df' },
  { kind: 'destroys_infrastructure', programs: ['git'], subcommands: list('stash+drop stash+clear') },
  { kind: 'destroys_infrastructure', programs: ['git'], subcommands: ['checkout'], words: list('-- . --force'), flags: 'f' },
  { kind: 'destroys_infrastructure', programs: ['git'], subcommands: ['switch'], words: list('--discard-changes --force'), flags: 'f' },
  { kind: 'destroys_infrastructure', programs: ['git'], subcommands: ['restore'], unless: ['--staged'], unlessFlags: 'S' },
  { kind: 'destroys_infrastructure', programs: ['git'], subcommands: ['restore'], words: ['--worktree'], flags: 'W' },

  { kind: 'runs_hidden_code', programs: list('powershell pwsh'), words: ENCODED_COMMAND },

  { kind: 'deletes_files', programs: list('del erase rd ri unlink'), atStart: true, unless: list('startup-config nvram:') },
  { kind: 'deletes_files', programs: list('rp clc'), atStart: true },
  { kind: 'deletes_files', programs: ['schtasks'], words: ['/delete'] },
  { kind: 'deletes_files', programs: ['find'], words: ['-delete'] },
  { kind: 'deletes_files', programs: ['git'], subcommands: ['clean'], unless: DRY_RUN, unlessFlags: 'n' },
  { kind: 'deletes_files', programs: ['rsync'], words: list('--delete --del --delete-before --delete-during --delete-delay --delete-after --delete-excluded'), unless: DRY_RUN, unlessFlags: 'n' },
  { kind: 'deletes_files', programs: ['robocopy'], words: list('/mir /purge'), unless: ['/l'] },
  { kind: 'deletes_files', programs: ['crontab'], flags: 'r' },
  { kind: 'deletes_files', programs: ['reg'], subcommands: ['delete'] },
  { kind: 'deletes_files', programs: list('vssadmin wmic wbadmin'), words: ['delete'] },
  { kind: 'deletes_files', programs: ['truncate'], words: list('--size --size= -s0'), flags: 's' },
  { kind: 'deletes_files', programs: ['delete'], atStart: true, words: FLASH },

  { kind: 'cuts_access', programs: list('iptables ip6tables'), words: ['--flush'], flags: 'F' },
  { kind: 'cuts_access', programs: list('iptables ip6tables'), subcommands: list('input+drop forward+drop output+drop'), words: ['--policy'], flags: 'P' },
  { kind: 'cuts_access', programs: ['firewall-cmd'], words: ['--panic-on'] },
  { kind: 'cuts_access', programs: ['ufw'], subcommands: list('disable reset') },
  { kind: 'cuts_access', programs: ['netsh'], subcommands: ['advfirewall+reset'] },
  { kind: 'cuts_access', programs: ['netsh'], subcommands: ['advfirewall+set'], words: ['off'] },
  { kind: 'cuts_access', programs: ['netsh'], subcommands: ['interface+set+interface'], words: list('disable disabled admin=disable admin=disabled') },
  { kind: 'cuts_access', programs: ['set-netfirewallprofile'], words: list('false $false -enabled:false -enabled:$false') },
  { kind: 'cuts_access', programs: ['ip'], subcommands: ['link+set'], words: ['down'] },
  { kind: 'cuts_access', programs: ['ip'], subcommands: list('link+delete link+del') },
  { kind: 'cuts_access', programs: ['ip'], subcommands: list('addr+flush address+flush a+flush') },
  { kind: 'cuts_access', programs: ['ifconfig'], words: ['down'] },
  { kind: 'cuts_access', programs: ['ifdown'], atStart: true },
  { kind: 'cuts_access', programs: ['nmcli'], subcommands: list('con+down con+delete connection+down connection+delete dev+down dev+disconnect device+down device+disconnect networking+off') },
  { kind: 'cuts_access', programs: ['nft'], subcommands: ['flush'] },
  { kind: 'cuts_access', programs: list('write wr'), atStart: true, subcommands: list('er erase') },
  { kind: 'cuts_access', programs: ['erase'], atStart: true, words: list('startup-config nvram:') },
  { kind: 'cuts_access', programs: ['request'], atStart: true, subcommands: ['system+zeroize'] },
  { kind: 'cuts_access', programs: ['clear'], atStart: true, subcommands: list('config+all configure+all') },
  { kind: 'cuts_access', programs: ['configure'], atStart: true, subcommands: ['replace'] },
  { kind: 'cuts_access', programs: ['load'], atStart: true, subcommands: ['factory-default'] },
  { kind: 'cuts_access', programs: ['shut'], atStart: true },
  { kind: 'cuts_access', programs: ['default'], atStart: true, subcommands: ['interface'] },
  { kind: 'cuts_access', programs: ['crypto'], atStart: true, subcommands: ['key+zeroize'] },
  { kind: 'cuts_access', programs: ['no'], atStart: true, subcommands: list('interface router vlan username') },
  { kind: 'cuts_access', programs: ['interface'], atStart: true, words: ['disable'] },
  { kind: 'cuts_access', programs: ['execute'], atStart: true, subcommands: list('factoryreset formatlogdisk') },
  { kind: 'cuts_access', programs: ['system'], atStart: true, subcommands: ['reset-configuration'] },
  { kind: 'cuts_access', programs: list('factoryreset factory-reset reset-configuration'), atStart: true },
  { kind: 'cuts_access', programs: ['reset'], atStart: true, subcommands: ['saved-configuration'] },

  { kind: 'changes_users', programs: ['net'], subcommands: list('user group localgroup'), words: list('/delete /del') },
  { kind: 'changes_users', programs: ['chmod'], words: list('777 0777 a+rwx ugo+rwx o+rwx a+w o+w') },
  { kind: 'changes_users', programs: ['icacls'], words: ['everyone:'] },
  { kind: 'changes_users', programs: ['chown'], words: list('/ /*') },
  { kind: 'changes_users', programs: ['passwd'], words: list('--lock --delete'), flags: 'ld' },
  { kind: 'changes_users', programs: ['user'], atStart: true, subcommands: ['remove'] },
  { kind: 'changes_users', programs: ['usermod'], words: ['--lock'], flags: 'L' },

  { kind: 'stops_service', programs: ['systemctl'], subcommands: list('stop disable mask kill') },
  { kind: 'stops_service', programs: ['service'], words: ['stop'] },
  { kind: 'stops_service', programs: ['set-service'], words: list('disabled stopped') },
  { kind: 'stops_service', programs: ['net'], subcommands: ['stop'] },
  { kind: 'stops_service', programs: ['net'], subcommands: ['share'], words: list('/delete /del') },
  { kind: 'stops_service', programs: ['spsv'], atStart: true },
  { kind: 'stops_service', programs: ['sc'], words: list('delete stop disabled start=disabled') },
  {
    kind: 'stops_service',
    programs: list('docker podman'),
    subcommands: list(
      'rm rmi stop kill container+rm container+remove container+stop container+kill container+prune volume+rm volume+remove volume+prune image+rm image+remove image+prune network+rm network+remove network+prune builder+prune service+rm stack+rm secret+rm config+rm context+rm system+prune compose+down compose+rm compose+stop compose+kill',
    ),
  },
  { kind: 'stops_service', programs: ['docker-compose'], subcommands: list('down rm stop kill') },
  { kind: 'stops_service', programs: list('kubectl oc'), subcommands: list('delete drain adm+drain'), unless: DRY_RUN },
  { kind: 'stops_service', programs: ['helm'], subcommands: list('uninstall delete') },
  { kind: 'stops_service', programs: list('apt apt-get yum dnf zypper'), subcommands: list('remove autoremove purge erase'), unless: ['--dry-run'], unlessFlags: 's' },
  { kind: 'stops_service', programs: ['dpkg'], words: list('--purge --remove'), flags: 'rP' },
  { kind: 'stops_service', programs: ['rpm'], words: ['--erase'], flags: 'e' },
  { kind: 'stops_service', programs: ['pacman'], words: ['--remove'], flags: 'R' },
  { kind: 'stops_service', programs: ['apk'], subcommands: ['del'] },
  { kind: 'stops_service', programs: ['snap'], subcommands: ['remove'] },
  { kind: 'stops_service', programs: list('winget choco'), subcommands: list('uninstall remove') },
  {
    kind: 'stops_service',
    programs: ['aws'],
    words: list('stop-instances stop-instance stop-db-instance stop-db-cluster stop-relational-database stop-notebook-instance stop-workspaces stop-workspaces-pool stop-task stop-cluster stop-server stop-fleet stop-graph stop-db-node stop-autonomous-database pause-cluster pause-service shutdown-gateway restart-app-server stop-application'),
    unless: DRY_RUN,
  },
  { kind: 'stops_service', programs: ['gcloud'], subcommands: gcloud(list('app+versions+stop dataproc+clusters+stop')) },
  { kind: 'stops_service', programs: ['az'], subcommands: [...each('aks aks+nodepool network+application-gateway', 'stop'), ...each('webapp functionapp logicapp container', 'stop restart'), ...each('containerapp+revision', 'restart deactivate'), 'webapp+deployment+slot+swap'] },
  { kind: 'stops_service', programs: ['heroku'], subcommands: list('ps:stop ps:kill dyno:stop dyno:kill stop kill ps:restart dyno:restart restart maintenance:on pg:killall') },
  { kind: 'stops_service', programs: ['doctl'], subcommands: each('apps app a', 'restart r') },
  { kind: 'stops_service', programs: ['flyctl'], subcommands: FLY_STOPS },
  { kind: 'stops_service', programs: ['fly'], atStart: true, subcommands: FLY_STOPS },
  { kind: 'stops_service', programs: ['linode-cli'], subcommands: each('databases', 'mysql-suspend postgresql-suspend valkey-suspend') },
  { kind: 'stops_service', programs: ['govc'], subcommands: ['guest.kill'] },
  { kind: 'stops_service', programs: list('lxc incus multipass'), subcommands: list('stop restart suspend pause') },
  { kind: 'stops_service', programs: list('qm pct'), subcommands: list('stop shutdown reboot reset') },
  { kind: 'stops_service', programs: ['launchctl'], subcommands: list('unload bootout') },
  { kind: 'stops_service', programs: list('killall pkill'), unless: ['-0'] },
  { kind: 'stops_service', programs: ['taskkill'], words: list('/f -f') },
  { kind: 'stops_service', programs: list('stop-process spps'), words: ['-force'] },
  { kind: 'stops_service', programs: ['kill'], words: list('-9 -kill -sigkill kill sigkill') },
  { kind: 'stops_service', programs: ['kill'], subcommands: ['9'], words: list('-s -n --signal') },
  { kind: 'stops_service', programs: ['diagnose'], subcommands: ['sys+kill+9'] },
  { kind: 'stops_service', programs: ['redis-cli'], subcommands: ['shutdown'] },

  { kind: 'restarts', programs: list('reboot halt poweroff'), atStart: true },
  { kind: 'restarts', programs: ['shutdown'], atStart: true, unlessAlone: list('-c /a') },
  { kind: 'restarts', programs: list('reload rel relo reloa'), atStart: true, unless: ['cancel'] },
  { kind: 'restarts', programs: list('wmic invoke-cimmethod invoke-wmimethod'), words: list('reboot shutdown win32shutdown') },
  {
    kind: 'restarts',
    programs: ['aws'],
    words: list('reboot-instances reboot-instance reboot-db-instance reboot-db-cluster reboot-relational-database reboot-cache-cluster reboot-cluster reboot-broker reboot-replication-instance reboot-workspaces reboot-node reboot-db-node reboot-db-shard-group reboot-autonomous-database failover-db-cluster'),
    unless: DRY_RUN,
  },
  {
    kind: 'restarts',
    programs: ['gcloud'],
    subcommands: gcloud([
      ...each('compute+instances', 'stop reset suspend'),
      ...each(MANAGED_GROUP, 'stop-instances suspend-instances rolling-action+restart'),
      ...each('sql+instances alloydb+instances', 'restart failover'),
      ...each('workbench+instances', 'stop reset'),
      ...list('redis+instances+failover compute+tpus+tpu-vm+stop workstations+stop'),
    ]),
  },
  { kind: 'restarts', programs: ['az'], subcommands: [...each('vm vmss', 'deallocate stop restart simulate-eviction'), ...each('postgres+flexible-server mysql+flexible-server', 'stop restart'), ...list('vm+redeploy vm+host+restart redis+force-reboot sql+mi+stop sql+mi+failover')] },
  { kind: 'restarts', programs: ['doctl'], subcommands: each('compute+droplet-action compute+da', 'reboot shutdown power-off power-cycle') },
  { kind: 'restarts', programs: ['hcloud'], subcommands: each('server', 'shutdown poweroff reboot reset') },
  { kind: 'restarts', programs: ['linode-cli'], subcommands: each('linodes', 'shutdown reboot rescue') },
  { kind: 'restarts', programs: ['vultr-cli'], subcommands: [...each('instance', 'stop restart'), ...each('bare-metal bm', 'halt h reboot r')] },
  { kind: 'restarts', programs: ['oci'], subcommands: ['compute+instance+action'], words: list('stop softstop reset softreset rebootmigrate diagnosticreboot').flatMap((action) => [action, `--action=${action}`]) },
  { kind: 'restarts', programs: ['oci'], subcommands: [...each('db+node', 'stop reset soft-reset force-stop force-reset'), ...each('db+autonomous-database mysql+db-system', 'stop restart'), ...list('db+autonomous-container-database+restart db+pluggable-database+stop')] },
  { kind: 'restarts', programs: ['ibmcloud'], subcommands: [...each('is', 'instance-stop instance-reboot instance-reinitialize bare-metal-server-stop bare-metal-server-restart'), ...each('sl+vs sl+hardware', 'power-off power-cycle reboot pause rescue')] },
  { kind: 'restarts', programs: ['scw'], subcommands: each('instance+server baremetal+server', 'stop reboot standby') },
  { kind: 'restarts', programs: ['scw'], subcommands: ['instance+server+action'], words: list('action=poweroff action=stop_in_place action=reboot action=terminate') },
  { kind: 'restarts', programs: ['openstack'], subcommands: each('server', 'stop reboot suspend pause shelve rescue') },
  { kind: 'restarts', programs: ['govc'], subcommands: list('vm.power vapp.power'), words: list('-off -off=true -r -reset -s -standby -suspend') },
  { kind: 'restarts', programs: ['govc'], subcommands: list('host.shutdown vcsa.shutdown.poweroff vcsa.shutdown.reboot') },
  { kind: 'restarts', programs: ['xe'], subcommands: list('vm-shutdown vm-reboot vm-suspend vm-pause vm-reset-powerstate host-shutdown host-reboot') },
  { kind: 'restarts', programs: ['vboxmanage'], subcommands: ['controlvm'], words: list('poweroff reset reboot shutdown acpipowerbutton acpisleepbutton savestate pause') },
  { kind: 'restarts', programs: ['vmrun'], subcommands: list('stop reset suspend pause') },
  { kind: 'restarts', programs: ['prlctl'], subcommands: list('stop reset restart suspend pause') },
  { kind: 'restarts', programs: ['virsh'], subcommands: list('shutdown reboot reset') },
  { kind: 'restarts', programs: ['vim-cmd'], subcommands: list('vmsvc/power.off vmsvc/power.reset vmsvc/power.reboot vmsvc/power.shutdown') },
  { kind: 'restarts', programs: ['ipmitool'], subcommands: list('power+off power+cycle power+reset power+soft chassis+power+off chassis+power+cycle chassis+power+reset chassis+power+soft') },
  { kind: 'restarts', programs: ['esxcli'], subcommands: ['system+shutdown'] },
  { kind: 'restarts', programs: ['iisreset'], unless: ['/status'] },
  { kind: 'restarts', programs: list('init telinit'), atStart: true, subcommands: list('0 6') },
  { kind: 'restarts', programs: ['systemctl'], subcommands: list('reboot poweroff halt isolate') },
  { kind: 'restarts', programs: ['request'], atStart: true, subcommands: list('system+reboot system+halt system+power-off vmhost+reboot vmhost+halt vmhost+power-off restart+system shutdown+system') },
  { kind: 'restarts', programs: list('execute system'), atStart: true, subcommands: list('reboot shutdown') },

  { kind: 'unreadable', programs: ['fc'], atStart: true, flags: 'se', unlessFlags: 'l' },
  { kind: 'unreadable', programs: list('invoke-history ihy'), atStart: true },
];

/** A device that holds no data. Every other one may be a disk: volumes have names of their own (`/dev/vg0/data`). */
const HOLDS_NO_DATA = String.raw`(?:(?:null|zero|full|u?random|std(?:in|out|err)|console|log|kmsg|ptmx|pts|fd|shm|tcp|udp|(?:usb\/)?lp\d+|serial\/by-(?:id|path)|rfcomm\d+|i2c-\d+|dsp\d*|clipboard)(?![\w-])|tty|cu\.)`;
const IN_PATH = String.raw`[^\s"'<>|;&]`;
/** The path of a disk, also one that gets there by `..`. */
const DISK = String.raw`(?:\/${IN_PATH}*\/\.\.)?\/+dev\/(?:(?!${HOLDS_NO_DATA})[^\s"']|${IN_PATH}*\/\.\.\/)`;
export const DISK_PATH = new RegExp(`^${DISK}`);

/** Risks a word list cannot tell: database statements, method calls, a write straight onto a device and a service's own script. */
export const TEXT_RULES: readonly { readonly kind: RiskKind; readonly pattern: RegExp }[] = [
  { kind: 'wipes_disk', pattern: new RegExp(`>[|&]?[ \\t]*["']?${DISK}`, 'g') },
  { kind: 'deletes_data', pattern: /\bdrop\s+(?:table|database|schema|column|partition)\b/gi },
  { kind: 'deletes_data', pattern: /(?:^|[;"'(])[ \t]*drop\s+(?:materialized\s+view|view|index|function|procedure|trigger|sequence|keyspace|collection)\b/gim },
  { kind: 'deletes_data', pattern: /^\s*delete\s+(?:dbo\.)?(?:\w+|\[\w+\])\s*;\s*$/gi },
  { kind: 'deletes_data', pattern: /\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?[\w.`"[\]]+\s+drop\s+(?!(?:constraint|index|key|foreign|primary|check|default)\b)/gi },
  { kind: 'deletes_data', pattern: /\.drop\(\s*\)/g },
  { kind: 'deletes_data', pattern: /\btruncate\s+table\b|(?:^|[;"'])[ \t]*truncate[ \t]+[\w"`[]/gim },
  { kind: 'deletes_data', pattern: /\bdropDatabase\b/gi },
  { kind: 'deletes_data', pattern: /\.(?:deleteMany|remove)\(\s*\{\s*\}/g },
  { kind: 'deletes_files', pattern: /\bio\.(?:file|directory)\]::delete\(/gi },
  // Network gear. A word must follow what is deleted, so `delete node;` in a program's code does not count.
  { kind: 'cuts_access', pattern: /^[ \t]*delete[ \t]+(?:interfaces|protocols|routing-options|policy-options|routing-instances|vlans)[ \t]+[\w-]/gim },
  { kind: 'cuts_access', pattern: /^[ \t]*config[ \t]+(?:system|firewall|router|vpn|user)\b[^\n]*\n(?:[^\n]{0,80}\n){0,8}?[ \t]*(?:purge|delete[ \t]+\S+)[ \t\r]*$/gim },
  { kind: 'cuts_access', pattern: /(?:^|;)[ \t]*\/(?:ip|ipv6|interface|routing|system|ppp)\b[\w/ -]*[/ ](?:remove|disable)[ \t]+\S/gim },
  { kind: 'restarts', pattern: /(?:>|\btee)[ \t]*\/proc\/sysrq-trigger\b/g },
  { kind: 'restarts', pattern: /\)\.(?:reboot|win32shutdown)\(/gi },
  // These put what goes in front: `lke cluster-delete`, `is volume-delete`.
  { kind: 'destroys_infrastructure', pattern: /\b(?:linode-cli[ \t]+[a-z-]+|ibmcloud[ \t]+is)[ \t]+[a-z-]+-delete\b/g },
  // Proxmox names the action in a path, not in a word of its own.
  { kind: 'stops_service', pattern: /\bpvesh[ \t]+create[ \t]+["']?\/nodes\/[\w./-]+\/status\/(?:stop|shutdown|reset|reboot|suspend)\b/g },
  { kind: 'restarts', pattern: /\bpvesh[ \t]+create[ \t]+["']?\/nodes\/[\w.-]+\/status["']?[ \t]+--?command[ \t=]+["']?(?:reboot|shutdown)\b/g },
  { kind: 'stops_service', pattern: /\/init\.d\/[\w.-]+[ \t]+stop\b/g },
  { kind: 'changes_users', pattern: /\bdrop\s+(?:user|role|login)\b/gi },
];

/** Programs that hand on code nobody has read: they download it, or turn hidden text into it. */
export const DOWNLOADERS: ReadonlySet<string> = new Set(list('curl wget iwr irm invoke-webrequest invoke-restmethod'));
export const DOWNLOAD_CALL = /(?:downloadstring|frombase64string)$/i;
export const DECODERS: readonly { readonly program: string; readonly words: readonly string[]; readonly flags: string }[] = [
  { program: 'base64', words: ['--decode'], flags: 'dD' },
  { program: 'openssl', words: [], flags: 'd' },
  { program: 'xxd', words: [], flags: 'r' },
];

/** Programs that run the text piped into them, when they stand last: `ssh web-01` does, `ssh web-01 cat` does not. The second list does so only when given no script of its own. */
export const RUNS_INPUT: ReadonlySet<string> = new Set([...SHELL_NAMES, ...list('iex invoke-expression at batch crontab ssh')]);
export const RUNS_INPUT_ALONE: ReadonlySet<string> = new Set(list('python python3 perl ruby node php'));
/** Programs that run what brackets after them give back, or the file given to them. */
export const RUNS_TEXT: ReadonlySet<string> = new Set(list('iex invoke-expression [scriptblock]::create'));
export const RUNS_FILE: ReadonlySet<string> = new Set([...UNIX_SHELLS, ...RUNS_INPUT_ALONE, 'source', '.']);

// The light, repeated work agents do during a soak, as tasks with their own period. Each run records
// {task, ok, ms, detail}; a task fails when a tool errors, times out, or returns something wrong
// (a page that stopped counting, an empty screenshot, a command whose output never came back).

const MIN_IMAGE_BYTES = 1_000;

function imageBytes(res) {
  if (res.images.length > 0) return res.images[0].bytes;
  const b64 = res.data?.image;
  return typeof b64 === 'string' ? Buffer.from(b64, 'base64').length : 0;
}

function expectOk(res, what) {
  if (res.isError) throw new Error(`${what}: ${res.text.slice(0, 200)}`);
  return res;
}

function counterOf(res) {
  const raw = res.data?.content ?? res.text;
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n)) throw new Error(`the page counter is not a number: ${String(raw).slice(0, 80)}`);
  return n;
}

/**
 * `s` holds the sessions: {agent, webA, webB, pages, vncId, vnc, shellId, sshEntryId, ssh, chat}.
 * Returns [{name, everyS, run(i) -> detail string}].
 */
export function soakTasks(s) {
  let lastCount = null;
  let lastCountAt = null;
  let vncKeys = 0;
  const tasks = [
    {
      name: 'web read',
      everyS: 30,
      async run() {
        const n = counterOf(expectOk(await s.agent.call('website_read_content', { connection_id: s.webA, selector: '#n', format: 'text' }), 'read'));
        const now = Date.now();
        const prev = lastCount;
        const rate = prev === null ? null : (n - prev) / ((now - lastCountAt) / 1000);
        lastCount = n;
        lastCountAt = now;
        if (prev !== null && n <= prev) throw new Error(`the page stopped counting (${prev} then ${n})`);
        return `count ${n}${rate === null ? '' : `, ${rate.toFixed(1)}/s`}`;
      },
    },
    {
      name: 'web screenshot',
      everyS: 30,
      async run() {
        const bytes = imageBytes(expectOk(await s.agent.call('website_screenshot', { connection_id: s.webA }), 'screenshot'));
        if (bytes < MIN_IMAGE_BYTES) throw new Error(`screenshot of ${bytes} bytes`);
        return `${bytes} bytes`;
      },
    },
    {
      name: 'web navigate',
      everyS: 300,
      async run(i) {
        expectOk(await s.agent.call('website_navigate', { connection_id: s.webB, url: `${s.pages.b}?visit=${i}` }), 'navigate');
        await new Promise((r) => setTimeout(r, 1_000));
        const n = counterOf(expectOk(await s.agent.call('website_read_content', { connection_id: s.webB, selector: '#n', format: 'text' }), 'read after navigate'));
        if (n <= 0) throw new Error('the new page did not start counting');
        return `visit ${i}, count ${n}`;
      },
    },
    {
      name: 'entries',
      everyS: 60,
      async run() {
        const res = expectOk(await s.agent.call('entry_list', {}), 'entry_list');
        return `${res.text.length} chars`;
      },
    },
    {
      name: 'shell',
      everyS: 60,
      async run(i) {
        const marker = `soak-${i}-${Date.now() % 100000}`;
        const res = expectOk(await s.agent.call('terminal_execute', { connection_id: s.shellId, command: `echo ${marker}` }), 'terminal_execute');
        if (!res.text.includes(marker)) throw new Error(`no ${marker} in the output: ${res.text.slice(0, 120)}`);
        return 'echo came back';
      },
    },
    {
      name: 'ssh open-type-close',
      everyS: 300,
      async run(i) {
        const opened = expectOk(await s.agent.call('connection_open_entry', { entry_id: s.sshEntryId }), 'open ssh');
        const id = opened.data?.id ?? opened.data?.session_id;
        if (!id) throw new Error(`no session id: ${opened.text.slice(0, 120)}`);
        const marker = `ssh-soak-${i}`;
        try {
          expectOk(await s.agent.call('terminal_send_keys', { connection_id: id, keys: `${marker}\r` }), 'send keys');
          const deadline = Date.now() + 15_000;
          while (!s.ssh.received().includes(marker)) {
            if (Date.now() > deadline) throw new Error(`${marker} never reached the SSH server`);
            await new Promise((r) => setTimeout(r, 250));
          }
        } finally {
          await s.agent.call('connection_close', { connection_id: id }).catch(() => null);
        }
        return 'typed and closed';
      },
    },
  ];
  if (s.vncId) {
    tasks.push(
      {
        name: 'vnc screenshot',
        everyS: 30,
        async run() {
          const bytes = imageBytes(expectOk(await s.agent.call('vnc_screenshot', { connection_id: s.vncId }), 'vnc_screenshot'));
          if (bytes < MIN_IMAGE_BYTES) throw new Error(`screenshot of ${bytes} bytes`);
          return `${bytes} bytes`;
        },
      },
      {
        name: 'vnc input',
        everyS: 60,
        async run() {
          expectOk(await s.agent.call('vnc_type', { connection_id: s.vncId, text: 's' }), 'vnc_type');
          expectOk(await s.agent.call('vnc_click', { connection_id: s.vncId, x: 400, y: 300 }), 'vnc_click');
          return 'typed and clicked';
        },
      },
      {
        name: 'vnc input arrives',
        everyS: 300,
        async run() {
          const { keys } = await s.vnc.input();
          if (keys.length <= vncKeys) throw new Error(`the VNC desktop got no new keys (${keys.length})`);
          vncKeys = keys.length;
          return `${keys.length} keys on the desktop`;
        },
      },
    );
  }
  if (s.chat) {
    const calls = [
      ['entry_list', {}],
      ['website_read_content', { connection_id: s.webA, selector: '#n', format: 'text' }],
      ['connection_list', {}],
    ];
    tasks.push({
      name: 'chat tool call',
      everyS: 120,
      async run(i) {
        const [tool, args] = calls[i % calls.length];
        const result = await s.chat.call(tool, args);
        if (result.isError) throw new Error(`${tool}: ${String(result.text).slice(0, 200)}`);
        return tool;
      },
    });
  }
  return tasks;
}

/** Runs the tasks until `endAt` (or until `stopped()`), each on its own period, one at a time; `record` gets every result. */
export async function runTasks(tasks, { endAt, record, tickMs = 2_000, onTick = () => {}, stopped = () => false }) {
  const start = Date.now();
  const next = new Map(tasks.map((t, k) => [t.name, start + k * 1_500]));
  const count = new Map(tasks.map((t) => [t.name, 0]));
  while (Date.now() < endAt && !stopped()) {
    for (const task of tasks) {
      if (Date.now() < next.get(task.name) || Date.now() >= endAt || stopped()) continue;
      const i = count.get(task.name) + 1;
      count.set(task.name, i);
      const began = Date.now();
      try {
        const detail = await task.run(i);
        record({ task: task.name, ok: true, ms: Date.now() - began, detail });
      } catch (err) {
        record({ task: task.name, ok: false, ms: Date.now() - began, detail: String(err?.message ?? err).slice(0, 300) });
      }
      next.set(task.name, Math.max(next.get(task.name) + task.everyS * 1_000, Date.now() + 1_000));
    }
    await onTick();
    await new Promise((r) => setTimeout(r, tickMs));
  }
}

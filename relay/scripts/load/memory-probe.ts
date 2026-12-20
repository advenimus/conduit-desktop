// Preloaded into the relay process by the load script so memory is read from inside it.
const forceGc = (globalThis as { gc?: () => void }).gc;

const every = Number(process.env.LOAD_GC_PROBE_SECONDS ?? 0) * 1000;
let heapAfterGc: number | null = null;
let lastGcAt = Date.now();

setInterval(() => {
  if (every > 0 && forceGc && Date.now() - lastGcAt >= every) {
    forceGc();
    heapAfterGc = process.memoryUsage().heapUsed;
    lastGcAt = Date.now();
  }
  const m = process.memoryUsage();
  const cpu = process.cpuUsage();
  process.send?.({
    type: 'memory',
    rss: m.rss,
    heapUsed: m.heapUsed,
    heapTotal: m.heapTotal,
    external: m.external,
    arrayBuffers: m.arrayBuffers,
    heapAfterGc,
    cpuMs: (cpu.user + cpu.system) / 1000,
    handles: (process as unknown as { getActiveResourcesInfo(): string[] }).getActiveResourcesInfo().length,
  });
}, 1000).unref();

process.on('disconnect', () => process.exit(0));

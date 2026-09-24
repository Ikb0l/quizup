#!/usr/bin/env node
// Stops ONLY the disposable capacity server before the host/container exhausts
// memory. A watchdog stop is a FAILED load stage, never a successful capacity run.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
if (!process.argv.includes('--run')) throw Error('Explicit --run required');
const output = path.resolve(process.env.CAPACITY_WATCHDOG_REPORT || 'logs/capacity/watchdog.json');
const rssLimitMiB = Number(process.env.CAPACITY_WATCHDOG_RSS_MIB || 4750);
const durationSeconds = Number(process.env.CAPACITY_WATCHDOG_SECONDS || 1800);
if (!(rssLimitMiB >= 512 && rssLimitMiB <= 10000 && durationSeconds > 0 && durationSeconds <= 7200)) throw Error('Invalid bounded watchdog configuration');
let stopping = false;
const serverPid = Number(execFileSync('docker', ['inspect', '-f', '{{.State.Pid}}',
  'beneficial-knowledge-capacity-nakama'], { encoding: 'utf8' }).trim());
if (!(serverPid > 0)) throw Error('Capacity server must be running before the watchdog starts');
process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const deadline = Date.now() + durationSeconds * 1000;
  let peakRssBytes = 0;
  while (!stopping && Date.now() < deadline) {
    let rssBytes = 0;
    try {
      // Read the actual process, avoiding the metrics endpoint's reporting lag
      // while a burst of new match VMs allocates memory.
      const match = fs.readFileSync(`/proc/${serverPid}/status`, 'utf8')
        .match(/^VmRSS:\s+(\d+)\s+kB$/m);
      rssBytes = match ? Number(match[1]) * 1024 : 0;
    } catch { break; /* The exact lab process exited; never follow a replacement. */ }
    const available = fs.readFileSync('/proc/meminfo', 'utf8').match(/^MemAvailable:\s+(\d+)\s+kB$/m);
    const availableBytes = available ? Number(available[1]) * 1024 : Infinity;
    peakRssBytes = Math.max(peakRssBytes, rssBytes);
    if (rssBytes > rssLimitMiB * 1024 * 1024 || availableBytes < 512 * 1024 * 1024) {
      const report = { status: 'aborted_resource_limit', at: new Date().toISOString(), rssBytes,
        peakRssBytes, rssLimitMiB, hostAvailableBytes: availableBytes,
        action: 'stop beneficial-knowledge-capacity-nakama only' };
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
      execFileSync('docker', ['stop', '--time', '1', 'beneficial-knowledge-capacity-nakama'], { stdio: 'inherit' });
      console.log(JSON.stringify(report));
      return;
    }
    await wait(500);
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify({ status: 'no_resource_abort', peakRssBytes, rssLimitMiB }, null, 2) + '\n');
})().catch(error => { console.error(error.message); process.exitCode = 1; });

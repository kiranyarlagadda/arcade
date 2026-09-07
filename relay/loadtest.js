// Load test: eight fake clients in one room at 20 Hz for thirty seconds.
//
// It starts its own relay as a child process on a free port so the numbers are
// the relay's alone, drives the clients, polls /health for RSS and CPU, and
// prints a table at the end. The payload is the size codec.packState produces
// for a player plus three bots, which is the worst case a host sends.
//
//   node loadtest.js
//   CLIENTS=8 SECONDS=30 HZ=20 node loadtest.js
//
// Nothing here is imported by the relay itself. It is a script, not a module.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const CLIENTS = Number(process.env.CLIENTS ?? 8);
const SECONDS = Number(process.env.SECONDS ?? 30);
const HZ = Number(process.env.HZ ?? 20);
const PORT = Number(process.env.PORT ?? 18787);
const ROOM = process.env.ROOM ?? 'open';

// Header 4 (relay envelope) + 5 (codec header) + 4 actors at 21 bytes.
const PAYLOAD_BYTES = 5 + 4 * 21;

function makeFrame(seq) {
  const frame = Buffer.alloc(4 + PAYLOAD_BYTES);
  frame[0] = 0x01; // TO_ALL
  frame[1] = 0x01; // channel: state
  frame.writeUInt16LE(0, 2);
  frame[4] = 0xb1; // codec magic
  frame[5] = 1; // codec version
  frame[6] = 4; // four actors
  frame.writeUInt16LE(seq & 0xffff, 7);
  return frame;
}

async function health() {
  const res = await fetch(`http://127.0.0.1:${PORT}/health`);
  return res.json();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fmtBytes(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

async function main() {
  console.log(`starting relay on 127.0.0.1:${PORT}`);
  const child = spawn(process.execPath, [path.join(HERE, 'server.js')], {
    env: { ...process.env, RELAY_HOST: '127.0.0.1', RELAY_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  child.stdout.on('data', (chunk) => {
    for (const line of chunk.toString().trim().split('\n')) {
      const parsed = JSON.parse(line);
      if (parsed.ev === 'cap' || parsed.ev === 'reject') console.log(`  relay ${line}`);
    }
  });

  // Wait for the port to answer.
  for (let i = 0; i < 100; i++) {
    try {
      await health();
      break;
    } catch {
      await sleep(50);
    }
  }

  const baseline = await health();
  console.log(`relay up, baseline rss ${fmtBytes(baseline.rss)}`);

  const clients = [];
  for (let i = 0; i < CLIENTS; i++) {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/room/${ROOM}`);
    ws.binaryType = 'nodebuffer';
    const state = { ws, sent: 0, sentBytes: 0, received: 0, receivedBytes: 0, closed: null };
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      state.received++;
      state.receivedBytes += data.length;
    });
    ws.on('close', (code, reason) => {
      state.closed = `${code} ${reason.toString()}`;
    });
    ws.on('error', (err) => {
      state.closed = String(err.message);
    });
    await once(ws, 'open');
    clients.push(state);
  }
  console.log(`${clients.length} clients joined room "${ROOM}", sending ${PAYLOAD_BYTES} byte payloads at ${HZ} Hz for ${SECONDS}s`);

  const samples = [];
  let previous = await health();
  let previousAt = Date.now();

  const started = Date.now();
  const interval = 1000 / HZ;
  let seq = 0;
  const sampler = setInterval(async () => {
    try {
      const now = await health();
      const at = Date.now();
      const cpuMicros = (now.cpuUserMicros + now.cpuSystemMicros) - (previous.cpuUserMicros + previous.cpuSystemMicros);
      samples.push({
        atSeconds: Math.round((at - started) / 1000),
        rss: now.rss,
        cpuPercent: (cpuMicros / 1000 / (at - previousAt)) * 100,
        connections: now.connections,
        rooms: now.rooms,
      });
      previous = now;
      previousAt = at;
    } catch {
      // The relay is busy answering sockets. Skip the sample.
    }
  }, 1000);

  while (Date.now() - started < SECONDS * 1000) {
    const tickStart = Date.now();
    const frame = makeFrame(seq++);
    for (const c of clients) {
      if (c.ws.readyState !== WebSocket.OPEN) continue;
      c.ws.send(frame, { binary: true });
      c.sent++;
      c.sentBytes += frame.length;
    }
    const spent = Date.now() - tickStart;
    await sleep(Math.max(0, interval - spent));
  }

  clearInterval(sampler);
  const elapsed = (Date.now() - started) / 1000;
  const final = await health();

  const totalSent = clients.reduce((n, c) => n + c.sent, 0);
  const totalSentBytes = clients.reduce((n, c) => n + c.sentBytes, 0);
  const totalReceived = clients.reduce((n, c) => n + c.received, 0);
  const totalReceivedBytes = clients.reduce((n, c) => n + c.receivedBytes, 0);
  const warm = samples.slice(2); // ignore the connect burst
  const rssPeak = Math.max(...samples.map((s) => s.rss), final.rss);
  const cpuAvg = warm.length ? warm.reduce((n, s) => n + s.cpuPercent, 0) / warm.length : 0;
  const cpuPeak = warm.length ? Math.max(...warm.map((s) => s.cpuPercent)) : 0;
  const dropped = clients.filter((c) => c.closed);

  console.log('');
  console.log('relay load test');
  console.log(`  clients                ${clients.length} in one room, ${HZ} Hz, ${elapsed.toFixed(1)}s`);
  console.log(`  payload                ${PAYLOAD_BYTES} bytes plus a 4 byte envelope`);
  console.log(`  messages in            ${totalSent} (${(totalSent / elapsed).toFixed(0)}/s)`);
  console.log(`  messages fanned out    ${totalReceived} (${(totalReceived / elapsed).toFixed(0)}/s)`);
  console.log(`  bytes in               ${fmtBytes(totalSentBytes)} (${fmtBytes(totalSentBytes / elapsed)}/s)`);
  console.log(`  bytes out              ${fmtBytes(totalReceivedBytes)} (${fmtBytes(totalReceivedBytes / elapsed)}/s)`);
  console.log(`  per client up          ${fmtBytes(totalSentBytes / clients.length / elapsed)}/s`);
  console.log(`  per client down        ${fmtBytes(totalReceivedBytes / clients.length / elapsed)}/s`);
  console.log(`  relay rss baseline     ${fmtBytes(baseline.rss)}`);
  console.log(`  relay rss peak         ${fmtBytes(rssPeak)}`);
  console.log(`  relay rss final        ${fmtBytes(final.rss)}`);
  console.log(`  relay heap final       ${fmtBytes(final.heapUsed)} used of ${fmtBytes(final.heapTotal)}`);
  console.log(`  relay cpu average      ${cpuAvg.toFixed(1)}% of one core`);
  console.log(`  relay cpu peak         ${cpuPeak.toFixed(1)}% of one core`);
  console.log(`  rooms / connections    ${final.rooms} / ${final.connections}`);
  console.log(`  clients dropped        ${dropped.length}${dropped.length ? ` (${dropped[0].closed})` : ''}`);
  console.log('');

  for (const c of clients) c.ws.close();
  child.kill('SIGTERM');
  await sleep(200);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

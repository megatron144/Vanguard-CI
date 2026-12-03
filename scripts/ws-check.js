import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { io } = require(path.resolve(__dirname, '../client/node_modules/socket.io-client'));

const API_URL = process.env.API_URL || 'http://localhost:8080';
const socket = io(API_URL, {
  transports: ['websocket', 'polling']
});

const uniqueTag = Date.now();
const payload = {
  type: 'snippet',
  filename: `ws-check-${uniqueTag}.js`,
  content: `// ws check ${uniqueTag}\nconst cp = require('child_process');\ncp.exec('id ' + req.query.u);`
};

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Socket.io connect timeout')), 10000);
  socket.on('connect', () => {
    clearTimeout(timer);
    console.log(`Connected to ${API_URL} via Socket.io (${socket.id})`);
    resolve();
  });
  socket.on('connect_error', (err) => {
    clearTimeout(timer);
    reject(err);
  });
});

const seenStages = [];
let scanId = null;

const donePromise = new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('Timed out waiting for completed stage')), 20000);
  socket.on('progress', (event) => {
    if (!scanId || event.scanId !== scanId) return;
    seenStages.push(event);
    console.log(`Stage event: ${event.stage}${event.detail ? ` (${event.detail})` : ''}`);
    if (event.stage === 'completed' || event.stage === 'failed') {
      clearTimeout(timeout);
      resolve(event);
    }
  });
});

const res = await fetch(`${API_URL}/api/v1/scans`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload)
});
if (!res.ok) {
  throw new Error(`POST /api/v1/scans failed: ${res.status}`);
}
const created = await res.json();
scanId = created.scanId;
console.log(`Subscribed to scanId=${scanId}`);
socket.emit('subscribe', { scanId });

const finalEvent = await donePromise;
socket.disconnect();

if (finalEvent.stage !== 'completed') {
  throw new Error(`Expected completed stage, got ${finalEvent.stage}`);
}
console.log(`Ordered stages received (${seenStages.length}): ${seenStages.map((s) => s.stage).join(' -> ')}`);

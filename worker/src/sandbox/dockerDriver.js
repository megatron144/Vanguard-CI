import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { getRulesPath } from '../engine/rules.js';

async function getDockerClient() {
  const { default: Docker } = await import('dockerode');
  return new Docker();
}

function createTarHeader(fileName, fileSize, mode = 0o644) {
  const header = Buffer.alloc(512, 0);
  const cleanName = fileName.replace(/^\/+/, '').slice(0, 99);

  header.write(cleanName, 0, 100, 'utf8');
  header.write(mode.toString(8).padStart(7, '0') + '\0', 100, 8, 'utf8');
  header.write('0023421\0', 108, 8, 'utf8'); // UID 10001 in octal
  header.write('0023421\0', 116, 8, 'utf8'); // GID 10001 in octal
  header.write(fileSize.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8');
  header.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136, 12, 'utf8');
  header.write('        ', 148, 8, 'utf8'); // checksum placeholder
  header.write('0', 156, 1, 'utf8'); // regular file
  header.write('ustar\0', 257, 6, 'utf8');
  header.write('00', 263, 2, 'utf8');

  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += header[i];
  }
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8');
  return header;
}

export function buildTarBuffer(entries) {
  const chunks = [];
  for (const entry of entries) {
    const contentBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(String(entry.content || ''), 'utf8');
    const header = createTarHeader(entry.name, contentBuf.length);
    chunks.push(header);
    chunks.push(contentBuf);
    const remainder = contentBuf.length % 512;
    if (remainder !== 0) {
      chunks.push(Buffer.alloc(512 - remainder, 0));
    }
  }
  // End-of-archive two zero blocks
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

function collectDirFiles(rootDir, baseDir = rootDir, acc = []) {
  const items = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const item of items) {
    if (item.name === '.git' || item.name === 'node_modules') continue;
    const full = path.join(rootDir, item.name);
    if (item.isDirectory()) {
      collectDirFiles(full, baseDir, acc);
    } else if (item.isFile()) {
      const rel = path.relative(baseDir, full).replaceAll(path.sep, '/');
      acc.push({
        name: rel,
        content: fs.readFileSync(full)
      });
    }
  }
  return acc;
}

function parseDemuxedDockerStream(buffer) {
  // Docker multiplexed stream: 8-byte header [type(1), 0, 0, 0, size(4 big-endian)]
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return { stdout: buffer ? buffer.toString('utf8') : '', stderr: '' };
  }
  const firstType = buffer[0];
  if (firstType !== 1 && firstType !== 2) {
    return { stdout: buffer.toString('utf8'), stderr: '' };
  }
  let offset = 0;
  const stdoutChunks = [];
  const stderrChunks = [];
  while (offset + 8 <= buffer.length) {
    const streamType = buffer[offset];
    const frameLen = buffer.readUInt32BE(offset + 4);
    offset += 8;
    if (offset + frameLen > buffer.length) break;
    const slice = buffer.subarray(offset, offset + frameLen);
    if (streamType === 1) stdoutChunks.push(slice);
    else if (streamType === 2) stderrChunks.push(slice);
    offset += frameLen;
  }
  return {
    stdout: Buffer.concat(stdoutChunks).toString('utf8'),
    stderr: Buffer.concat(stderrChunks).toString('utf8')
  };
}

export async function isDockerAvailable(docker = null) {
  try {
    const client = docker || (await getDockerClient());
    await client.ping();
    return true;
  } catch {
    return false;
  }
}

export async function runDockerSandbox({
  targetDir,
  image = config.SANDBOX_IMAGE,
  timeoutMs = config.SANDBOX_TIMEOUT_MS,
  docker = null
}) {
  const client = docker || (await getDockerClient());
  const container = await client.createContainer({
    Image: image,
    Entrypoint: ['/bin/sh', '-c'],
    Cmd: ['tar -xf - -C /work && exec /opt/vanguard/scan.sh /work'],
    User: '10001:10001',
    NetworkDisabled: true,
    OpenStdin: true,
    StdinOnce: true,
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
    HostConfig: {
      NetworkMode: 'none',
      ReadonlyRootfs: true,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
      PidsLimit: 64,
      Memory: 256 * 1024 * 1024,
      MemorySwap: 256 * 1024 * 1024,
      NanoCpus: 500000000,
      Tmpfs: {
        '/tmp': 'rw,noexec,nosuid,size=64m',
        '/work': 'rw,noexec,nosuid,size=128m'
      },
      AutoRemove: false
    }
  });

  try {
    const fileEntries = collectDirFiles(targetDir);
    const rulesRaw = fs.readFileSync(getRulesPath());
    fileEntries.push({ name: '.vanguard-rules.json', content: rulesRaw });

    const tarBuffer = buildTarBuffer(fileEntries);
    const stream = await container.attach({
      stream: true,
      hijack: true,
      stdin: true,
      stdout: true,
      stderr: true
    });
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));

    await container.start();
    stream.write(tarBuffer);
    stream.end();

    let timedOut = false;
    const waitPromise = container.wait();
    const timeoutPromise = new Promise((_, reject) => {
      const timer = setTimeout(async () => {
        timedOut = true;
        try {
          await container.kill();
        } catch {
          // ignore if already stopped
        }
        reject(new Error(`Sandbox timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      waitPromise.finally(() => clearTimeout(timer));
    });

    const waitResult = await Promise.race([waitPromise, timeoutPromise]);
    if (timedOut) {
      throw new Error(`Sandbox timed out after ${timeoutMs}ms`);
    }

    // Give stream a tick to flush remaining bytes
    await new Promise((resolve) => setTimeout(resolve, 25));
    const { stdout, stderr } = parseDemuxedDockerStream(Buffer.concat(chunks));

    if (waitResult?.StatusCode && waitResult.StatusCode !== 0) {
      logger.warn({ statusCode: waitResult.StatusCode, stderr }, 'Sandbox exited with non-zero status');
    }

    const parsed = JSON.parse(stdout || '{"candidates":[]}');
    return {
      driver: 'docker',
      candidates: Array.isArray(parsed.candidates) ? parsed.candidates : []
    };
  } finally {
    try {
      await container.remove({ force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

import crypto from 'node:crypto';
import { logger } from './logger.js';

export function verifyGithubSignature(rawBody, signatureHeader, secret) {
  if (!rawBody || !signatureHeader || !secret) {
    return false;
  }
  const sig = String(signatureHeader).trim();
  if (!sig.startsWith('sha256=')) {
    return false;
  }

  const expected =
    'sha256=' + crypto.createHmac('sha256', String(secret)).update(rawBody).digest('hex');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export async function fetchPullRequestDiff({
  apiUrl,
  diffUrl,
  githubToken,
  fetchFn = globalThis.fetch
}) {
  const targetUrl = githubToken && apiUrl ? apiUrl : diffUrl || apiUrl;
  if (!targetUrl) {
    throw new Error('Pull request diff URL is missing');
  }

  const headers = {
    'User-Agent': 'Vanguard-CI',
    Accept: githubToken && apiUrl ? 'application/vnd.github.v3.diff' : 'text/plain'
  };
  if (githubToken) {
    headers.Authorization = `Bearer ${githubToken}`;
  }

  const res = await fetchFn(targetUrl, { headers });
  if (!res.ok) {
    throw new Error(`Failed fetching PR diff from GitHub (HTTP ${res.status})`);
  }
  return res.text();
}

export async function postCommitStatus({
  owner,
  repo,
  sha,
  state,
  description,
  githubToken,
  fetchFn = globalThis.fetch
}) {
  if (!githubToken || !owner || !repo || !sha) {
    return { skipped: true };
  }

  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/statuses/${encodeURIComponent(sha)}`;

  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Vanguard-CI',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        state,
        context: 'vanguard-ci/security-gate',
        description: String(description).slice(0, 140)
      })
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    logger.warn({ err: err.message }, 'Failed posting GitHub commit status');
    return { ok: false, error: err.message };
  }
}

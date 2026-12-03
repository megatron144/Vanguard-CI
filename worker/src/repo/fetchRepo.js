import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const execFileAsync = promisify(execFile);

const GITHUB_REPO_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/;

export function validateGithubRepoUrl(repoUrl) {
  if (typeof repoUrl !== 'string') {
    throw new Error('Repository URL must be a string');
  }
  const trimmed = repoUrl.trim();
  const match = trimmed.match(GITHUB_REPO_RE);
  if (!match) {
    throw new Error('Only https://github.com/<owner>/<repo> URLs are permitted');
  }
  const owner = match[1];
  const repo = match[2];
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    throw new Error('Invalid repository owner or name');
  }
  return `https://github.com/${owner}/${repo}.git`;
}

const TEXT_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.php',
  '.json', '.yml', '.yaml', '.env', '.html', '.htm', '.sql', '.sh'
]);

export function collectRepoStatsAndFiles(dir, maxFiles, maxBytes) {
  const files = [];
  let totalBytes = 0;

  function walk(current) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        if (files.length >= maxFiles) {
          throw new Error(`Repository exceeds MAX_FILES limit (${maxFiles})`);
        }
        const stat = fs.statSync(fullPath);
        totalBytes += stat.size;
        if (totalBytes > maxBytes) {
          throw new Error(`Repository exceeds MAX_REPO_MB limit (${Math.round(maxBytes / (1024 * 1024))} MB)`);
        }
        const ext = path.extname(entry.name).toLowerCase();
        if (TEXT_EXTENSIONS.has(ext) && stat.size <= 512 * 1024) {
          files.push({
            file: path.relative(dir, fullPath).replaceAll(path.sep, '/'),
            content: fs.readFileSync(fullPath, 'utf8')
          });
        }
      }
    }
  }

  walk(dir);
  return { files, totalBytes };
}

export async function fetchRepo(
  repoUrl,
  destDir,
  {
    maxRepoMb = config.MAX_REPO_MB,
    maxFiles = config.MAX_FILES,
    timeoutMs = 30000
  } = {}
) {
  const normalizedUrl = validateGithubRepoUrl(repoUrl);

  await execFileAsync(
    'git',
    [
      'clone',
      '--depth',
      '1',
      '--no-tags',
      '--single-branch',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'submodule.recurse=false',
      normalizedUrl,
      destDir
    ],
    {
      timeout: timeoutMs,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: 'https'
      }
    }
  );

  // Strip .git metadata so no hooks or git objects enter analysis
  fs.rmSync(path.join(destDir, '.git'), { recursive: true, force: true });

  const maxBytes = maxRepoMb * 1024 * 1024;
  return collectRepoStatsAndFiles(destDir, maxFiles, maxBytes);
}

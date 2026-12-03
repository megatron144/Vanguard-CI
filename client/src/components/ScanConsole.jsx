import React, { useState } from 'react';
import { Code2, GitPullRequest, GitBranch, KeyRound, Play, Sparkles } from 'lucide-react';

const SAMPLES = {
  cwe78: {
    type: 'diff',
    filename: 'src/routes/diag.js',
    content: `diff --git a/src/routes/diag.js b/src/routes/diag.js
index 1a2b3c4..5d6e7f8 100644
--- a/src/routes/diag.js
+++ b/src/routes/diag.js
@@ -10,6 +10,13 @@ const express = require('express');
 const router = express.Router();
 const { execFileSync } = require('child_process');
 
+router.get('/ping', (req, res) => {
+  const host = req.query.host;
+  const child = require('child_process');
+  const out = child.execSync('ping -c 1 ' + host);
+  res.json({ output: out.toString() });
+});
+
 router.get('/health', (_req, res) => {
   res.json({ ok: true });
 });`
  },
  sqli: {
    type: 'snippet',
    filename: 'src/routes/users.js',
    content: `const express = require('express');
const router = express.Router();

router.get('/users', async (req, res) => {
  const email = req.query.email;
  const rows = await db.query(\`SELECT id, name FROM users WHERE email = '\${email}'\`);
  res.json(rows);
});

router.post('/search', async (req, res) => {
  const docs = await Users.find(req.body);
  res.json(docs);
});

module.exports = router;`
  },
  clean: {
    type: 'snippet',
    filename: 'src/utils/safe.js',
    content: `const path = require('path');
const { execFileSync } = require('child_process');

function getSafeVersion() {
  return execFileSync('node', ['--version'], { shell: false, encoding: 'utf8' }).trim();
}

async function findTenantRecord(Model, id, tenantId) {
  return Model.findOne({ _id: String(id), tenantId: String(tenantId) });
}

function resolveAssetPath(baseDir, filename) {
  const safeName = path.basename(String(filename));
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(path.resolve(baseDir) + path.sep)) {
    throw new Error('Path escapes base directory');
  }
  return resolved;
}

module.exports = { getSafeVersion, findTenantRecord, resolveAssetPath };`
  }
};

export default function ScanConsole({ onSubmit, submitting, apiKey, onApiKeyChange }) {
  const [tab, setTab] = useState('snippet');
  const [filename, setFilename] = useState('app.js');
  const [content, setContent] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);

  const loadSample = (key) => {
    const sample = SAMPLES[key];
    setTab(sample.type);
    setFilename(sample.filename);
    setContent(sample.content);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (tab === 'repo') {
      onSubmit({ type: 'repo', repoUrl: repoUrl.trim() }, '');
    } else {
      onSubmit({ type: tab, filename: filename.trim() || 'snippet.js', content }, content);
    }
  };

  return (
    <section
      aria-label="Scan Console"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div role="tablist" aria-label="Scan input mode" className="flex flex-wrap gap-2">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'snippet'}
            onClick={() => setTab('snippet')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              tab === 'snippet'
                ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/50'
                : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Code2 className="h-4 w-4" /> Paste Snippet
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'diff'}
            onClick={() => setTab('diff')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              tab === 'diff'
                ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/50'
                : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitPullRequest className="h-4 w-4" /> Paste Diff
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'repo'}
            onClick={() => setTab('repo')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              tab === 'repo'
                ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/50'
                : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitBranch className="h-4 w-4" /> Repo URL
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400 flex items-center gap-1">
            <Sparkles className="h-3.5 w-3.5 text-cyan-400" /> Load sample:
          </span>
          <button
            type="button"
            onClick={() => loadSample('cwe78')}
            className="rounded-md bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/25"
          >
            CWE-78 Diff
          </button>
          <button
            type="button"
            onClick={() => loadSample('sqli')}
            className="rounded-md bg-orange-500/15 px-2.5 py-1 text-xs font-medium text-orange-300 ring-1 ring-orange-500/30 hover:bg-orange-500/25"
          >
            SQLi
          </button>
          <button
            type="button"
            onClick={() => loadSample('clean')}
            className="rounded-md bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25"
          >
            Clean
          </button>
          <button
            type="button"
            onClick={() => setShowKeyInput((v) => !v)}
            className="ml-1 inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
            title="Optional tenant API key (stored in sessionStorage)"
          >
            <KeyRound className="h-3.5 w-3.5" /> {apiKey ? 'Key Set' : 'API Key'}
          </button>
        </div>
      </div>

      {showKeyInput && (
        <div className="mt-3 flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <label htmlFor="vanguard-api-key" className="text-xs font-medium text-slate-300">
            Optional X-Vanguard-Key (saved in sessionStorage; leave blank in DEMO_MODE)
          </label>
          <input
            id="vanguard-api-key"
            type="password"
            value={apiKey}
            onChange={(e) => onApiKeyChange(e.target.value)}
            placeholder="vg_demo_..."
            className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
          />
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        {tab === 'repo' ? (
          <div>
            <label htmlFor="repo-url" className="mb-1.5 block text-xs font-medium text-slate-300">
              GitHub Repository URL (https://github.com/&lt;owner&gt;/&lt;repo&gt;)
            </label>
            <input
              id="repo-url"
              type="url"
              required
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/megatron144/Vanguard-CI"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        ) : (
          <>
            <div>
              <label htmlFor="scan-filename" className="mb-1.5 block text-xs font-medium text-slate-300">
                Filename
              </label>
              <input
                id="scan-filename"
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                placeholder="src/routes/auth.js"
                className="w-full max-w-sm rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm font-mono text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="scan-content" className="mb-1.5 block text-xs font-medium text-slate-300">
                {tab === 'diff' ? 'Unified Git Diff' : 'Source Code Snippet'}
              </label>
              <textarea
                id="scan-content"
                rows={10}
                required
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={
                  tab === 'diff'
                    ? 'Paste git diff output here...'
                    : 'Paste code snippet (JS, TS, Python, PHP, config)...'
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </>
        )}

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-400">
            Code is never executed. Untrusted input runs inside an isolated read-only scanner.
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {submitting ? 'Submitting...' : 'Run Security Gate'}
          </button>
        </div>
      </form>
    </section>
  );
}

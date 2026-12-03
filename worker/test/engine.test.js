import test from 'node:test';
import assert from 'node:assert/strict';
import { scanCode, parseUnifiedDiff } from '../src/engine/scanner.js';
import { computeSeverityAndScore, computeHealthScore, maxSeverity } from '../src/engine/score.js';
import { computeComplexity } from '../src/engine/complexity.js';

// CWE-78: 3 positives, 2 negatives
test('CWE-78 positive: child_process.exec with concatenated req.query', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'diag.js',
    content: `const cp = require('child_process');\ncp.exec('ls ' + req.query.dir);`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-78' && f.severity === 'CRITICAL'), true);
});

test('CWE-78 positive: inline require("child_process").exec with concatenated req.query', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'a.js',
    content: `require("child_process").exec("ls " + req.query.dir)`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-78' && f.severity === 'CRITICAL'), true);
});

test('CWE-78 positive: Python subprocess.run with shell=True and f-string', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'run.py',
    content: `import subprocess\nsubprocess.run(f"ping -c 1 {host}", shell=True)`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-78'), true);
});

test('CWE-78 positive: PHP shell_exec with user variable', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'exec.php',
    content: `<?php\n$out = shell_exec("whois " . $_GET['domain']);`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-78'), true);
});

test('CWE-78 negative: execFileSync with shell:false and argument array', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'safe.js',
    content: `const { execFileSync } = require('child_process');\nexecFileSync('git', ['status'], { shell: false });`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-78'), false);
});

test('CWE-78 negative: RegExp.prototype.exec should not trigger CWE-78', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'regex.js',
    content: `const re = /^v(\\d+)$/;\nconst match = re.exec(versionStr);`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-78'), false);
});

// CWE-89: 3 positives, 2 negatives
test('CWE-89 positive: SQL template literal passed to db.query with req.query (escalates to CRITICAL)', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'users.js',
    content: `const id = req.query.id;\nawait db.query(\`SELECT * FROM users WHERE id = '\${id}'\`);`
  });
  const f = res.findings.find((item) => item.cwe === 'CWE-89');
  assert.ok(f);
  assert.equal(f.severity, 'CRITICAL');
});

test('CWE-89 positive: Mongo $where injection', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'mongo.js',
    content: `await Users.find({ $where: "this.name == '" + req.body.name + "'" });`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-89'), true);
});

test('CWE-89 positive: Mongoose find(req.body) direct object injection', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'search.js',
    content: `const docs = await Users.find(req.body);`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-89'), true);
});

test('CWE-89 negative: parameterized PostgreSQL $1 placeholder', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'safe-sql.js',
    content: `await db.query('SELECT * FROM users WHERE id = $1', [req.query.id]);`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-89'), false);
});

test('CWE-89 negative: parameterized ? placeholder array', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'safe-mysql.js',
    content: `await db.execute('SELECT * FROM users WHERE email = ?', [email]);`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-89'), false);
});

// CWE-79: 3 positives, 2 negatives
test('CWE-79 positive: innerHTML with interpolated template', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'dom.js',
    content: `el.innerHTML = \`<span>\${userName}</span>\`;`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-79'), true);
});

test('CWE-79 positive: dangerouslySetInnerHTML with dynamic prop', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'card.jsx',
    content: `return <div dangerouslySetInnerHTML={{ __html: commentHtml }} />;`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-79'), true);
});

test('CWE-79 positive: Express res.send reflecting req.query', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'route.js',
    content: `app.get('/hi', (req, res) => {\n  res.send('<h1>' + req.query.name + '</h1>');\n});`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-79'), true);
});

test('CWE-79 negative: textContent assignment', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'safe-dom.js',
    content: `el.textContent = userName;`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-79'), false);
});

test('CWE-79 negative: DOMPurify.sanitize with dangerouslySetInnerHTML', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'safe-card.jsx',
    content: `return <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(commentHtml) }} />;`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-79'), false);
});

// CWE-798: 3 positives, 2 negatives
test('CWE-798 positive: AWS access key ID', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'aws.js',
    content: `const awsKey = "AKIAIOSFODNN7EXAMPLE";`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-798'), true);
});

test('CWE-798 positive: GitHub PAT token', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'gh.js',
    content: `const token = "ghp_1234567890abcdefghijklmnopqrstuvwxyz1234";`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-798'), true);
});

test('CWE-798 positive: high-entropy hardcoded secret assignment', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'cfg.js',
    content: `const api_key = "s9K!mQ8xZ2pL7vR4wN6bT3cY1dF5hJ";`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-798'), true);
});

test('CWE-798 negative: placeholder secret denied by denylist', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'example.js',
    content: `const api_key = "changeme-example-placeholder";`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-798'), false);
});

test('CWE-798 negative: secret loaded from process.env', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'env.js',
    content: `const api_key = process.env.VANGUARD_API_KEY || "xxxxxxxxxxxx";`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-798'), false);
});

// CWE-22: 3 positives, 2 negatives
test('CWE-22 positive: fs.readFileSync with req.query.file', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'files.js',
    content: `app.get('/dl', (req, res) => {\n  const data = fs.readFileSync('/var/data/' + req.query.file);\n});`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-22'), true);
});

test('CWE-22 positive: path.join with req.params.name', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'dl.js',
    content: `const target = path.join('/uploads', req.params.name);\nfs.createReadStream(target);`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-22'), true);
});

test('CWE-22 positive: traversal concatenation with ../', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'open.py',
    content: `f = open("../data/" + user_file, "r")`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-22'), true);
});

test('CWE-22 negative: path.basename + startsWith(BASE_DIR) guard', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'safe-file.js',
    content: `const safe = path.resolve(BASE_DIR, path.basename(req.query.file));\nif (!safe.startsWith(BASE_DIR)) throw new Error('bad');\nfs.readFileSync(safe);`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-22'), false);
});

test('CWE-22 negative: static __dirname path.join', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'views.js',
    content: `const tpl = path.join(__dirname, 'views', 'index.html');`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-22'), false);
});

// CWE-639: 3 positives, 2 negatives
test('CWE-639 positive: Model.findById(req.params.id) without tenantId', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'orders.js',
    content: `app.get('/orders/:id', async (req, res) => {\n  const order = await Order.findById(req.params.id);\n  res.json(order);\n});`
  });
  const f = res.findings.find((item) => item.cwe === 'CWE-639');
  assert.ok(f);
  assert.match(f.title, /Heuristic/i);
});

test('CWE-639 positive: Model.findByPk(req.params.id) without owner filter', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'invoice.js',
    content: `app.get('/invoices/:id', async (req, res) => {\n  const inv = await Invoice.findByPk(req.params.id);\n  res.json(inv);\n});`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-639'), true);
});

test('CWE-639 positive: Model.findByIdAndDelete(req.params.id) without tenant check', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'doc.js',
    content: `app.delete('/docs/:id', async (req, res) => {\n  await Doc.findByIdAndDelete(req.params.id);\n  res.sendStatus(204);\n});`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-639'), true);
});

test('CWE-639 negative: Model.findOne scoped with tenantId', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'safe-orders.js',
    content: `app.get('/orders/:id', async (req, res) => {\n  const order = await Order.findOne({ _id: req.params.id, tenantId: req.tenant._id });\n  res.json(order);\n});`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-639'), false);
});

test('CWE-639 negative: Model.findById scoped with ownerId check in handler', () => {
  const res = scanCode({
    type: 'snippet',
    filename: 'safe-owner.js',
    content: `app.get('/notes/:id', async (req, res) => {\n  const note = await Note.findById(req.params.id);\n  if (note.ownerId !== req.user.id) return res.sendStatus(403);\n  res.json(note);\n});`
  });
  assert.equal(res.findings.some((f) => f.cwe === 'CWE-639'), false);
});

// Unified diff parsing & line mapping
test('Unified diff only analyzes + added lines and maps exact new-file line numbers', () => {
  const diff = [
    'diff --git a/src/app.js b/src/app.js',
    'index 1111111..2222222 100644',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -40,4 +40,6 @@ const x = 1;',
    '-const old = child_process.execSync("rm " + req.query.f);',
    ' const ok = true;',
    '+const host = req.query.host;',
    '+child_process.execSync("ping " + host);'
  ].join('\n');

  const parsed = parseUnifiedDiff(diff);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].line, 41);
  assert.equal(parsed[1].line, 42);

  const res = scanCode({ type: 'diff', content: diff });
  assert.equal(res.findings.length, 1);
  assert.equal(res.findings[0].file, 'src/app.js');
  assert.equal(res.findings[0].line, 42);
});

// Score math
test('Score math computes max severity and weighted deductions floored at 0', () => {
  assert.deepEqual(computeSeverityAndScore([]), { severity: 'CLEAN', healthScore: 100 });
  assert.equal(maxSeverity([{ severity: 'LOW' }, { severity: 'HIGH' }]), 'HIGH');
  assert.equal(
    computeHealthScore([
      { severity: 'CRITICAL' }, // -25
      { severity: 'HIGH' }, // -15
      { severity: 'MEDIUM' }, // -7
      { severity: 'LOW' } // -3
    ]),
    50
  );
  assert.equal(
    computeHealthScore(Array.from({ length: 6 }, () => ({ severity: 'CRITICAL' }))),
    0
  );
});

// Complexity routing
test('Complexity routing skips LLM for clean low-complexity code and routes flash vs pro', () => {
  const simple = computeComplexity(['const a = 1;\nconst b = 2;\n'], [], 60);
  assert.equal(simple.route, 'skip');
  assert.ok(simple.score < 20);

  const medium = computeComplexity(
    ['const x = req.query.id;\n' + 'if (x) { console.log(x); }\n'],
    [{ cwe: 'CWE-79', line: 2 }],
    60
  );
  assert.equal(medium.route, 'flash');

  const complexCode = Array.from({ length: 130 }, (_, i) => {
    const indent = '  '.repeat(Math.min(6, (i % 6) + 1));
    return `${indent}if (req.query.k${i} && a || b ? c : d) {`;
  })
    .concat(Array.from({ length: 10 }, () => '}'))
    .join('\n');

  const high = computeComplexity([complexCode], [{ cwe: 'CWE-78', line: 10 }], 60);
  assert.equal(high.route, 'pro');
  assert.ok(high.score >= 60);
});

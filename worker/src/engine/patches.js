export function generatePatch(rule, lineText) {
  const template = rule?.patchTemplate || '';
  const trimmed = String(lineText || '').trim();
  const cmdMatch = trimmed.match(/['"]([a-zA-Z0-9_./-]+)(?:\s+[^'"]*)?['"]/);
  const cmd = cmdMatch ? cmdMatch[1] : 'command';
  const after = template.replaceAll('{{cmd}}', cmd);

  return [
    `--- before`,
    `- ${trimmed}`,
    `+++ after`,
    ...after.split('\n').map((l) => `+ ${l}`)
  ].join('\n');
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'src');
const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.jsx'));
let hasError = false;

function stripCommentsAndStrings(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1 ')
    .replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '$1$1');
}

for (const file of files) {
  const fullPath = path.join(srcDir, file);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const declared = new Set(['React']);

  // Collect imported identifiers (default, named, aliased, namespace)
  for (const m of raw.matchAll(/import\s+([\w$*\s{},]+?)\s+from\s+['"][^'"]+['"]/g)) {
    const clause = m[1];
    const braceIdx = clause.indexOf('{');
    const prefix = (braceIdx === -1 ? clause : clause.slice(0, braceIdx)).replace(/,/g, '').trim();
    if (prefix) {
      const nsMatch = prefix.match(/^\*\s+as\s+([A-Za-z_$][\w$]*)$/);
      declared.add(nsMatch ? nsMatch[1] : prefix);
    }
    if (braceIdx !== -1) {
      const named = clause.slice(braceIdx + 1, clause.lastIndexOf('}'));
      for (const spec of named.split(',')) {
        const trimmed = spec.trim();
        if (!trimmed) continue;
        const asMatch = trimmed.match(/^[A-Za-z_$][\w$]*\s+as\s+([A-Za-z_$][\w$]*)$/);
        declared.add(asMatch ? asMatch[1] : trimmed);
      }
    }
  }

  // Collect local functions/classes/const bindings starting with uppercase
  for (const m of raw.matchAll(/\b(?:function|class|const|let|var)\s+([A-Z][\w$]*)/g)) {
    declared.add(m[1]);
  }
  for (const m of raw.matchAll(/\b\w+\s*:\s*([A-Z][\w$]*)/g)) {
    declared.add(m[1]);
  }

  const scrubbed = stripCommentsAndStrings(raw);
  const usedTags = new Set([...scrubbed.matchAll(/<([A-Z][A-Za-z0-9_]*)(?=[\s/>])/g)].map((m) => m[1]));
  const missing = [...usedTags].filter((tag) => !declared.has(tag));

  if (missing.length > 0) {
    console.error(`[check-jsx] Missing import or declaration in src/${file}: ${missing.join(', ')}`);
    hasError = true;
  }
}

if (hasError) {
  process.exit(1);
}
console.log(`✓ Verified JSX component imports across ${files.length} files.`);

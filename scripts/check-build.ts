import fs from 'fs';
import path from 'path';

const distDir = path.resolve(process.cwd(), 'dist');
const publicDir = path.resolve(process.cwd(), 'public');

if (!fs.existsSync(distDir)) {
  console.error('BUILD CHECK FAILED: dist/ directory does not exist.');
  process.exit(1);
}

const forbiddenMarkers = [
  'Sample Steel Traders',
  'examples/sample-invoice',
  '/examples/',
  '/tests/',
  'test-db-guard',
  'firestore.rules.test',
  'assets/aistudio',
];

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

const violations: string[] = [];

// Guard public/ against screenshots and AI Studio temp assets
for (const file of walk(publicDir)) {
  const rel = path.relative(publicDir, file).replace(/\\/g, '/');
  if (rel.startsWith('assets/aistudio/') || rel.includes('assets/aistudio') || /screenshot/i.test(rel)) {
    violations.push(`Forbidden asset in public/: ${rel}`);
  }
}

const files = walk(distDir);
for (const file of files) {
  const rel = path.relative(distDir, file).replace(/\\/g, '/');
  if (
    rel.startsWith('examples/') ||
    rel.startsWith('tests/') ||
    rel.includes('/examples/') ||
    rel.includes('/tests/') ||
    rel.startsWith('assets/aistudio/') ||
    rel.includes('/assets/aistudio/') ||
    /screenshot/i.test(rel)
  ) {
    violations.push(`Forbidden path in dist: ${rel}`);
    continue;
  }
  if (/\.(js|mjs|cjs|css|html|json|map|txt)$/i.test(file)) {
    const content = fs.readFileSync(file, 'utf8');
    for (const marker of forbiddenMarkers) {
      if (content.includes(marker)) {
        violations.push(`Forbidden marker "${marker}" found in dist/${rel}`);
      }
    }
  }
}

if (violations.length > 0) {
  console.error('BUILD CHECK FAILED:\n' + violations.map((v) => ` - ${v}`).join('\n'));
  process.exit(1);
}

console.log(
  `BUILD CHECK PASSED: ${files.length} published files verified clean of /examples, /tests, and public screenshots.`
);

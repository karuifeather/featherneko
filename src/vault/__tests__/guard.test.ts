import fs from 'fs';
import path from 'path';
import { buildVaultPoolQuery } from '../queries';

const ROOT = path.resolve(__dirname, '../../..');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['node_modules', '__tests__', 'vault'].includes(e.name)) continue;
      walk(p, out);
    } else if (/\.(ts|tsx|js|jsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('adult-content guard', () => {
  const files = [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'src'))].filter(
    (f) => !f.includes(`${path.sep}src${path.sep}vault${path.sep}`) && !f.includes(`${path.sep}vault${path.sep}`)
  );

  it('scans a meaningful set of files', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((f) => f.includes(path.join('src', 'discover', 'queries.ts')))).toBe(true);
  });

  it('no non-vault source can emit isAdult: true (or a variable-driven isAdult arg)', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      // Any `isAdult: <something>` that is not a literal false (type annotations are `: boolean`).
      for (const m of src.matchAll(/isAdult\s*:\s*['\"`]?(\$?\w+)/g)) {
        if (m[1] !== 'false' && m[1] !== 'boolean') offenders.push(`${path.relative(ROOT, f)}: ${m[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('vault query always emits isAdult: true', () => {
    for (const spec of [
      { page: 1, sort: 'SCORE_DESC' as const },
      { page: 3, sort: 'TRENDING_DESC' as const, search: 'x', genreIn: ['A'], tagIn: ['B'], genreNotIn: ['C'], minScore: 50 },
    ]) {
      const { query } = buildVaultPoolQuery(spec);
      expect(query).toContain('isAdult: true');
      expect(query).not.toContain('isAdult: false');
    }
  });
});

/** Node-only: read a project's content/*.json from disk (missing files = empty). */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ValidationIssue } from '@tcg/schema';
import { err, type Result } from '@tcg/shared';
import { CONTENT_FILES, loadContent, type Content, type RawContent } from './content.ts';

export async function readRawContent(projectDir: string): Promise<Result<RawContent, ValidationIssue[]>> {
  const raw: Record<string, unknown> = {};
  const issues: ValidationIssue[] = [];
  for (const name of CONTENT_FILES) {
    const file = join(projectDir, 'content', `${name}.json`);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      issues.push({ path: `${name}.json`, message: (e as Error).message });
      continue;
    }
    try {
      raw[name] = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (e) {
      issues.push({ path: `${name}.json`, message: `Invalid JSON: ${(e as Error).message}` });
    }
  }
  return issues.length ? err(issues) : { ok: true, value: raw as RawContent };
}

export async function loadContentFromDir(projectDir: string): Promise<Result<Content, ValidationIssue[]>> {
  const raw = await readRawContent(projectDir);
  if (!raw.ok) return raw;
  return loadContent(raw.value);
}

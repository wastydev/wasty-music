import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function collectJsFiles(dir) {
  const files = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isFile()) {
      if (entry.name.endsWith('.js') && !entry.name.startsWith('_')) {
        files.push(path.join(dir, entry.name));
      }
    } else if (entry.isDirectory() && !entry.name.startsWith('_')) {
      files.push(...collectJsFiles(path.join(dir, entry.name)));
    }
  }
  return files;
}

export function importModule(file) {
  const mtime = statSync(file).mtimeMs;
  return import(`${pathToFileURL(file).href}?t=${mtime}`);
}

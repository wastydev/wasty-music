import path from 'node:path';
import { collectJsFiles, importModule } from '../utils/loaders.js';

export async function loadEvents(rootDir) {
  const root = path.resolve(rootDir);
  const files = collectJsFiles(root);
  const events = [];
  for (const file of files) {
    const mod = await importModule(file);
    const event = mod.default ?? mod;
    if (!event || typeof event !== 'object') {
      throw new Error(`Geçersiz event dosyası: ${path.relative(root, file)}`);
    }
    if (typeof event.name !== 'string' || event.name.trim() === '') {
      throw new Error(`Geçersiz event dosyası (name): ${path.relative(root, file)}`);
    }
    if (typeof event.execute !== 'function') {
      throw new Error(`Geçersiz event dosyası (execute): ${path.relative(root, file)}`);
    }
    if (event.once !== undefined && typeof event.once !== 'boolean') {
      throw new Error(`Geçersiz event dosyası (once): ${path.relative(root, file)}`);
    }
    events.push(event);
  }
  return events;
}

export function registerEvents(client, events, ctx, logger) {
  const log = logger ?? ctx?.logger;
  for (const event of events) {
    const handler = async (...args) => {
      try {
        await event.execute(...args, ctx);
      } catch (err) {
        log?.error?.({ err, event: event.name });
      }
    };
    if (event.once) {
      client.once(event.name, handler);
    } else {
      client.on(event.name, handler);
    }
  }
}

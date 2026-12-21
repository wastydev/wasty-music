import path from 'node:path';
import { collectJsFiles, importModule } from '../utils/loaders.js';

export async function loadCommands(rootDir) {
  const root = path.resolve(rootDir);
  const files = collectJsFiles(root);
  const commands = new Map();
  for (const file of files) {
    const mod = await importModule(file);
    const cmd = mod.default ?? mod;
    if (!cmd || typeof cmd !== 'object' || !cmd.data || typeof cmd.data.name !== 'string') {
      throw new Error(`Geçersiz komut dosyası: ${path.relative(root, file)}`);
    }
    if (typeof cmd.execute !== 'function') {
      throw new Error(`Geçersiz komut dosyası (execute): ${path.relative(root, file)}`);
    }
    const name = cmd.data.name;
    if (commands.has(name)) {
      throw new Error(`Komut adı çakışıyor: ${name} (${path.relative(root, file)})`);
    }
    commands.set(name, cmd);
  }
  return commands;
}

export function buildCommandPayloads(commands) {
  const list =
    commands instanceof Map
      ? Array.from(commands.values())
      : Array.isArray(commands)
        ? commands
        : [];
  return list.map((cmd) => {
    if (!cmd || !cmd.data || typeof cmd.data.toJSON !== 'function') {
      throw new Error('Geçersiz komut veri (data.toJSON yok)');
    }
    return cmd.data.toJSON();
  });
}

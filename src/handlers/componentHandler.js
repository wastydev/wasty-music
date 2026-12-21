import path from 'node:path';
import { collectJsFiles, importModule } from '../utils/loaders.js';

function isRegExp(value) {
  return Object.prototype.toString.call(value) === '[object RegExp]';
}

export async function loadComponents(rootDir) {
  const root = path.resolve(rootDir);
  const files = collectJsFiles(root);
  const components = [];
  for (const file of files) {
    const mod = await importModule(file);
    const component = mod.default ?? mod;
    if (!component || typeof component !== 'object') {
      throw new Error(`Geçersiz bileşen dosyası: ${path.relative(root, file)}`);
    }
    if (typeof component.customId !== 'string' && !isRegExp(component.match)) {
      throw new Error(
        `Geçersiz bileşen dosyası (customId veya match): ${path.relative(root, file)}`,
      );
    }
    if (component.customId !== undefined && typeof component.customId !== 'string') {
      throw new Error(`Geçersiz bileşen customId: ${path.relative(root, file)}`);
    }
    components.push(component);
  }
  return components;
}

export function findComponent(components, customId) {
  for (const component of components) {
    if (component?.customId === customId) return component;
  }
  for (const component of components) {
    if (isRegExp(component?.match)) {
      component.match.lastIndex = 0;
      if (component.match.test(customId)) return component;
    }
  }
  return null;
}

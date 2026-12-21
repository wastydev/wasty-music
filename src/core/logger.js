const LEVEL_RANK = { debug: 0, info: 1, warn: 2, error: 3 };

function resolveArgs(args) {
  if (args.length === 0) {
    return { message: '', details: undefined };
  }
  const first = args[0];
  if (typeof first === 'string') {
    return { message: first, details: args[1] };
  }
  if (first instanceof Error) {
    return { message: first.message, details: first };
  }
  if (first && typeof first === 'object' && first.err !== undefined) {
    const err = first.err;
    return { message: err instanceof Error ? err.message : String(err), details: err };
  }
  if (first && typeof first === 'object') {
    return { message: JSON.stringify(first), details: args[1] };
  }
  return { message: String(first), details: undefined };
}

export function createLogger({ level = 'info', sink = console } = {}) {
  const minRank = LEVEL_RANK[level] ?? LEVEL_RANK.info;

  function createInstance(bindings) {
    function emit(levelName, message, details) {
      if (LEVEL_RANK[levelName] < minRank) {
        return;
      }
      let text = message;
      const entries = Object.entries(bindings ?? {});
      if (entries.length > 0) {
        text = [...entries.map(([key, value]) => `${key}=${value}`), text]
          .filter(Boolean)
          .join(' ');
      }
      const line = `[${new Date().toISOString()}] [${levelName}] ${text}`;
      if (details === undefined) {
        sink[levelName](line);
      } else {
        sink[levelName](line, details);
      }
    }

    function method(levelName) {
      return (...args) => {
        const { message, details } = resolveArgs(args);
        emit(levelName, message, details);
      };
    }

    const instance = {
      debug: method('debug'),
      info: method('info'),
      warn: method('warn'),
      error: method('error'),
      child(extraBindings) {
        return createInstance({ ...(bindings ?? {}), ...extraBindings });
      },
    };
    return instance;
  }

  return createInstance({});
}

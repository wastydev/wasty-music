export function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return '0:00';
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function parseDuration(input) {
  const raw = String(input ?? '').trim();
  if (!/^\d+(:\d+)*$/.test(raw)) {
    return null;
  }
  const parts = raw.split(':');
  if (parts.length === 1) {
    return Number(parts[0]) * 1000;
  }
  if (parts.length === 2) {
    const minutes = Number(parts[0]);
    const seconds = Number(parts[1]);
    if (minutes > 59 || seconds > 59) {
      return null;
    }
    return (minutes * 60 + seconds) * 1000;
  }
  if (parts.length === 3) {
    const hours = Number(parts[0]);
    const minutes = Number(parts[1]);
    const seconds = Number(parts[2]);
    if (minutes > 59 || seconds > 59) {
      return null;
    }
    return (hours * 3600 + minutes * 60 + seconds) * 1000;
  }
  return null;
}

export function progressBar(positionMs, lengthMs, size = 12) {
  if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0) {
    return '';
  }
  let filled = 0;
  if (typeof lengthMs === 'number' && Number.isFinite(lengthMs) && lengthMs > 0) {
    const ratio = Number.isFinite(positionMs) ? Math.min(1, Math.max(0, positionMs / lengthMs)) : 0;
    filled = Math.round(ratio * (size - 1));
  }
  if (filled < 0) {
    filled = 0;
  }
  if (filled > size - 1) {
    filled = size - 1;
  }
  return '━'.repeat(filled) + '🔘' + '━'.repeat(size - filled - 1);
}

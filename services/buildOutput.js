const ANSI_PATTERN = /\u001b\[[0-9;]*[A-Za-z]/g;

export function stripAnsi(text = '') {
  return String(text).replace(ANSI_PATTERN, '');
}

export function summarizeBuildLog(log, maxLines = 10) {
  const lines = stripAnsi(log)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/g, '').trim())
    .filter(Boolean);
  if (!lines.length) return '';
  const interesting = lines.filter((line) => /error|err!|failed|fatal|cannot|not found|no such|exception|traceback|returned a non-zero code|unable to|denied|unsupported/i.test(line));
  const selected = (interesting.length ? interesting : lines).slice(-maxLines);
  return [...new Set(selected)].join('\n').slice(-2000);
}

export function describeBuildFailure(baseMessage, log) {
  const summary = summarizeBuildLog(log);
  const base = stripAnsi(String(baseMessage || 'Build failed')).trim();
  if (!summary) return base;
  return `${base}\n${summary}`;
}

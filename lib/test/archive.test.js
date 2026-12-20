import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { safeEntryPath } from '../../services/projectDetector.js';

test('accepts a normal ZIP entry inside the project directory', () => {
  const root = path.resolve('/tmp/dephsip-project');
  assert.deepEqual(safeEntryPath(root, 'src/index.html'), {
    target: path.join(root, 'src', 'index.html'),
    isDirectory: false,
  });
});

test('rejects ZIP entry traversal and absolute paths', () => {
  const root = path.resolve('/tmp/dephsip-project');
  for (const entry of ['../outside.txt', 'src/../../outside.txt', '/etc/passwd', 'C:/outside.txt', 'src\\outside.txt', 'src/./file']) {
    assert.throws(() => safeEntryPath(root, entry), /invalid path|escapes project directory/);
  }
});
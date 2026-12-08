import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function loadClipboard(globals = {}) {
  const source = readFileSync(new URL('./clipboard.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  runInNewContext(outputText, { exports, ...globals });
  return exports;
}

test('normalizeNotePath trims leading slashes and normalizes separators', () => {
  const { normalizeNotePath } = loadClipboard();
  assert.equal(normalizeNotePath('projects/ValeNote/dev.md'), 'projects/ValeNote/dev.md');
  assert.equal(normalizeNotePath('/projects/ValeNote/dev.md'), 'projects/ValeNote/dev.md');
  assert.equal(normalizeNotePath('///projects\\ValeNote\\dev.md'), 'projects/ValeNote/dev.md');
});

test('copyTextToClipboard uses navigator.clipboard.writeText when available', async () => {
  const written = [];
  const { copyTextToClipboard } = loadClipboard({
    navigator: {
      clipboard: {
        writeText: async text => {
          written.push(text);
        },
      },
    },
  });
  await copyTextToClipboard('projects/ValeNote/dev.md');
  assert.deepEqual(written, ['projects/ValeNote/dev.md']);
});

test('copyTextToClipboard falls back to execCommand when Clipboard API fails', async () => {
  let appended = null;
  let removed = null;
  let selected = false;
  let range = null;
  const { copyTextToClipboard } = loadClipboard({
    navigator: {
      clipboard: {
        writeText: async () => {
          throw new Error('blocked');
        },
      },
    },
    document: {
      createElement(tag) {
        assert.equal(tag, 'textarea');
        return {
          value: '',
          style: {},
          setAttribute() {},
          select() { selected = true; },
          setSelectionRange(start, end) { range = [start, end]; },
        };
      },
      body: {
        appendChild(el) { appended = el; },
        removeChild(el) { removed = el; },
      },
      execCommand(cmd) {
        assert.equal(cmd, 'copy');
        return true;
      },
    },
  });

  await copyTextToClipboard('projects/ValeNote/dev.md');
  assert.equal(appended?.value, 'projects/ValeNote/dev.md');
  assert.equal(removed, appended);
  assert.equal(selected, true);
  assert.deepEqual(range, [0, 'projects/ValeNote/dev.md'.length]);
});

test('copyTextToClipboard throws when neither clipboard API nor execCommand succeeds', async () => {
  const { copyTextToClipboard } = loadClipboard({
    navigator: {},
    document: {
      createElement: () => ({ value: '', style: {}, setAttribute() {}, select() {} }),
      body: { appendChild() {}, removeChild() {} },
      execCommand: () => false,
    },
  });
  await assert.rejects(() => copyTextToClipboard('projects/ValeNote/dev.md'), /Failed to copy/);
});

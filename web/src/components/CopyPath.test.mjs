import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const presentation = new Proxy({}, { get: (_, name) => name });

function mountComponent(relativePath, initialProps, imports = {}, globals = {}) {
  const instances = new Map();
  let current;
  let cursor;
  let dirty = true;
  let effects = [];
  let tree;
  let props = initialProps;

  const hooks = {
    useState(initial) {
      const index = cursor++;
      const slot = current.slots[index] ??= {
        value: typeof initial === 'function' ? initial() : initial,
      };
      slot.set ??= value => {
        const next = typeof value === 'function' ? value(slot.value) : value;
        if (!Object.is(next, slot.value)) {
          slot.value = next;
          dirty = true;
        }
      };
      return [slot.value, slot.set];
    },
    useRef(initial) {
      return current.slots[cursor++] ??= { current: initial };
    },
    useMemo(factory, deps) {
      const index = cursor++;
      const prev = current.slots[index];
      if (!prev || !deps || deps.some((dep, i) => !Object.is(dep, prev.deps[i]))) {
        current.slots[index] = { value: factory(), deps };
      }
      return current.slots[index].value;
    },
    useCallback(fn, deps) {
      return hooks.useMemo(() => fn, deps);
    },
    useEffect(fn, deps) {
      const index = cursor++;
      const prev = current.slots[index];
      if (!prev || !deps || deps.some((dep, i) => !Object.is(dep, prev.deps[i]))) {
        const target = current;
        effects.push(() => {
          prev?.cleanup?.();
          target.slots[index] = { deps, cleanup: fn() };
        });
      }
    },
    useImperativeHandle(ref, create, deps) {
      hooks.useEffect(() => {
        const value = create();
        if (typeof ref === 'function') ref(value);
        else if (ref) ref.current = value;
        return () => {
          if (typeof ref === 'function') ref(null);
          else if (ref) ref.current = null;
        };
      }, deps);
    },
  };

  const react = { default: hooks, ...hooks, Fragment: 'Fragment' };
  const jsx = (type, nodeProps, key) => ({ type, props: nodeProps ?? {}, key });

  function loadModule(fileUrl, customImports) {
    const source = readFileSync(fileUrl, 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    const exports = {};
    runInNewContext(outputText, {
      exports,
      require: mod => {
        if (mod === 'react') return react;
        if (mod === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'Fragment' };
        if (mod === '@mui/material' || mod === '@mui/icons-material') return presentation;
        if (mod in customImports) return customImports[mod];
        return require(mod);
      },
      window: { addEventListener() {}, removeEventListener() {} },
      localStorage: { getItem: () => null, setItem() {} },
      setTimeout,
      clearTimeout,
      console,
      ...globals,
    });
    return exports;
  }

  const mod = loadModule(new URL(relativePath, import.meta.url), imports);
  const Root = mod.default;

  function renderNode(node, path) {
    if (node == null || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((child, idx) => renderNode(child, `${path}.${idx}`));
    if (typeof node.type === 'function') {
      const key = `${path}:${node.type.name || 'fn'}:${node.key ?? ''}`;
      let inst = instances.get(key);
      if (!inst) {
        inst = { slots: [] };
        instances.set(key, inst);
      }
      const prevCurrent = current;
      const prevCursor = cursor;
      current = inst;
      cursor = 0;
      let out;
      try {
        out = node.type(node.props);
      } finally {
        current = prevCurrent;
        cursor = prevCursor;
      }
      return renderNode(out, key);
    }
    return {
      ...node,
      props: {
        ...node.props,
        children: renderNode(node.props.children, `${path}.c`),
        label: node.props.label ? renderNode(node.props.label, `${path}.l`) : node.props.label,
      },
    };
  }

  function flush() {
    for (let guard = 0; guard < 12; guard++) {
      dirty = false;
      effects = [];
      tree = renderNode(jsx(Root, props), 'root');
      const queued = effects;
      effects = [];
      for (const run of queued) run();
      if (!dirty) return;
    }
    throw new Error('Render loop did not stabilize');
  }

  function walk(node, match, result = []) {
    if (node == null || typeof node !== 'object') return result;
    if (Array.isArray(node)) {
      node.forEach(item => walk(item, match, result));
      return result;
    }
    if (match(node)) result.push(node);
    walk(node.props?.children, match, result);
    walk(node.props?.label, match, result);
    return result;
  }

  flush();
  return {
    update(nextProps) {
      props = { ...props, ...nextProps };
      flush();
    },
    async settle() {
      await Promise.resolve();
      await Promise.resolve();
      flush();
    },
    nodes(type) {
      return walk(tree, node => node.type === type);
    },
    unmount() {
      for (const inst of instances.values()) {
        for (const slot of inst.slots) slot?.cleanup?.();
      }
    },
  };
}

function textOf(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf(node.props?.children);
}

test('NoteEditor copies normalized full path from title button and resets after timeout or note switch', async () => {
  const copied = [];
  const timers = [];
  let cleared = 0;
  const editor = mountComponent(
    './NoteEditor.tsx',
    { note: { path: '/projects/ValeNote/dev.md', title: 'ValeNote', content: '# Hi' } },
    {
      '../stores/noteStore': {
        useNoteStore: () => ({
          updateNote: async () => {},
          forceUpdateNote: async () => {},
          loadNote: async () => {},
          setDirtyChecker() {},
          clearDirtyChecker() {},
        }),
        ConflictError: class ConflictError extends Error {},
      },
      './MarkdownRenderer': { default: 'MarkdownRenderer' },
      './MarkdownEditor': { default: 'MarkdownEditor' },
      './VersionHistoryDialog': { default: 'VersionHistoryDialog' },
      './AttachmentManagerDialog': { default: 'AttachmentManagerDialog' },
      './ExportDialog': { default: 'ExportDialog' },
      './TableOfContents': { default: 'TableOfContents' },
      '../utils/time': { formatTimestamp: value => String(value) },
      '../utils/clipboard': {
        normalizeNotePath: p => p.replace(/\\/g, '/').replace(/^\/+/, ''),
        copyTextToClipboard: async text => { copied.push(text); },
      },
    },
    {
      setTimeout: (fn, delay) => {
        const id = timers.length + 1;
        timers.push({ id, fn, delay });
        return id;
      },
      clearTimeout: () => { cleared++; },
    },
  );

  const copyButton = () => editor.nodes('IconButton').find(n => n.props['aria-label'] === 'Copy full path');
  const copyTooltip = () => editor.nodes('Tooltip').find(n => n.props.children?.props?.['aria-label'] === 'Copy full path');

  assert.ok(copyButton(), 'Copy full path button should exist next to title');
  assert.equal(copyTooltip().props.title, 'Copy full path (projects/ValeNote/dev.md)');

  await copyButton().props.onClick();
  await editor.settle();
  assert.deepEqual(copied, ['projects/ValeNote/dev.md']);
  assert.equal(copyTooltip().props.title, 'Copied!');
  assert.equal(timers.at(-1).delay, 2000);

  // Switching to another note immediately shows the new note's idle copy state
  editor.update({ note: { path: 'projects/ValeNote/ideas.md', title: 'Ideas', content: '' } });
  assert.equal(copyTooltip().props.title, 'Copy full path (projects/ValeNote/ideas.md)');

  // Clicking again and letting timer expire resets back to idle
  await copyButton().props.onClick();
  await editor.settle();
  assert.equal(copyTooltip().props.title, 'Copied!');
  timers.at(-1).fn();
  await editor.settle();
  assert.equal(copyTooltip().props.title, 'Copy full path (projects/ValeNote/ideas.md)');

  editor.unmount();
  assert.ok(cleared >= 1);
});

test('FileTree context menu shows Copy Full Path only for file nodes and passes full path', async () => {
  const copiedPaths = [];
  const treeItems = [
    { path: 'projects', name: 'projects', type: 'folder' },
    { path: 'projects/ValeNote', name: 'ValeNote', type: 'folder' },
    { path: 'projects/ValeNote/dev.md', name: 'dev.md', type: 'file' },
  ];

  const useFileTreeSource = readFileSync(new URL('./FileTree/useFileTree.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(useFileTreeSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const buildTreeExports = {};
  runInNewContext(outputText, {
    exports: buildTreeExports,
    require: name => {
      if (name === 'react') return { useMemo: f => f(), useState: v => [typeof v === 'function' ? v() : v, () => {}], useCallback: f => f, useEffect() {} };
      if (name === '../../constants') return { containsReservedFolder: () => false };
      throw new Error(`Unexpected import: ${name}`);
    },
    localStorage: { getItem: () => null, setItem() {} },
  });

  const fileTree = mountComponent(
    './FileTree/FileTree.tsx',
    {
      items: treeItems,
      notebooks: [{ name: 'projects', is_public: false }],
      currentNotePath: 'projects/ValeNote/dev.md',
      onFileSelect() {},
      onCreateNotebook() {},
      onCreateFolder() {},
      onCreateFile() {},
      onRename() {},
      onDelete() {},
      onCopy() {},
      onCopyPath: path => copiedPaths.push(path),
      onPaste() {},
      onMove() {},
      onNotebookSettings() {},
      clipboardPath: null,
    },
    {
      'react-dnd': {
        useDrag: () => [{ isDragging: false }, () => {}],
        useDrop: () => [{ isOver: false, canDrop: false }, () => {}],
        DndProvider: 'DndProvider',
      },
      'react-dnd-html5-backend': { HTML5Backend: {} },
      '@mui/x-tree-view/SimpleTreeView': { SimpleTreeView: 'SimpleTreeView' },
      '@mui/x-tree-view/TreeItem': { TreeItem: 'TreeItem' },
      './useFileTree': {
        useFileTree: items => ({
          tree: buildTreeExports.buildTree(items),
          expandedIds: ['projects', 'projects/ValeNote'],
          handleExpandedChange() {},
          expandTo() {},
          collapseNotebooks() {},
        }),
      },
    },
  );

  const itemById = id => fileTree.nodes('TreeItem').find(n => n.props.itemId === id);
  const menuLabels = () => fileTree.nodes('MenuItem').map(item => textOf(item));
  const fakeEvent = { clientX: 10, clientY: 20, preventDefault() {}, stopPropagation() {} };

  // Right-click a file node
  itemById('projects/ValeNote/dev.md').props.onContextMenu(fakeEvent);
  await fileTree.settle();
  assert.ok(menuLabels().includes('Copy Full Path'), 'File context menu should include Copy Full Path');
  assert.equal(fileTree.nodes('Divider').length, 2, 'File context menu should separate Copy, Copy Full Path, and Rename/Delete');

  const copyPathItem = fileTree.nodes('MenuItem').find(item => textOf(item) === 'Copy Full Path');
  copyPathItem.props.onClick();
  await fileTree.settle();
  assert.deepEqual(copiedPaths, ['projects/ValeNote/dev.md']);
  assert.equal(fileTree.nodes('Menu')[0].props.open, false);

  // Right-click a subfolder node
  itemById('projects/ValeNote').props.onContextMenu(fakeEvent);
  await fileTree.settle();
  assert.ok(!menuLabels().includes('Copy Full Path'), 'Folder context menu should not include Copy Full Path');

  // Right-click a notebook node
  itemById('projects').props.onContextMenu(fakeEvent);
  await fileTree.settle();
  assert.ok(!menuLabels().includes('Copy Full Path'), 'Notebook context menu should not include Copy Full Path');

  fileTree.unmount();
});

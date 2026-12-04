import {
  ComponentHost,
  KEY_DATA,
  VM_PARENTS,
  destroyComponent,
  vmWatch,
  For,
  DEFAULT_SLOT_NAME,
  ROOT_NODES,
  renderFunctionComponent,
  handleRenderDone,
  vm,
  watchPathForRender,
} from '../../src';
import { setupRegressionTests, flushUpdates, createHost } from './_helper';

setupRegressionTests();

function mountFor(items: any[], key?: any) {
  const host = createHost();
  const props = vm({
    loop: items,
    key,
    [DEFAULT_SLOT_NAME]: (each: any, h: ComponentHost) => {
      const node = document.createElement('span');
      h[ROOT_NODES].push(node);
      watchPathForRender(each, ['data', 'name'], (v) => (node.dataset.name = String(v)), h);
      watchPathForRender(each, ['index'], (v) => (node.dataset.index = String(v)), h);
      return [node];
    },
  });
  document.body.append(...renderFunctionComponent(host, For as any, props));
  handleRenderDone(host);
  return { host, props };
}

test('For should update when an array element is replaced', async () => {
  const { props } = mountFor(vm([{ id: 1, name: 'a' }]), 'id');
  props.loop[0] = { id: 2, name: 'b' };
  await flushUpdates();
  expect(document.querySelector('span')?.dataset.name).toBe('b');
});

test('unkeyed For should append with the full-array index', async () => {
  const { props } = mountFor(vm([{ name: 'a' }, { name: 'b' }]));
  props.loop.push({ name: 'c' });
  await flushUpdates();
  expect([...document.querySelectorAll('span')].map((n) => n.dataset.index)).toEqual([
    '0',
    '1',
    '2',
  ]);
});

test('unmount releases each and component props while escaped props remain observable', async () => {
  const rows = vm([{ name: 'a' }]);
  const parents = (item: any) => item[VM_PARENTS]?.size ?? 0;
  let saved: any;
  for (let i = 0; i < 10; i++) {
    const host = createHost();
    const attrs = vm({
      loop: rows,
      [DEFAULT_SLOT_NAME]: (each: any, slot: ComponentHost) => {
        saved = vm({ row: each.data });
        const child = new ComponentHost();
        slot[ROOT_NODES].push(child);
        return renderFunctionComponent(
          child,
          (p, h) => {
            const node = document.createElement('span');
            h[ROOT_NODES].push(node);
            watchPathForRender(p, ['row', 'name'], (v) => (node.textContent = String(v)), h);
            return [node];
          },
          saved,
          true,
        );
      },
    });
    document.body.append(...renderFunctionComponent(host, For as any, attrs, true));
    expect(document.querySelector('span')?.textContent).toBe('a');
    destroyComponent(host);
    expect(parents(rows[0])).toBe(1);
    expect(parents(rows)).toBe(0);
  }
  const changes: string[] = [];
  const stop = vmWatch(saved, ['row', 'name'], (v) => changes.push(v));
  rows[0].name = 'b';
  await flushUpdates();
  expect(changes).toEqual(['b']);
  stop();
  expect(parents(rows[0])).toBe(1);
  const replacement = vm({ name: 'c' });
  saved.row = replacement;
  expect(parents(replacement)).toBe(0);
  const owner = vm({ saved });
  const unwatch = vmWatch(owner, ['saved', 'row', 'name'], (v) => changes.push(v));
  replacement.name = 'd';
  await flushUpdates();
  expect(changes).toEqual(['b', 'd']);
  unwatch();
  delete (owner as Partial<typeof owner>).saved;
  expect(parents(replacement)).toBe(0);
});

test('reconnecting saved props preserves the path reported for aliases', async () => {
  const item = vm({ value: 0 });
  const props = vm({ item });
  const other = vm({ item });
  const host = createHost();
  renderFunctionComponent(
    host,
    (_, h) => {
      const node = document.createElement('span');
      h[ROOT_NODES].push(node);
      return [node];
    },
    props,
    true,
  );
  destroyComponent(host, false);
  const state = vm({ view: { props, other } });
  const paths: unknown[] = [];
  const stop = vmWatch(state, 'view', (_v, _old, path) => paths.push(path), { deep: true });
  item.value++;
  await flushUpdates();
  stop();
  expect(paths).toEqual([['view', 'props', 'item', 'value']]);
});

test('keyed insertion releases its row scope when the inserted key is removed', async () => {
  const item = vm({ id: 2, name: 'inserted' });
  const { props } = mountFor(vm([{ id: 1, name: 'first' }]), 'id');
  props.loop.push(item);
  await flushUpdates();
  expect(document.querySelectorAll('span')).toHaveLength(2);
  props.loop.pop();
  await flushUpdates();
  expect(document.querySelectorAll('span')).toHaveLength(1);
  expect((item as any)[VM_PARENTS]?.size).toBe(0);
});

test('a generated props record that vm leaves opaque can be unmounted', () => {
  const props = vm({ constructor: Date });
  const host = createHost();
  renderFunctionComponent(
    host,
    (_, h) => {
      const node = document.createElement('i');
      h[ROOT_NODES].push(node);
      return [node];
    },
    props,
    true,
  );
  expect(() => destroyComponent(host, false)).not.toThrow();
});

test('keyed permutations preserve multi-root row ranges, sibling anchors, and editing focus', async () => {
  const host = createHost();
  const renders: number[] = [];
  const props = vm({
    loop: [1, 2, 3, 4],
    key: KEY_DATA,
    [DEFAULT_SLOT_NAME]: (each: { data: number }, h: ComponentHost) => {
      renders.push(each.data);
      const label = document.createTextNode(String(each.data));
      const input = document.createElement('input');
      h[ROOT_NODES].push(label, input);
      return [label, input];
    },
  });
  const end = document.createElement('footer');
  document.body.append(...renderFunctionComponent(host, For as any, props), end);
  handleRenderDone(host);
  const initial = Array.from(document.body.childNodes).slice(0, 8);
  for (const order of [
    [4, 1, 2, 3],
    [2, 4, 3, 1],
    [1, 2, 3, 4],
  ]) {
    props.loop = order;
    await flushUpdates();
    const expected = order.flatMap((id) => initial.slice(2 * id - 2, 2 * id));
    [...expected, end].forEach((node, i) => expect(document.body.childNodes[i]).toBe(node));
  }
  const editing = initial[7] as HTMLInputElement;
  editing.value = 'draft';
  editing.focus();
  props.loop = [4, 1, 2, 3];
  await flushUpdates();
  expect(document.activeElement).toBe(editing);
  expect(editing.value).toBe('draft');
  expect(renders).toEqual([1, 2, 3, 4]);
});

test('keyed reconciliation moves a distant swap twice and flushes a partial permutation before inserting', async () => {
  const records = Array.from({ length: 32 }, (_, id) => ({ id, name: String(id) }));
  const { props } = mountFor(records, 'id');
  const nodes = [...document.querySelectorAll('span')];
  const parent = document.body;
  const swap = [...records];
  [swap[1], swap[30]] = [swap[30], swap[1]];
  props.loop = swap;
  // Record synchronous DOM changes at delivery, prior to clearing the observer.
  let additions = 0;
  const count = new MutationObserver((changes) => {
    for (const change of changes) additions += change.addedNodes.length;
  });
  count.observe(parent, { childList: true });
  try {
    await flushUpdates();
    expect(additions).toBe(2);
  } finally {
    count.disconnect();
  }
  expect([...parent.children].every((node, i) => node === nodes[swap[i].id])).toBe(true);

  const mixed = [
    swap[0],
    swap[29],
    swap[2],
    { id: 32, name: 'new' },
    ...swap.slice(4, 29),
    swap[1],
    ...swap.slice(30),
  ];
  props.loop = mixed;
  await flushUpdates();
  expect([...parent.querySelectorAll('span')].map((node) => node.dataset.name)).toEqual(
    mixed.map((r) => r.name),
  );
  expect(
    [...parent.children].every((node, i) => mixed[i].id === 32 || node === nodes[mixed[i].id]),
  ).toBe(true);
});

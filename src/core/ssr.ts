import type { FC } from '../jsx';

import { withRenderNodes } from '../util/render-nodes';
import { type BootstrapReturn } from './bootstrap';
import { type Context } from './common';
import {
  ComponentHost,
  destroyComponent,
  handleRenderDone,
  renderFunctionComponent,
} from './component';

const orderAttribute = 'data-jg-order';

// Opaque subtrees (e.g. highlighted Markdown) have no compiler bindings.
function descendants(parent: Element): Node[] {
  const nodes: Node[] = [];
  function visit(root: Node) {
    for (const node of root.childNodes) {
      nodes.push(node);
      if (node.nodeType === 1 && !(node as Element).hasAttribute('data-jg-opaque')) visit(node);
    }
  }
  visit(parent);
  return nodes;
}

/** Render synchronously into an empty container in an isolated server-side DOM realm. */
export function renderToHTML<T extends FC>(
  fc: T,
  container: HTMLElement,
  props?: Parameters<T>[0],
  context?: Context,
) {
  if (container.hasChildNodes()) throw new Error('Expected an empty SSR container');
  const host = new ComponentHost(context);
  const record: Node[] = [];
  try {
    const roots = withRenderNodes({ record, document: container.ownerDocument }, () =>
      renderFunctionComponent(host, fc, props ?? {}),
    );
    container.append(...roots);
    // DOM properties such as input.value do not survive HTML serialization.
    for (const node of record) {
      if (node.nodeName === 'INPUT') {
        const input = node as HTMLInputElement;
        if (input.type !== 'file' && input.defaultValue !== input.value)
          input.defaultValue = input.value;
        input.defaultChecked = input.checked;
      } else if (node.nodeName === 'OPTION') {
        const option = node as HTMLOptionElement;
        option.defaultSelected = option.selected;
      } else if (node.nodeName === 'TEXTAREA') {
        const area = node as HTMLTextAreaElement;
        if (area.value !== area.defaultValue) area.defaultValue = area.value;
      }
    }
    // HTML parsing merges adjacent text and drops empty text. Separators make the node positions
    // reproducible. An empty bound text is reconstructed from its comment before claiming.
    for (const [index, node] of record.entries()) {
      if (node.nodeType !== 3) continue;
      const text = node as Text;
      if (!text.length) {
        const marker = container.ownerDocument.createComment('jg:empty');
        text.replaceWith(marker);
        record[index] = marker;
      } else {
        if (text.previousSibling?.nodeType === 3)
          text.before(container.ownerDocument.createComment('jg:text'));
        if (text.nextSibling?.nodeType === 3)
          text.after(container.ownerDocument.createComment('jg:text'));
      }
    }
    const nodes = descendants(container);
    const positions = new Map(nodes.map((node, i) => [node, i]));
    const order = record.map((node) => {
      const index = positions.get(node);
      if (index === undefined) throw new Error('SSR binding outside its container');
      return index.toString(36);
    });
    container.setAttribute(orderAttribute, order.join('.'));
    return container.outerHTML;
  } finally {
    destroyComponent(host, false);
  }
}

/** Bind a component to the HTML produced by renderToHTML, then run its mount hooks. */
export function hydrate<T extends FC>(
  fc: T,
  container: HTMLElement,
  props?: Parameters<T>[0],
  context?: Context,
) {
  const order = container.getAttribute(orderAttribute);
  if (order === null) throw new Error('Missing Jinge SSR node order');
  const nodes = descendants(container);
  const claim = order
    ? order.split('.').map((entry) => {
        const node = nodes[parseInt(entry, 36)];
        if (!node) throw new Error('Invalid Jinge SSR node position');
        if (node.nodeType === 8 && node.nodeValue === 'jg:empty') {
          const text = container.ownerDocument.createTextNode('');
          node.parentNode!.replaceChild(text, node);
          return text;
        }
        return node;
      })
    : [];
  // A visitor can edit a field while the client bundle is loading. Remember only dirty
  // controls so generated initial property bindings do not overwrite those edits.
  const restore: (() => void)[] = [];
  for (const node of claim) {
    if (node.nodeName === 'INPUT' || node.nodeName === 'TEXTAREA') {
      const field = node as HTMLInputElement | HTMLTextAreaElement;
      const { value } = field;
      if (field.type !== 'file' && value !== field.defaultValue)
        restore.push(() => {
          field.value = value;
        });
      if (node.nodeName === 'INPUT') {
        const input = node as HTMLInputElement;
        const { checked } = input;
        if (checked !== input.defaultChecked)
          restore.push(() => {
            input.checked = checked;
          });
      }
    } else if (node.nodeName === 'SELECT') {
      const select = node as HTMLSelectElement;
      const options = Array.from(select.options);
      if (options.some((option) => option.selected !== option.defaultSelected)) {
        const selected = options.map((option) => option.selected);
        restore.push(() =>
          options.forEach((option, i) => {
            option.selected = selected[i];
          }),
        );
      }
    }
  }
  const host = new ComponentHost(context);
  try {
    withRenderNodes({ claim, index: 0, document: container.ownerDocument }, () =>
      renderFunctionComponent(host, fc, props ?? {}),
    );
    restore.forEach((fn) => fn());
    for (const node of nodes)
      if (node.nodeType === 8 && node.nodeValue === 'jg:text') (node as Comment).remove();
    container.removeAttribute(orderAttribute);
    handleRenderDone(host);
    return host as BootstrapReturn<T>;
  } catch (error) {
    destroyComponent(host, false);
    throw error;
  }
}

export { isHydrating } from '../util/render-nodes';

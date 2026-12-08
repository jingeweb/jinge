// Compiled templates allocate their children before their parents. Record that order on the
// server so a render in the browser can hand each binding its original node immediately.
type RenderNodes = ({ record: Node[] } | { claim: Node[]; index: number }) & { document: Document };
let active: RenderNodes | undefined;

export function withRenderNodes<T>(state: RenderNodes, render: () => T): T {
  const previous = active;
  active = state;
  try {
    const result = render();
    if ('claim' in state && state.index !== state.claim.length)
      throw new Error('Jinge hydration did not consume all rendered nodes');
    return result;
  } finally {
    active = previous;
  }
}

export function renderDocument() {
  return active?.document ?? document;
}

export function isServerRendering() {
  return !!active && 'record' in active;
}

export function isHydrating() {
  return !!active && 'claim' in active;
}

export function renderNode<T extends Node>(name: string, create: () => T): T {
  if (active && 'claim' in active) {
    const index = active.index++;
    const node = active.claim[index];
    if (node?.nodeName !== name)
      throw new Error(
        `Jinge hydration expected ${name} at allocation ${index}, got ${node?.nodeName}`,
      );
    return node as T;
  }
  const node = create();
  if (active && 'record' in active) active.record.push(node);
  return node;
}

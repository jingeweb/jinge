import {
  type FC,
  type ViewModel,
  ROOT_NODES,
  addEvent,
  createEle,
  createTextNode,
  destroyComponent,
  hydrate,
  nextTick,
  onMount,
  onUnmount,
  renderToHTML,
  setTextContent,
  vm,
  watchPathForRender,
} from '../../src';
import { setupRuntimeTests } from '../_helper';

setupRuntimeTests();

test('HTML round trip preserves bindings, adjacent and empty text, dirty inputs and lifecycle', async () => {
  const events: string[] = [];
  const view: FC = (_props, host) => {
    onMount(() => {
      events.push('mount');
    });
    onUnmount(() => {
      events.push('unmount');
    });
    const state = vm({ name: '' }) as ViewModel<{ name: string }>;
    const text = createTextNode();
    watchPathForRender(state, ['name'], (value) => setTextContent(text, value), host);
    const button = createEle('button', 'Hello ', text, '!') as HTMLButtonElement;
    addEvent(button, 'click', () => {
      state.name = 'Jinge';
    });
    const input = createEle('input') as HTMLInputElement;
    input.value = 'from server';
    input.checked = true;
    const area = createEle('textarea') as HTMLTextAreaElement;
    area.value = 'notes';
    host[ROOT_NODES].push(button, input, area);
    return [button, input, area];
  };
  const html = renderToHTML(view, document.createElement('section'));
  expect(events).toEqual([]);
  document.body.innerHTML = html;
  const container = document.body.firstElementChild as HTMLElement;
  const button = container.querySelector('button')!;
  const input = container.querySelector('input')!;
  expect(input.value).toBe('from server');
  expect(container.querySelector('textarea')!.value).toBe('notes');
  expect(input.checked).toBe(true);
  input.value = 'typed before hydration';
  input.checked = false;
  const host = hydrate(view, container);
  expect(events).toEqual(['mount']);
  expect(host[ROOT_NODES][0]).toBe(button);
  expect(input.value).toBe('typed before hydration');
  expect(input.checked).toBe(false);
  button.click();
  await nextTick();
  expect(button.textContent).toBe('Hello Jinge!');
  destroyComponent(host);
  expect(events).toEqual(['mount', 'unmount']);
  expect(container.childNodes.length).toBe(0);
});

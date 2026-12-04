import { vm, vmWatch } from '../../src';
import { cleanupWith, flushUpdates, setupRuntimeTests } from '../_helper';

setupRuntimeTests();

test('indexed and mutable paths preserve callback order across registrations and removals', async () => {
  const state = vm({ a: 0, b: 0 });
  const path = ['b'];
  const calls: string[] = [];
  const record = (name: string) => () => calls.push(name);
  for (let i = 0; i < 32; i++) cleanupWith(vmWatch(state, 'a', () => {}));
  cleanupWith(vmWatch(state, 'b', record('first')));
  cleanupWith(vmWatch(state, record('whole')));
  cleanupWith(vmWatch(state, path, record('mutable')));
  const stop = cleanupWith(vmWatch(state, 'b', record('last')));
  state.b++;
  await flushUpdates();
  expect(calls.splice(0)).toEqual(['first', 'whole', 'mutable', 'last']);

  stop();
  path[0] = 'a';
  cleanupWith(vmWatch(state, 'a', record('added')));
  state.a = 2;
  await flushUpdates();
  expect(calls.splice(0)).toEqual(['whole', 'mutable', 'added']);
  state.b++;
  await flushUpdates();
  expect(calls).toEqual(['first', 'whole']);
});

test('indexed array paths observe whole-array changes after indexed dispatch', async () => {
  const array = vm(Array.from({ length: 40 }, (_, i) => i));
  const calls: number[] = [];
  for (let i = 0; i < array.length; i++) cleanupWith(vmWatch(array, i, () => calls.push(i)));
  array[0] = 100;
  await flushUpdates();
  expect(calls.splice(0)).toEqual([0]);
  array.reverse();
  await flushUpdates();
  expect(calls).toEqual(Array.from({ length: 40 }, (_, i) => i));
});

test('promotes and shrinks a bucket after indexing a homogeneous group', async () => {
  const state = vm({ a: 0, b: 0 });
  for (let i = 0; i < 40; i++) cleanupWith(vmWatch(state, 'a', () => {}));
  state.b++; // indexes the uniform group before b has a watcher
  const calls: string[] = [];
  const first = cleanupWith(vmWatch(state, 'b', () => calls.push('first')));
  state.b++;
  await flushUpdates();
  expect(calls.splice(0)).toEqual(['first']);
  const second = cleanupWith(vmWatch(state, 'b', () => calls.push('second')));
  state.b++;
  await flushUpdates();
  expect(calls.splice(0)).toEqual(['first', 'second']);
  first();
  state.b++;
  await flushUpdates();
  expect(calls.splice(0)).toEqual(['second']);
  second();
  state.b++;
  await flushUpdates();
  expect(calls).toEqual([]);
});

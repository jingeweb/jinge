import {
  GlobalViewModelWeakMap,
  VM_PARENTS,
  VM_RAW,
  VM_WATCHERS,
  isViewModel,
  type PropertyPathItem,
  type ViewModel,
  type ViewModelParents,
} from './core';

// A retired record can still be read, written, watched or attached to another
// VM. Store its outgoing links here only while no observer can reach it.
const retired = new WeakMap<ViewModel, ViewModelParents | null>();
const ORDER = Symbol('parent order');
type ParentKeys = Set<PropertyPathItem> & { [ORDER]?: number };
let nextOrder = 0;

// Path callbacks can report a different alias if the parent order changes.
// Stamp the current parent groups only when a link first leaves the live map.
// New groups are appended and form its unstamped suffix.
function rememberOrder(child: ViewModel, keys: ParentKeys) {
  if (keys[ORDER] !== undefined) return;
  child[VM_PARENTS]?.forEach((live: ParentKeys) => {
    live[ORDER] ??= ++nextOrder;
  });
  keys[ORDER] ??= ++nextOrder;
}

export function retireProps(vm: ViewModel) {
  if (!isViewModel(vm)) return;
  if (!retired.has(vm)) retired.set(vm, null);
  suspendUnusedProps(vm);
}

export function suspendUnusedProps(vm: ViewModel) {
  if (retired.get(vm) !== null || vm[VM_PARENTS]?.size || vm[VM_WATCHERS]?.size) return;
  const raw = vm[VM_RAW];
  if (Object.getPrototypeOf(raw) !== Object.prototype) return;
  const edges: ViewModelParents = new Map();
  for (const key of Object.keys(raw)) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, key)!;
    if (!('value' in descriptor)) return; // Keep user-defined accessors live.
    const value = descriptor.value;
    const child = GlobalViewModelWeakMap.get(value) ?? (isViewModel(value) ? value : undefined);
    const keys = child?.[VM_PARENTS]?.get(vm);
    if (keys) edges.set(child!, keys);
  }
  retired.set(vm, edges);
  for (const [child, keys] of edges) {
    rememberOrder(child, keys);
    child[VM_PARENTS]!.delete(vm);
    suspendUnusedProps(child);
  }
}

export function resumeProps(vm: ViewModel) {
  const edges = retired.get(vm);
  if (!edges) return;
  retired.set(vm, null);
  for (const [child, keys] of edges) {
    const live = (child[VM_PARENTS] ??= new Map());
    const order = (keys as ParentKeys)[ORDER]!;
    const later: [ViewModel, ParentKeys][] = [];
    for (const entry of live) {
      if (((entry[1] as ParentKeys)[ORDER] ?? Infinity) > order) later.push(entry);
    }
    live.set(vm, keys);
    for (const [parent, props] of later) {
      live.delete(parent);
      live.set(parent, props);
    }
    resumeProps(child);
  }
}

export function addParent(child: ViewModel, parent: ViewModel, property: PropertyPathItem) {
  const dormant = retired.get(parent);
  const map = dormant ?? (child[VM_PARENTS] ??= new Map());
  const key = dormant ? child : parent;
  let props = map.get(key);
  if (!props) {
    props = new Set();
    map.set(key, props);
    if (dormant) rememberOrder(child, props);
  }
  props.add(property);
  if (!dormant) resumeProps(child);
}

export function removeParent(child: ViewModel, parent: ViewModel, property: PropertyPathItem) {
  const dormant = retired.get(parent);
  const map = dormant ?? child[VM_PARENTS];
  const key = dormant ? child : parent;
  const props = map?.get(key);
  if (!props) return;
  props.delete(property);
  if (!props.size) {
    map!.delete(key);
    if (!dormant && !map!.size) suspendUnusedProps(child);
  }
}

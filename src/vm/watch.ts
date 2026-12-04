import { type AnyObj, clearImmediate, isFunction, isObject, noopFn, setImmediate } from '../util';
import {
  type PropertyPathItem,
  VM_PARENTS,
  VM_RAW,
  VM_WATCHERS,
  type ViewModel,
  isViewModel,
} from './core';
import { resumeProps, suspendUnusedProps } from './relations';

export const VM_WATCHER_PATH = Symbol('PATH');
export const VM_WATCHER_VALUE = Symbol('VALUE');
export const VM_WATCHER_IS_DEEP = Symbol('IS_DEEP');
export const VM_WATCHER_LISTENER = Symbol('LISTENER');
export const VM_WATCHER_IMM = Symbol('IMM');
export type WatchHandler<T = any> = (
  newValue: T,
  oldValue: T | undefined,
  propertyPath?: PropertyPathItem[],
) => void;
// Only paths privately owned by the caller can be indexed. Public path arrays
// may change between writes and must continue through the full path matcher.
const FIXED_ROOT = Symbol('FIXED_ROOT');

export interface Watcher<T = any> {
  [FIXED_ROOT]?: PropertyPathItem;
  [VM_RAW]?: ViewModel;
  [VM_WATCHER_PATH]?: PropertyPathItem[];
  [VM_WATCHER_VALUE]?: T;
  [VM_WATCHER_LISTENER]?: WatchHandler<T>;
  [VM_WATCHER_IS_DEEP]: boolean;
  [VM_WATCHER_IMM]: {
    i: number;
    /**
     * 发生变更的路径，undefined 代表初始无变更，null 代表直接深度 watch 对象无变更 path。
     */
    p?: PropertyPathItem[] | null;
  };
}

// Keep small components on the ordinary Set. Large VMs build the index on
// demand. An unknown path must always be checked; when both buckets match,
// the original Set preserves callback registration order without a sorted merge.
type RootKey = PropertyPathItem | undefined;
type Bucket = Set<Watcher> | Watcher;

class WatcherSet extends Set<Watcher> {
  declare private groups?: Map<RootKey, Bucket> | { root: RootKey };

  forChange(key?: PropertyPathItem): Bucket | undefined {
    if (key === undefined || this.size < 32) return this;
    if (!this.groups) {
      const root = this.values().next().value![FIXED_ROOT];
      this.groups = { root };
      for (const watcher of this) {
        if (watcher[FIXED_ROOT] !== root) {
          const groups = new Map<RootKey, Bucket>();
          for (const item of this) this.index(groups, item);
          this.groups = groups;
          break;
        }
      }
    }
    if (!(this.groups instanceof Map)) {
      return this.groups.root === undefined || this.groups.root === key ? this : undefined;
    }
    const fixed = this.groups.get(key);
    const dynamic = this.groups.get(undefined);
    return fixed && dynamic ? this : (fixed ?? dynamic);
  }

  private index(groups: Map<RootKey, Bucket>, watcher: Watcher) {
    const key = watcher[FIXED_ROOT];
    const bucket = groups.get(key);
    if (bucket instanceof Set) bucket.add(watcher);
    else if (bucket && bucket !== watcher) groups.set(key, new Set([bucket, watcher]));
    else groups.set(key, watcher);
  }

  override add(watcher: Watcher) {
    if (this.groups instanceof Map) this.index(this.groups, watcher);
    else if (this.groups && this.groups.root !== watcher[FIXED_ROOT]) this.groups = undefined;
    return super.add(watcher);
  }

  override delete(watcher: Watcher) {
    if (this.groups instanceof Map) {
      const key = watcher[FIXED_ROOT];
      const bucket = this.groups.get(key);
      if (bucket instanceof Set) {
        bucket.delete(watcher);
        if (!bucket.size) this.groups.delete(key);
        else if (bucket.size === 1) this.groups.set(key, bucket.values().next().value!);
      } else if (bucket === watcher) this.groups.delete(key);
    }
    const deleted = super.delete(watcher);
    if (this.size < 32) this.groups = undefined;
    return deleted;
  }

  override clear() {
    this.groups = undefined;
    super.clear();
  }
}

export function destoryWatcher(watcher: Watcher) {
  watcher[VM_RAW] = undefined;
  watcher[VM_WATCHER_LISTENER] = undefined;
  watcher[VM_WATCHER_VALUE] = undefined;
  const imm = watcher[VM_WATCHER_IMM];
  clearImmediate(imm.i);
  imm.p = undefined;
}
export function getValueByPath(target: unknown, path?: PropertyPathItem[]) {
  if (!path?.length) return target;
  if (!isObject(target) && typeof target !== 'function') return undefined;
  let idx = 0;
  let val = (target as AnyObj)[path[idx]];
  while (idx < path.length - 1) {
    // Intermediate primitives support ordinary JS property reads, including
    // falsy values such as '', 0 and false. Only nullish values stop the path.
    if (val === null || val === undefined) return undefined;
    idx++;
    val = val[path[idx]];
  }
  return val;
}

/**
 * watch view-model by property path.
 * TODO: watchPath 能实现深度的基于 keyof 的类型严格的 Property Path 么？
 */
export function watchPath(
  vm: ViewModel,
  handler: WatchHandler,
  propertyPath?: PropertyPathItem[],
  deep?: boolean,
  immediate?: boolean,
  fixedPath = false,
) {
  const val = propertyPath ? getValueByPath(vm, propertyPath) : vm;

  if (immediate) {
    handler(val, undefined);
  }
  return isViewModel(vm) ? innerWatchPath(vm, val, handler, propertyPath, deep, fixedPath) : noopFn;
}
export function innerWatchPath(
  vm: ViewModel,
  val: unknown,
  handler: WatchHandler,
  path?: PropertyPathItem[],
  deep?: boolean,
  fixedPath = false,
) {
  let watchers = vm[VM_WATCHERS];
  watchers ??= vm[VM_WATCHERS] = new WatcherSet();
  const watcher: Watcher = {
    [VM_RAW]: vm,
    [VM_WATCHER_PATH]: path,
    [VM_WATCHER_VALUE]: val,
    [VM_WATCHER_LISTENER]: handler,
    [VM_WATCHER_IS_DEEP]: !!deep,
    [VM_WATCHER_IMM]: { i: 0, p: undefined },
  };
  if (fixedPath) watcher[FIXED_ROOT] = path?.[0];
  watchers.add(watcher);
  if (watchers.size === 1) resumeProps(vm);
  return () => {
    const target = watcher[VM_RAW];
    watchers.delete(watcher);
    destoryWatcher(watcher);
    if (target && !watchers.size) suspendUnusedProps(target);
  };
}
export type UnwatchFn = () => void;
export interface WatchOptions {
  /** 是否立即执行监听回调函数，默认 false。 */
  immediate?: boolean;
  /** 是否深度监听该值，默认 false。 */
  deep?: boolean;
}
/** 监听 vm 对象的 property 属性的变更。 */
export function vmWatch<T extends object, P extends keyof T>(
  vm: T,
  property: P,
  handler: WatchHandler<T[P]>,
  options?: WatchOptions,
): UnwatchFn;
/** 深度监听 vm 对象的任何变更 */
export function vmWatch<T extends object>(
  vm: T,
  handler: WatchHandler<T>,
  options?: { immediate?: boolean },
): UnwatchFn;
/** 监听 vm 对象上的 property path 属性，即多层的子对象的属性。 */
export function vmWatch<T extends object>(
  vm: T,
  propertyPath: PropertyPathItem[],
  handler: WatchHandler<any>,
  options?: WatchOptions,
): UnwatchFn;
export function vmWatch(vm: any, propOrPathOrHanlder: any, optionsOrHandler?: any, options?: any) {
  if (isFunction(propOrPathOrHanlder)) {
    return watchPath(vm, propOrPathOrHanlder, undefined, true, optionsOrHandler?.immediate);
  } else if (Array.isArray(propOrPathOrHanlder)) {
    return watchPath(vm, optionsOrHandler, propOrPathOrHanlder, options?.deep, options?.immediate);
  } else {
    return watchPath(
      vm,
      optionsOrHandler,
      [propOrPathOrHanlder],
      options?.deep,
      options?.immediate,
      true,
    );
  }
}

function notifyWatcher(watcher: Watcher, changedPath?: PropertyPathItem[]) {
  const listener = watcher[VM_WATCHER_LISTENER];
  const vm = watcher[VM_RAW];
  if (!vm || !listener) {
    // 如果 Watcher 已经被销毁，忽略
    return;
  }

  const watchPath = watcher[VM_WATCHER_PATH];
  if (!watchPath?.length) {
    // 如果 watch 的 path 为空，说明是深度 watch 当前 ViewModel，直接触发 listener
    const imm = watcher[VM_WATCHER_IMM];
    if (imm.i > 0) clearImmediate(imm.i);
    imm.i = setImmediate(() => {
      listener(vm, vm, changedPath);
    });
    imm.p = null;
    return;
  }
  const clen = changedPath?.length ?? 0;
  // console.log('check', changedPath, watchPath);
  // 不论是否是深度 watch，如果发生变化的 changedPath 是监听的 watchPath 的前缀，则监听的 watchPath 都可能发生变化，需要检测和触发 listener
  let match =
    clen === 0 ||
    (clen <= watchPath.length && changedPath && !changedPath.some((v, i) => v !== watchPath[i]));
  if (!match && watcher[VM_WATCHER_IS_DEEP]) {
    // 如果是深度 watch，且监听 watchPath 是发生变化的 changedPath 的前缀，说明发生变化的是深度监听对象的子元素，需要触发 listener
    if (clen > watchPath.length && changedPath && !watchPath.some((v, i) => changedPath[i] !== v)) {
      match = true;
    }
  }
  if (!match) {
    return;
  }

  const imm = watcher[VM_WATCHER_IMM];
  if (imm.i > 0) clearImmediate(imm.i);
  // 在某次 tick 中，如果只发生一次变更，则变更的 changedPath 就是对外 emit change 时的路径。
  // 但如果发生多次变更，会通过 setImmediate 来 debounce，只对外 emit  一次变更，
  //   这种情况下，始终保存路径最短的一次 changedPath 最终向外传递。如果两个 changedPath 的路径长度一样，
  //   则使用最先发生变更的 changedPath。
  // Vue 的 watch 没有 changedPath 这个属性，因此业界没有可参考的标准方案。
  // Jinge 框架引入 changedPath 是为了提供更精细化的数据变更监控，特别是在深度监听的场景下，以支撑 For 组件，以及其它可能的应用场景。
  if (!changedPath) {
    imm.p = null;
  } else if (imm.p === undefined) {
    imm.p = changedPath;
  } else if (imm.p !== null && changedPath.length < imm.p.length) {
    imm.p = changedPath;
  }
  imm.i = setImmediate(() => {
    const deep = watcher[VM_WATCHER_IS_DEEP];
    const oldValue = watcher[VM_WATCHER_VALUE];
    const newValue = getValueByPath(vm, watchPath);
    if (newValue !== oldValue) {
      watcher[VM_WATCHER_VALUE] = newValue;
    }
    // 如果是深度监听，则不论新旧数据的引用是否相同，都触发向外传递消息。
    if (deep || newValue !== oldValue) {
      listener(newValue, oldValue, imm.p ?? undefined);
    }
    imm.i = 0;
    imm.p = undefined;
  });
}

function handleVmChange(
  vm: ViewModel,
  changedPath?: PropertyPathItem[],
  notifyingParents?: ViewModel[],
) {
  // 用数组栈记录当前通知链，遇到重复对象就停止，避免循环引用导致无限通知。
  // 只检查当前路径，保证共享对象经其他父路径的通知仍能正常传播。
  if (notifyingParents?.includes(vm)) return;
  const watchers = vm[VM_WATCHERS];
  const candidates =
    watchers instanceof WatcherSet ? watchers.forChange(changedPath?.[0]) : watchers;
  if (candidates instanceof Set)
    candidates.forEach((watcher) => notifyWatcher(watcher, changedPath));
  else if (candidates) notifyWatcher(candidates, changedPath);
  const parents = vm[VM_PARENTS];
  if (!parents?.size) return;
  const path = notifyingParents ?? [];
  path.push(vm);
  try {
    parents.forEach((props, parent) => {
      props.forEach((prop) => {
        handleVmChange(parent, changedPath ? [prop, ...changedPath] : [prop], path);
      });
    });
  } finally {
    path.pop();
  }
}
export function notifyVmPropChange(vm: ViewModel, prop: PropertyPathItem) {
  handleVmChange(vm, [prop]);
}
export function notifyVmArrayChange(vm: ViewModel) {
  handleVmChange(vm);
}

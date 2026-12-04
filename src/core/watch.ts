import { intlWatchLocale, t } from '../intl';
import {
  arrayEqual,
  clearImmediate,
  isFunction,
  isUndefined,
  registerEvent,
  setImmediate,
} from '../util';
import {
  type PropertyPathItem,
  VM_RAW,
  VM_WATCHER_VALUE,
  type ViewModel,
  getValueByPath,
  innerWatchPath,
} from '../vm';
import { type ComponentHost, addUnmountFn } from './component';

////// 这个文件里的函数都是用于给编译器转译 tsx 时使用的 Component 的 watch 函数。 /////
////// 业务中请直接使用 `watch` 函数进行 Component 或 ViewModel 的监听。        /////

export function watchForRender(
  watcher: Pick<
    ViewWatcher,
    typeof VM_WATCHER_DESTROY | typeof VM_WATCHER_PARENT | typeof VM_WATCHER_VALUE
  >,
  renderFn: (v: unknown) => void,
  hostComponent: ComponentHost,
) {
  watcher[VM_WATCHER_PARENT] = {
    [VM_WATCHER_NOTIFY]: renderFn,
  };
  renderFn(watcher[VM_WATCHER_VALUE]);

  addUnmountFn(hostComponent, () => watcher[VM_WATCHER_DESTROY]());
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function wrapEventBind($ele: any, eventName: any, capture: boolean) {
  let dereg: (() => void) | undefined = undefined;
  return (handler: unknown) => {
    if (dereg) {
      dereg();
      dereg = undefined;
    }
    if (isFunction(handler)) {
      dereg = registerEvent($ele, eventName, handler, capture);
    }
  };
}

/**
 * 给编译器使用的 dom 元素的事件绑定器。会记住上一次绑定的事件，再次绑定时先解绑上一次绑定的。
 * 用于当 dom 元素的事件属性的值是非函数时，搭配 ExprWatcher 等进行动态绑定。
 */
export function watchForDOMEventBind(
  watcher: Pick<
    ViewWatcher,
    typeof VM_WATCHER_DESTROY | typeof VM_WATCHER_PARENT | typeof VM_WATCHER_VALUE
  >,
  $ele: Element | Window | Document,
  eventName: string,
  capture: boolean,
  hostComponent: ComponentHost,
) {
  const bindEvent = wrapEventBind($ele, eventName, capture);
  watcher[VM_WATCHER_PARENT] = {
    [VM_WATCHER_NOTIFY]: bindEvent,
  };
  bindEvent(watcher[VM_WATCHER_VALUE]);

  addUnmountFn(hostComponent, () => {
    bindEvent(undefined); // 通过 bind undefined 来销毁旧的监听。
    watcher[VM_WATCHER_DESTROY]();
  });
}

/**
 * watchForDOMEventBind 的简化版本，用于最简单的诸如 {props.a.b.c} 这样的纯 path 的表达式事件属性的监控。
 */
export function watchPathForDOMEventBind(
  target: ViewModel,
  path: PropertyPathItem[],
  $ele: Element | Window | Document,
  eventName: string,
  capture: boolean,
  hostComponent: ComponentHost,
) {
  if (!target) {
    return;
  }
  const bindEvent = wrapEventBind($ele, eventName, capture);
  const val = getValueByPath(target, path);
  bindEvent(val);
  if (isUndefined(target[VM_RAW])) {
    return;
  }
  const unwatch = innerWatchPath(target, val, bindEvent, path, true);
  addUnmountFn(hostComponent, () => {
    bindEvent(undefined); // 通过 bind undefined 来销毁旧的监听。
    unwatch();
  });
}

/**
 * 用于最简单的诸如 {this.a.b.c} 这样的纯 path 的表达式的监控。同时也支持附带了简单 `!` 运算符的情况。
 * @param notOp 0 代表不进行 bool 转换，1 代表一次(!运算，例如 `<button disabled={!this.submitting} />`，2代表两次（!!运算，例如 `<button disabled={!!this.submitting} />`)
 */
export function watchPathForRender2(
  target: ViewModel,
  path: PropertyPathItem[],
  renderFn: (v: unknown) => void,
  notOp: number,
  hostComponent: ComponentHost,
) {
  if (!target) {
    renderFn(undefined);
    return;
  }

  const val = getValueByPath(target, path);
  const innerRenderFn =
    notOp === 1
      ? (v: unknown) => renderFn(!v)
      : notOp === 2
        ? (v: unknown) => renderFn(!!v)
        : renderFn;
  innerRenderFn(val);
  if (isUndefined(target[VM_RAW])) {
    return;
  }
  addUnmountFn(hostComponent, innerWatchPath(target, val, innerRenderFn, path, true));
}

/**
 * 用于最简单的诸如 {this.a.b.c} 这样的纯 path 的表达式的监控。
 */
export function watchPathForRender(
  target: ViewModel,
  path: PropertyPathItem[],
  renderFn: (v: unknown) => void,
  hostComponent: ComponentHost,
) {
  watchPathForRender2(target, path, renderFn, 0, hostComponent);
}

const VM_WATCHER_PARENT = Symbol('PARENT');
const VM_WATCHER_NOTIFY = Symbol('NOTIFY');
const VM_WATCHER_DESTROY = Symbol('DESTROY');
interface ViewWatcher {
  [VM_WATCHER_DESTROY]: () => void;
  [VM_WATCHER_NOTIFY]: (v: unknown) => void;
  [VM_WATCHER_PARENT]: ParentWatcher;
  [VM_WATCHER_VALUE]?: unknown;
}
type ParentWatcher = Pick<ViewWatcher, typeof VM_WATCHER_NOTIFY>;
export function PathWatcher(
  target: ViewModel,
  path: PropertyPathItem[],
  deep = false,
  fixedPath = false,
): ViewWatcher {
  let val = getValueByPath(target, path);

  let parent: ParentWatcher | undefined = undefined;
  const unwatchFn = !isUndefined(target?.[VM_RAW])
    ? innerWatchPath(
        target,
        val,
        (v) => {
          val = v;
          parent?.[VM_WATCHER_NOTIFY](v);
        },
        path,
        deep,
        fixedPath,
      )
    : undefined;

  return {
    [VM_WATCHER_DESTROY]() {
      parent = undefined;
      unwatchFn?.();
    },
    get [VM_WATCHER_VALUE]() {
      return val;
    },
    set [VM_WATCHER_PARENT](v: ParentWatcher) {
      parent = v;
    },
  } as ViewWatcher;
}
/** A member call observes receiver identity and method replacement, never receiver contents. */
export function MethodPathWatcher(
  target: ViewModel,
  path: (PropertyPathItem | ViewWatcher)[],
  optionalReceiver = false,
  optionalCall = false,
): ViewWatcher {
  if (!path.length) throw new Error('A method path must include a property');
  const objectPath = path.slice(0, -1);
  const objectWatcher = objectPath.some((part) => typeof part === 'object')
    ? DymPathWatcher(target, objectPath)
    : PathWatcher(target, objectPath as PropertyPathItem[]);
  const last = path[path.length - 1];
  const keyWatcher = typeof last === 'object' ? last : undefined;
  let object = objectWatcher[VM_WATCHER_VALUE];
  let key = (keyWatcher ? keyWatcher[VM_WATCHER_VALUE] : last) as PropertyPathItem;
  let method: unknown;
  let boundObject: unknown, boundMethod: unknown;
  let value: unknown;
  let parent: ParentWatcher | undefined;
  let stopMethod: (() => void) | undefined;
  let destroyed = false,
    initialized = false;
  function update() {
    if (initialized && Object.is(boundObject, object) && Object.is(boundMethod, method)) return;
    initialized = true;
    boundObject = object;
    boundMethod = method;
    // Capture a pair, so an already-returned function never changes its receiver later.
    const receiver = object,
      fn = method;
    value =
      (optionalReceiver && receiver == null) || (optionalCall && receiver != null && fn == null)
        ? undefined
        : (...args: unknown[]) =>
            Reflect.apply(fn as (...args: unknown[]) => unknown, receiver, args);
    parent?.[VM_WATCHER_NOTIFY](value);
  }
  function rebind() {
    stopMethod?.();
    stopMethod = undefined;
    method = object == null ? undefined : (object as Record<PropertyKey, unknown>)[key];
    const vm = object as ViewModel | undefined;
    if (!isUndefined(vm?.[VM_RAW])) {
      stopMethod = innerWatchPath(
        vm!,
        method,
        (next) => {
          if (destroyed) return;
          method = next;
          update();
        },
        [key],
        false,
      );
    }
    update();
  }
  try {
    rebind();
  } catch (error) {
    objectWatcher[VM_WATCHER_DESTROY]();
    keyWatcher?.[VM_WATCHER_DESTROY]();
    throw error;
  }
  objectWatcher[VM_WATCHER_PARENT] = {
    [VM_WATCHER_NOTIFY]() {
      if (destroyed) return;
      const next = objectWatcher[VM_WATCHER_VALUE];
      if (Object.is(next, object)) return;
      object = next;
      rebind();
    },
  };
  if (keyWatcher)
    keyWatcher[VM_WATCHER_PARENT] = {
      [VM_WATCHER_NOTIFY]() {
        if (destroyed) return;
        const next = keyWatcher[VM_WATCHER_VALUE] as PropertyPathItem;
        if (Object.is(next, key)) return;
        key = next;
        rebind();
      },
    };
  return {
    get [VM_WATCHER_VALUE]() {
      return value;
    },
    set [VM_WATCHER_PARENT](next: ParentWatcher) {
      parent = next;
    },
    [VM_WATCHER_DESTROY]() {
      if (destroyed) return;
      destroyed = true;
      parent = undefined;
      stopMethod?.();
      stopMethod = undefined;
      objectWatcher[VM_WATCHER_DESTROY]();
      keyWatcher?.[VM_WATCHER_DESTROY]();
      object = method = boundObject = boundMethod = value = undefined;
    },
  } as ViewWatcher;
}
export function ExprWatcher(path: ViewWatcher[], fn: (...args: unknown[]) => void) {
  let val = fn(...path.map((w) => w[VM_WATCHER_VALUE]));
  let parent: ParentWatcher | undefined = undefined;
  let imm = 0;
  const update = () => {
    imm = 0;
    const newVal = fn(...path.map((w) => w[VM_WATCHER_VALUE]));
    if (newVal !== val) {
      val = newVal;
      parent?.[VM_WATCHER_NOTIFY](val);
    }
  };
  const rtn = {
    [VM_WATCHER_DESTROY]() {
      path.forEach((w) => w[VM_WATCHER_DESTROY]());
      parent = undefined;
      if (imm > 0) {
        clearImmediate(imm);
        imm = 0;
      }
    },
    get [VM_WATCHER_VALUE]() {
      return val;
    },
    set [VM_WATCHER_PARENT](v: ParentWatcher) {
      parent = v;
    },
    [VM_WATCHER_NOTIFY]() {
      if (imm > 0) clearImmediate(imm);
      imm = setImmediate(update);
    },
  } as ViewWatcher;
  path.forEach((w) => (w[VM_WATCHER_PARENT] = rtn));
  return rtn;
}

export function DymPathWatcher(
  target: ViewModel,
  path: (PropertyPathItem | ViewWatcher)[],
  deep?: boolean,
) {
  let innerPath = path.map((p) => (typeof p === 'object' ? (p[VM_WATCHER_VALUE] as string) : p));
  let val = getValueByPath(target, innerPath);
  let parent: ParentWatcher | undefined = undefined;
  const __innerW = () => {
    return innerWatchPath(
      target,
      val,
      (v) => {
        val = v;
        parent?.[VM_WATCHER_NOTIFY](v);
      },
      innerPath,
      deep,
    );
  };
  let unwatchFn = !isUndefined(target?.[VM_RAW]) ? __innerW() : undefined;
  let destroyed = false;
  const rtn = {
    [VM_WATCHER_DESTROY]() {
      if (destroyed) return;
      destroyed = true;
      parent = undefined;
      unwatchFn?.();
      unwatchFn = undefined;
      path.forEach((p) => {
        if (typeof p === 'object') p[VM_WATCHER_DESTROY]();
      });
    },
    get [VM_WATCHER_VALUE]() {
      return val;
    },
    set [VM_WATCHER_PARENT](v: ParentWatcher) {
      parent = v;
    },
    [VM_WATCHER_NOTIFY]() {
      if (destroyed) return;
      const newPath = path.map((p) =>
        typeof p === 'object' ? (p[VM_WATCHER_VALUE] as string) : p,
      );
      if (arrayEqual(newPath, innerPath)) {
        return;
      }
      innerPath = newPath;
      const newVal = getValueByPath(target, innerPath);
      if (newVal !== val) {
        val = newVal;
        parent?.[VM_WATCHER_NOTIFY](val);
      }
      unwatchFn?.();
      if (!destroyed && !isUndefined(target?.[VM_RAW])) unwatchFn = __innerW();
    },
  } as ViewWatcher;
  path.forEach((p) => {
    if (typeof p === 'object') {
      p[VM_WATCHER_PARENT] = rtn;
    }
  });
  return rtn;
}

export function IntlWatcher(key: string, params: Record<string, unknown>, defaultText?: string) {
  let val = t(key, params as any, defaultText as any);
  let parent: ParentWatcher | undefined = undefined;
  const unwatchFn = intlWatchLocale(() => {
    const v = t(key, params as any, defaultText as any);
    val = v;
    parent?.[VM_WATCHER_NOTIFY](v);
  });

  return {
    [VM_WATCHER_DESTROY]() {
      parent = undefined;
      unwatchFn?.();
    },
    get [VM_WATCHER_VALUE]() {
      return val;
    },
    set [VM_WATCHER_PARENT](v: ParentWatcher) {
      parent = v;
    },
  } as ViewWatcher;
}

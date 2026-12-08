/**
 * setImmediate polyfill only for modern browsers
 */
import { isString, isUndefined } from './type';
declare global {
  interface Window {
    setImmediate(callback: () => void): number;
    clearImmediate(immediate: number): void;
  }
}

// Node's native setImmediate returns an object; VM scheduling uses numeric cancellation handles.
const scheduler: Partial<Pick<Window, 'queueMicrotask' | 'setImmediate' | 'clearImmediate'>> =
  typeof window === 'undefined' ? { queueMicrotask } : window;
if (isUndefined(scheduler.setImmediate))
  (function setImmediatePolyfill() {
    let nextHandle = 1; // Spec says greater than zero
    const tasksByHandle = new Map<number, () => void>();

    function runIfPresent(handle: number): void {
      try {
        const fn = tasksByHandle.get(handle);
        if (fn) {
          tasksByHandle.delete(handle);
          fn();
        }
      } catch (ex) {
        console.error(ex);
      }
    }
    function clearImmediateFallback(handle: number): void {
      tasksByHandle.delete(handle);
    }
    scheduler.clearImmediate = clearImmediateFallback;
    if (!isUndefined(scheduler.queueMicrotask)) {
      // 绝大部分现代浏览器都支持 queueMicrotask: https://caniuse.com/?search=queueMicrotask
      scheduler.setImmediate = function setImmediateFallback(callback: () => void) {
        const handle = nextHandle++;
        tasksByHandle.set(handle, callback);
        scheduler.queueMicrotask!(() => {
          runIfPresent(handle);
        });
        return handle;
      };
    } else {
      const PREFIX = `setImmediate$${Date.now().toString(32)}${Math.floor(Math.random() * 0xffffff).toString(32)}$`;
      scheduler.setImmediate = function setImmediateFallback(callback: () => void): number {
        const handle = nextHandle++;
        tasksByHandle.set(handle, callback);

        window.postMessage(`${PREFIX}${handle}`);
        // console.log('siiii', callback);
        return handle;
      };
      window.addEventListener('message', (ev) => {
        if (ev.source !== window || !isString(ev.data) || !ev.data.startsWith(PREFIX)) {
          return;
        }
        runIfPresent(parseInt(ev.data.slice(PREFIX.length)));
      });
    }
  })();
export const setImmediate = scheduler.setImmediate!;
export const clearImmediate = scheduler.clearImmediate!;

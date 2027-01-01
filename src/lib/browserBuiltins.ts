/**
 * Keeps `getOwnPropertyDescriptor` the browser's own in the admin app (SHELL-R66).
 *
 * An extension or antivirus can replace it in every page. On 1 January 2027 one on
 * a club's computer did so with code that called itself without end: React calls
 * this function for every input it creates, so Closing Stock could not be drawn.
 *
 * Runs inline in the head, before the app draws anything. It takes the browser's
 * own function and puts it behind a property that quietly ignores later
 * replacements. When it was replaced already, it takes the one of an empty frame,
 * or builds the same from `Reflect` or `Object.getOwnPropertyDescriptors`. When
 * none of them is the browser's own, or anything fails, the page is left as it is.
 *
 * A string, not a function, so no build step can change what runs.
 */
export const KEEP_BROWSER_BUILTINS_SCRIPT = `(function () {
  try {
    var name = 'getOwnPropertyDescriptor';
    var all = 'getOwnPropertyDescriptors';
    var source = Function.prototype.toString;
    var has = Object.prototype.hasOwnProperty;
    // The browser's own reads as native code and, unlike a written function, has no prototype.
    var own = function (fn, called) {
      try {
        return typeof fn === 'function' && !has.call(fn, 'prototype')
          && source.call(fn).replace(/\\s+/g, ' ') === 'function ' + called + '() { [native code] }';
      } catch (error) { return false; }
    };
    // Code that hides itself can still pass for it, so it also has to work.
    var works = function (fn) {
      try {
        return own(fn, name) && fn({ a: 1 }, 'a').value === 1
          && (typeof HTMLInputElement !== 'function' || typeof fn(HTMLInputElement.prototype, 'value').set === 'function');
      } catch (error) { return false; }
    };
    var from = function (read) {
      return function (target, key) {
        if (target === null || target === undefined) throw new TypeError('Cannot convert undefined or null to object');
        return read(Object(target), key);
      };
    };
    var ofObject = Object[name];
    var ofReflect = Reflect[name];
    var list = Object[all];
    if (!works(ofObject) || !works(ofReflect)) {
      var frame = document.createElement('iframe');
      frame.style.display = 'none';
      document.documentElement.appendChild(frame);
      try {
        var clean = frame.contentWindow;
        if (!works(ofObject)) ofObject = clean.Object[name];
        if (!works(ofReflect)) ofReflect = clean.Reflect[name];
        if (!own(list, all)) list = clean.Object[all];
      } finally { frame.remove(); }
      // An outside script may reach the empty frame too.
      if (!works(ofObject)) {
        if (works(ofReflect)) ofObject = from(ofReflect);
        else if (own(list, all)) ofObject = from(function (target, key) { return list(target)[key]; });
        else return;
      }
      if (!works(ofReflect)) ofReflect = ofObject;
    }
    var keep = function (owner, fn) {
      Object.defineProperty(owner, name, { configurable: false, enumerable: false, get: function () { return fn; }, set: function () {} });
    };
    keep(Object, ofObject);
    keep(Reflect, ofReflect);
  } catch (error) { /* The page works as it would have without this. */ }
})();`;

/* iOS < 13.4 compatibility polyfills */
(function () {
  'use strict';
  var root = typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : this));
  if (!root || root.__archerIos12CompatApplied) return;
  if (typeof globalThis === 'undefined') {
    try { root.globalThis = root; } catch (_e) {}
  }
  function def(obj, key, val) {
    if (!obj || typeof obj[key] === 'function') return;
    try {
      Object.defineProperty(obj, key, { value: val, writable: true, configurable: true });
    } catch (_e) {
      try { obj[key] = val; } catch (_e2) {}
    }
  }
  def(Object, 'hasOwn', function (obj, prop) {
    if (obj == null) throw new TypeError('Cannot convert undefined or null to object');
    return Object.prototype.hasOwnProperty.call(Object(obj), prop);
  });
  def(Object, 'fromEntries', function (entries) {
    var out = {};
    if (entries == null) throw new TypeError("Object.fromEntries requires an iterable");
    if (typeof Symbol === 'function' && Symbol.iterator && typeof entries[Symbol.iterator] === 'function') {
      var it = entries[Symbol.iterator]();
      var step;
      while (!(step = it.next()).done) {
        var pair = step.value;
        if (!pair || (typeof pair !== 'object' && typeof pair !== 'function')) throw new TypeError('Iterator value is not an entry object');
        out[pair[0]] = pair[1];
      }
      return out;
    }
    for (var i = 0; i < entries.length; i++) {
      out[entries[i][0]] = entries[i][1];
    }
    return out;
  });
  function atHelper(len, n) {
    var i = Number(n);
    i = i !== i ? 0 : (i < 0 ? Math.ceil(i) : Math.floor(i));
    if (i < 0) i += len;
    return (i < 0 || i >= len) ? -1 : i;
  }
  def(Array.prototype, 'at', function (n) {
    if (this == null) throw new TypeError("Array.prototype.at called on null or undefined");
    var list = Object(this);
    var k = atHelper(list.length >>> 0, n);
    return k < 0 ? undefined : list[k];
  });
  def(String.prototype, 'at', function (n) {
    if (this == null) throw new TypeError("String.prototype.at called on null or undefined");
    var s = String(this);
    var k = atHelper(s.length, n);
    return k < 0 ? undefined : s.charAt(k);
  });
  def(Array.prototype, 'findLastIndex', function (predicate, thisArg) {
    if (this == null) throw new TypeError("Array.prototype.findLastIndex called on null or undefined");
    if (typeof predicate !== 'function') throw new TypeError('predicate must be a function');
    var list = Object(this);
    for (var i = (list.length >>> 0) - 1; i >= 0; i--) {
      if (predicate.call(thisArg, list[i], i, list)) return i;
    }
    return -1;
  });
  def(Array.prototype, 'findLast', function (predicate, thisArg) {
    if (this == null) throw new TypeError("Array.prototype.findLast called on null or undefined");
    if (typeof predicate !== 'function') throw new TypeError('predicate must be a function');
    var list = Object(this);
    for (var i = (list.length >>> 0) - 1; i >= 0; i--) {
      if (predicate.call(thisArg, list[i], i, list)) return list[i];
    }
    return undefined;
  });
  def(String.prototype, 'replaceAll', function (search, replacement) {
    if (this == null) throw new TypeError("String.prototype.replaceAll called on null or undefined");
    var str = String(this);
    if (search instanceof RegExp) {
      if (!search.global) throw new TypeError('replaceAll must be called with a global RegExp');
      return str.replace(search, replacement);
    }
    var needle = String(search);
    var isFn = typeof replacement === 'function';
    var repStr = isFn ? null : String(replacement);
    var hasDollar = !isFn && repStr.indexOf("$") !== -1;
    function subst(idx) {
      if (!hasDollar) return repStr;
      var outR = "";
      for (var k = 0; k < repStr.length; k++) {
        if (repStr.charAt(k) === "$" && k + 1 < repStr.length) {
          var ch = repStr.charAt(k + 1);
          if (ch === "$") { outR += "$"; k++; continue; }
          if (ch === "&") { outR += needle; k++; continue; }
          if (ch === "`") { outR += str.slice(0, idx); k++; continue; }
          if (ch === "'") { outR += str.slice(idx + needle.length); k++; continue; }
        }
        outR += repStr.charAt(k);
      }
      return outR;
    }
    var out = "";
    var pos = 0;
    if (needle.length === 0) {
      for (var i = 0; i <= str.length; i++) {
        var piece = isFn ? String(replacement("", i, str)) : subst(i);
        out += piece + (i < str.length ? str.charAt(i) : "");
      }
      return out;
    }
    while (true) {
      var idx = str.indexOf(needle, pos);
      if (idx === -1) return out + str.slice(pos);
      var val = isFn ? String(replacement(needle, idx, str)) : subst(idx);
      out += str.slice(pos, idx) + val;
      pos = idx + needle.length;
    }
  });
  def(String.prototype, 'matchAll', function (regexp) {
    if (this == null) throw new TypeError("String.prototype.matchAll called on null or undefined");
    var str = String(this);
    var re;
    if (regexp instanceof RegExp) {
      if (!regexp.global) throw new TypeError('matchAll must be called with a global RegExp');
      re = new RegExp(regexp.source, regexp.flags);
      re.lastIndex = regexp.lastIndex;
    } else {
      re = new RegExp(regexp, 'g');
    }
    var iter = {
      next: function () {
        var m = re.exec(str);
        if (!m) return { value: undefined, done: true };
        if (m[0] === '') re.lastIndex = re.lastIndex + 1;
        return { value: m, done: false };
      }
    };
    if (typeof Symbol === 'function' && Symbol.iterator) {
      iter[Symbol.iterator] = function () { return this; };
    }
    return iter;
  });
  if (typeof Promise === 'function') {
    def(Promise, 'allSettled', function (promises) {
      var list = Array.from(promises);
      if (!list.length) return Promise.resolve([]);
      return new Promise(function (resolve) {
        var results = new Array(list.length);
        var remaining = list.length;
        function done(i, item) {
          results[i] = item;
          remaining -= 1;
          if (remaining === 0) resolve(results);
        }
        for (var i = 0; i < list.length; i++) {
          (function (idx) {
            Promise.resolve(list[idx]).then(
              function (value) { done(idx, { status: 'fulfilled', value: value }); },
              function (reason) { done(idx, { status: 'rejected', reason: reason }); }
            );
          })(i);
        }
      });
    });
    def(Promise, 'any', function (promises) {
      var list = Array.from(promises);
      return new Promise(function (resolve, reject) {
        if (!list.length) {
          var emptyErr = new Error('All promises were rejected');
          emptyErr.name = 'AggregateError'; emptyErr.errors = [];
          reject(emptyErr); return;
        }
        var errors = new Array(list.length);
        var remaining = list.length;
        for (var i = 0; i < list.length; i++) {
          (function (idx) {
            Promise.resolve(list[idx]).then(resolve, function (err) {
              errors[idx] = err;
              remaining -= 1;
              if (remaining === 0) {
                var agg = new Error('All promises were rejected');
                agg.name = 'AggregateError'; agg.errors = errors;
                reject(agg);
              }
            });
          })(i);
        }
      });
    });
  }
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout !== 'function' && typeof AbortController === 'function') {
    def(AbortSignal, 'timeout', function (ms) {
      var controller = new AbortController();
      setTimeout(function () {
        try {
          controller.abort(typeof DOMException === 'function' ? new DOMException('The operation was aborted due to timeout', 'TimeoutError') : undefined);
        } catch (_e) {
          controller.abort();
        }
      }, Number(ms) || 0);
      return controller.signal;
    });
  }
  if (typeof root.crypto !== 'undefined' && typeof root.crypto.randomUUID !== 'function' && typeof root.crypto.getRandomValues === 'function') {
    def(root.crypto, 'randomUUID', function () {
      var b = new Uint8Array(16);
      root.crypto.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      var hex = [];
      for (var i = 0; i < 16; i++) {
        hex.push((b[i] < 16 ? '0' : '') + b[i].toString(16));
      }
      return hex.slice(0, 4).join('') + '-' + hex.slice(4, 6).join('') + '-' + hex.slice(6, 8).join('') + '-' + hex.slice(8, 10).join('') + '-' + hex.slice(10, 16).join('');
    });
  }
  try { root.__archerIos12CompatApplied = true; } catch (_e) {}
})();
(function () {
  if (window.__NEWS_CLIENT_ERROR_REPORTER__) return;
  window.__NEWS_CLIENT_ERROR_REPORTER__ = true;

  var script = document.currentScript;
  var endpoint = (
    (script && script.getAttribute('data-error-endpoint')) ||
    'https://chatbot-api.yama5993.workers.dev/error-logs'
  );
  var appId = (script && script.getAttribute('data-app-id')) || 'news';
  var sent = 0;
  var seen = Object.create(null);
  var MAX_REPORTS_PER_PAGE = 20;

  function safeString(value, fallback) {
    if (value === undefined || value === null) return fallback || '';
    try {
      return String(value);
    } catch (_err) {
      return fallback || '';
    }
  }

  function stackFrom(value) {
    if (!value) return '';
    if (value.stack) return safeString(value.stack);
    if (value.error && value.error.stack) return safeString(value.error.stack);
    return '';
  }

  function reasonPayload(reason) {
    if (reason instanceof Error) {
      return {
        message: reason.message || reason.name || 'Unhandled promise rejection',
        stack: reason.stack || '',
        context: { name: reason.name || 'Error' }
      };
    }
    return {
      message: safeString(reason, 'Unhandled promise rejection'),
      stack: reason && reason.stack ? safeString(reason.stack) : '',
      context: { reason: safeString(reason, '') }
    };
  }

  function safeJson(value) {
    try {
      return JSON.stringify(value);
    } catch (_err) {
      value.context = { serialization_failed: true };
      return JSON.stringify(value);
    }
  }

  function truncate(value, maxLength) {
    var text = safeString(value, '');
    return text.length > maxLength ? text.slice(0, maxLength) : text;
  }

  function post(payload) {
    if (sent >= MAX_REPORTS_PER_PAGE || !payload || !payload.message) return;
    if (
      payload.message === 'Script error.' &&
      !payload.stack &&
      !payload.source &&
      !payload.lineno &&
      !payload.colno
    ) {
      return;
    }

    var key = [
      payload.error_type || '',
      payload.message || '',
      payload.source || '',
      payload.lineno || 0,
      payload.colno || 0
    ].join('|');
    if (seen[key]) return;
    seen[key] = true;
    sent += 1;

    var context = Object.assign({
      language: document.documentElement.lang || navigator.language || '',
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio || 1
      }
    }, payload.context || {});
    var errorType = payload.error_type || 'error';
    var body = safeJson({
      appId: appId,
      userId: '',
      message: truncate('[' + errorType + '] ' + payload.message, 500),
      stack: truncate(payload.stack || '', 4000),
      url: truncate(window.location.href, 500),
      source: truncate(payload.source || '', 500),
      errorType: truncate(errorType, 100),
      errorClass: truncate(payload.error_class || '', 50),
      context: context,
      extra: {
        lineno: payload.lineno || 0,
        colno: payload.colno || 0,
        pageTitle: document.title || ''
      }
    });

    try {
      if (navigator.sendBeacon) {
        // sendBeacon은 자격 증명을 포함해 보내므로 application/json이면 사전 요청에서 막혀 보고가 사라집니다.
        // text/plain은 사전 요청 없이 바로 전달되고, 수집 Worker는 Content-Type과 관계없이 본문을 JSON으로 읽습니다.
        var blob = new Blob([body], { type: 'text/plain;charset=UTF-8' });
        if (navigator.sendBeacon(endpoint, blob)) return;
      }
    } catch (_err) {}

    try {
      fetch(endpoint, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        // news.archerlab.dev는 수집 Worker의 CORS 허용 목록에 없어 사전 요청이 거절됩니다. 단순 요청으로 보냅니다.
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: body,
        keepalive: true
      }).catch(function () {});
    } catch (_err) {}
  }

  window.addEventListener('error', function (event) {
    var target = event && event.target;
    if (target && target !== window && target !== document) {
      post({
        error_type: 'resource_error',
        message: 'Failed to load resource: ' + safeString(target.tagName || target.nodeName, 'unknown'),
        source: target.currentSrc || target.src || target.href || '',
        lineno: 0,
        colno: 0,
        stack: '',
        context: { tag: target.tagName || target.nodeName || '' }
      });
      return;
    }

    post({
      error_type: 'error',
      message: safeString(event.message, 'Client script error'),
      source: event.filename || '',
      lineno: event.lineno || 0,
      colno: event.colno || 0,
      stack: stackFrom(event),
      context: event.error && event.error.name ? { name: event.error.name } : {}
    });
  }, true);

  window.addEventListener('unhandledrejection', function (event) {
    var details = reasonPayload(event.reason);
    post({
      error_type: 'unhandledrejection',
      message: details.message || 'Unhandled promise rejection',
      source: '',
      lineno: 0,
      colno: 0,
      stack: details.stack || '',
      context: details.context || {}
    });
  }, true);
})();

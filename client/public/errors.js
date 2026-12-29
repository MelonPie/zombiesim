// Sends what goes wrong on a page to the server by itself (#74), read there with scripts/errors.mjs.
//
// vite.config.js puts it in front of everything else on every page. It is a plain script and imports nothing on
// purpose: so it also hears of modules that fail while they load, or that do not arrive at all. The same error is
// sent once per visit, however often it is thrown, and no more than MOST different ones. Nothing in here may throw.
(function () {
  var MOST = 10, seen = {}, n = 0;
  var script = document.currentScript && document.currentScript.src;
  var post = window.fetch || (typeof fetch === 'function' ? fetch : null);
  var url = new URL('client-error', script || location.href);
  var name = location.pathname.split('/').pop().replace('.html', '') || 'menu';

  function tell(kind, message, stack, where) {
    try {
      message = String(message || '').slice(0, 1000);
      stack = String(stack || '').slice(0, 6000);
      if (!message || n >= MOST || !post) return;
      where = where || {};
      // numbers differ from frame to frame, the place does not
      var key = kind + message.replace(/\d+/g, '#') + '|' + (where.source || '') + ':' + (where.line || '') + '|' + (stack.split('\n    at ')[1] || '');
      if (seen[key]) return;
      seen[key] = true;
      n++;
      post(url, {
        method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page: name, kind: kind, message: message, stack: stack, source: where.source, line: where.line, col: where.col }),
      }).catch(function () { /* offline: nobody to tell */ });
    } catch (e) { /* never make it worse */ }
  }

  window.addEventListener('error', function (e) {
    try {
      var t = e.target;
      if (t && t.tagName) { if (t.tagName === 'SCRIPT') tell('load', 'script did not load: ' + t.src); return; } // (pictures and sounds have ways around it)
      tell('error', e.message, e.error && e.error.stack, { source: e.filename, line: e.lineno, col: e.colno });
    } catch (x) { /* see above */ }
  }, true); // a script that does not load is only seen while capturing
  window.addEventListener('unhandledrejection', function (e) {
    try {
      var r = e.reason;
      tell('rejection', (r && r.message) || r, r && r.stack);
    } catch (x) { /* see above */ }
  });
  var was = console.error;
  console.error = function () {
    try {
      var args = [].slice.call(arguments), err = args.filter(function (a) { return a && a.stack; })[0];
      tell('console', args.map(function (a) { return (a && a.message) || String(a); }).join(' '), (err || new Error('console.error')).stack);
    } catch (x) { /* see above */ }
    return was.apply(console, arguments);
  };
})();

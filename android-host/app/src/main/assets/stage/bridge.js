(function(){
  try { Object.defineProperty(window, 'NovexHost', { value: undefined, writable: false, configurable: false }); } catch (e) { try { delete window.NovexHost; } catch (_) {} }
  var PARENT_ORIGIN = __PARENT_ORIGIN__;
  var NONCE = null;
  var latest = { messages: [], state: {}, isStreaming: false, safeArea: { top: 0, bottom: 0 } };
  var listeners = [];
  var backListeners = [];
  var queuedPosts = [];
  var storagePending = Object.create(null);
  var storageSeq = 0;

  function applyThemeVars(vars) {
    if (!vars || typeof vars !== 'object') return;
    var root = document.documentElement;
    Object.keys(vars).forEach(function(k) {
      if (k.indexOf('--nv-') === 0 && typeof vars[k] === 'string') {
        root.style.setProperty(k, vars[k]);
      }
    });
    var topPx = parseFloat(vars['--nv-safe-top']) || 0;
    var bottomPx = parseFloat(vars['--nv-safe-bottom']) || 0;
    latest = Object.assign({}, latest, { safeArea: { top: topPx, bottom: bottomPx } });
  }

  function post(payload) {
    if (!NONCE) {
      queuedPosts.push(payload);
      return;
    }
    try { window.parent.postMessage(Object.assign({ nonce: NONCE }, payload), PARENT_ORIGIN); } catch (e) {}
  }

  function flushQueue() {
    if (!NONCE || !queuedPosts.length) return;
    var items = queuedPosts.splice(0, queuedPosts.length);
    items.forEach(function(p) {
      try { window.parent.postMessage(Object.assign({ nonce: NONCE }, p), PARENT_ORIGIN); } catch (e) {}
    });
  }

  function storageCall(op, key, value) {
    return new Promise(function(resolve, reject) {
      var reqId = 'st-' + (++storageSeq) + '-' + Date.now();
      var timer = setTimeout(function() {
        if (storagePending[reqId]) {
          delete storagePending[reqId];
          reject(new Error('NovexStage.storage timeout (result unknown): ' + op));
        }
      }, 15000);
      storagePending[reqId] = { resolve: resolve, reject: reject, timer: timer };
      post({ type: 'novex:stage_storage_req', reqId: reqId, op: op, key: key || '', value: value });
    });
  }

  function capabilityCall(cap, params) {
    return new Promise(function(resolve, reject) {
      var reqId = 'cap-' + (++storageSeq) + '-' + Date.now();
      var timer = setTimeout(function() {
        if (storagePending[reqId]) {
          delete storagePending[reqId];
          reject(new Error('NovexStage capability timeout: ' + cap));
        }
      }, 60000);
      storagePending[reqId] = { resolve: resolve, reject: reject, timer: timer };
      post({ type: 'novex:stage_capability_req', reqId: reqId, cap: cap, params: params || {} });
    });
  }

  window.NovexStage = {
    send: function(text, patch, options) {
      var msg = { type: 'novex:stage_send', text: String(text || ''), patch: patch || null };
      if (options && typeof options === 'object') {
        if (typeof options.channelId === 'string' && options.channelId.trim()) msg.channelId = options.channelId.trim();
        if (Array.isArray(options.visibleChannels)) msg.visibleChannels = options.visibleChannels.map(String);
      }
      post(msg);
    },
    patchState: function(patch) { post({ type: 'novex:stage_patch', patch: patch || {} }); },
    stop: function() { post({ type: 'novex:stage_stop' }); },
    exit: function() { post({ type: 'novex:stage_exit' }); },
    onUpdate: function(fn) {
      if (typeof fn === 'function') {
        listeners.push(fn);
        try { fn(latest); } catch (e) { post({ type: 'novex:stage_error', message: String(e && e.message || e) }); }
      }
      return function() { listeners = listeners.filter(function(f) { return f !== fn; }); };
    },
    getState: function() { return latest; },
    getMessages: function() { return latest.messages || []; },
    getSafeArea: function() { return latest.safeArea || { top: 0, bottom: 0 }; },
    getAsset: function(name) { return name ? ('./' + String(name).replace(/^\/+/, '')) : ''; },
    assetUrl: function(name) { return name ? ('./' + String(name).replace(/^\/+/, '')) : ''; },
    setCanGoBack: function(flag) { post({ type: 'novex:stage_can_go_back', canGoBack: Boolean(flag) }); },
    onBack: function(fn) {
      if (typeof fn === 'function') backListeners.push(fn);
      return function() { backListeners = backListeners.filter(function(f) { return f !== fn; }); };
    },
    setStatusBarStyle: function(style) {
      if (style === 'light' || style === 'dark') post({ type: 'novex:stage_status_bar', style: style });
    },
    storage: {
      get: function(key) { return storageCall('get', String(key || '')); },
      set: function(key, value) { return storageCall('set', String(key || ''), value); },
      remove: function(key) { return storageCall('remove', String(key || '')); },
      keys: function(prefix) { return storageCall('keys', String(prefix || '')); },
      clear: function() { return storageCall('clear', ''); }
    },
    media: {
      generateImage: function(params) { return capabilityCall('media.generateImage', params || {}); }
    },
    voice: {
      speak: function(params) { return capabilityCall('voice.speak', params || {}); },
      synthesize: function(params) { return capabilityCall('voice.synthesize', params || {}); },
      stop: function() { return capabilityCall('voice.stop', {}); }
    },
    session: {
      getSettings: function() { return capabilityCall('session.getSettings', {}); },
      updateSettings: function(patch) { return capabilityCall('session.updateSettings', patch || {}); }
    }
  };

  window.addEventListener('error', function(ev) {
    if (ev.target && ev.target !== window) {
      var resource = ev.target.getAttribute && (ev.target.getAttribute('src') || ev.target.getAttribute('href'));
      post({ type: 'novex:stage_error', message: 'Resource failed: ' + String(resource || ev.target.nodeName).split('?')[0].slice(0, 240) });
      return;
    }
    post({ type: 'novex:stage_error', message: String(ev.message || 'Script error'), line: ev.lineno || 0, col: ev.colno || 0 });
  }, true);
  window.addEventListener('unhandledrejection', function(ev) {
    var r = ev && ev.reason;
    post({ type: 'novex:stage_error', message: String((r && r.message) || r || 'Unhandled promise rejection') });
  });

  window.addEventListener('message', function(ev) {
    if (ev.source !== window.parent || ev.origin !== PARENT_ORIGIN) return;
    var d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'novex:stage_handshake' && !NONCE && typeof d.nonce === 'string' && d.nonce) {
      NONCE = d.nonce;
      applyThemeVars(d.themeVars);
      flushQueue();
      post({ type: 'novex:stage_ready' });
      return;
    }
    if (!NONCE || d.nonce !== NONCE) return;
    if (d.type === 'novex:stage_update' && d.payload) {
      latest = Object.assign({}, d.payload, { safeArea: latest.safeArea });
      listeners.forEach(function(fn) { try { fn(latest); } catch (e) { post({ type: 'novex:stage_error', message: String(e && e.message || e) }); } });
    } else if (d.type === 'novex:stage_insets' && d.vars) {
      applyThemeVars(d.vars);
      listeners.forEach(function(fn) { try { fn(latest); } catch (e) { post({ type: 'novex:stage_error', message: String(e && e.message || e) }); } });
    } else if (d.type === 'novex:stage_back') {
      for (var j = backListeners.length - 1; j >= 0; j--) {
        try {
          if (backListeners[j]() === true) return;
        } catch (e) {}
      }
    } else if ((d.type === 'novex:stage_storage_res' || d.type === 'novex:stage_capability_res') && d.reqId && storagePending[d.reqId]) {
      var p = storagePending[d.reqId];
      delete storagePending[d.reqId];
      clearTimeout(p.timer);
      if (d.ok) p.resolve(d.value);
      else p.reject(new Error(String(d.error || 'Storage operation failed')));
    }
  });

  try { window.parent.postMessage({ type: 'novex:stage_boot' }, PARENT_ORIGIN); } catch (e) {}
})();

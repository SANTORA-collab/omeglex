// Tiny WebSocket client with the part of the Socket.IO API that app.js uses:
// io({ auth }), socket.on(), socket.emit(event, data, ack), socket.connected,
// socket.connect(), socket.disconnect(). Used on Cloudflare, where the server
// is cf/lobby.js (the Node version keeps using real Socket.IO).
(function () {
  'use strict';
  var PING_MS = 25000;
  var CLOSE_KICKED = 4002;

  function Socket(opts) {
    this.opts = opts || {};
    this.connected = false;
    this.id = null;
    this.handlers = {};
    this.acks = {};
    this.ackSeq = 0;
    this.ws = null;
    this.manual = false;
    this.retries = 0;
    this.retryTimer = null;
    this.pingTimer = null;
    this.connect();
  }

  Socket.prototype.on = function (event, fn) {
    (this.handlers[event] || (this.handlers[event] = [])).push(fn);
    return this;
  };

  Socket.prototype.off = function (event, fn) {
    var list = this.handlers[event];
    if (list) this.handlers[event] = fn ? list.filter(function (f) { return f !== fn; }) : [];
    return this;
  };

  Socket.prototype.fire = function (event) {
    var args = Array.prototype.slice.call(arguments, 1);
    (this.handlers[event] || []).slice().forEach(function (fn) {
      try {
        fn.apply(null, args);
      } catch (e) {
        console.error(e);
      }
    });
  };

  Socket.prototype.connect = function () {
    var self = this;
    self.manual = false;
    if (self.ws && (self.ws.readyState === 0 || self.ws.readyState === 1)) return self;
    clearTimeout(self.retryTimer);
    var url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    var ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      self.scheduleRetry();
      return self;
    }
    self.ws = ws;
    var rejected = false;

    ws.onopen = function () {
      ws.send(JSON.stringify({ e: '$hello', d: self.opts.auth || {} }));
    };
    ws.onmessage = function (ev) {
      var m;
      try {
        m = JSON.parse(ev.data);
      } catch (e) {
        return;
      }
      if (!m) return;
      if (typeof m.a === 'number') {
        var cb = self.acks[m.a];
        delete self.acks[m.a];
        if (cb) cb(m.d);
        return;
      }
      if (m.e === '$ok') {
        self.connected = true;
        self.retries = 0;
        self.id = m.d && m.d.id;
        self.startPing();
        self.fire('connect');
      } else if (m.e === '$err') {
        rejected = true;
        var err = new Error((m.d && m.d.message) || 'error');
        err.data = m.d && m.d.data;
        self.fire('connect_error', err);
      } else if (m.e) {
        self.fire(m.e, m.d);
      }
    };
    ws.onerror = function () {};
    ws.onclose = function (ev) {
      if (self.ws !== ws) return;
      self.ws = null;
      self.stopPing();
      self.acks = {};
      var was = self.connected;
      self.connected = false;
      if (was) self.fire('disconnect', self.manual ? 'io client disconnect' : 'transport close');
      else if (!rejected && !self.manual) self.fire('connect_error', new Error('websocket error'));
      // Like Socket.IO: no automatic retry after a refusal, a kick or disconnect().
      if (!self.manual && !rejected && ev.code !== CLOSE_KICKED) self.scheduleRetry();
    };
    return self;
  };

  Socket.prototype.scheduleRetry = function () {
    var self = this;
    clearTimeout(self.retryTimer);
    var delay = Math.min(10000, 1000 * Math.pow(2, self.retries++)) * (0.75 + Math.random() * 0.5);
    self.retryTimer = setTimeout(function () {
      if (!self.manual) self.connect();
    }, delay);
  };

  Socket.prototype.startPing = function () {
    var self = this;
    self.stopPing();
    self.pingTimer = setInterval(function () {
      if (self.connected) self.raw({ e: '$ping' });
    }, PING_MS);
  };

  Socket.prototype.stopPing = function () {
    clearInterval(this.pingTimer);
    this.pingTimer = null;
  };

  Socket.prototype.raw = function (obj) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(JSON.stringify(obj));
    return true;
  };

  Socket.prototype.emit = function (event) {
    var args = Array.prototype.slice.call(arguments, 1);
    var ack = typeof args[args.length - 1] === 'function' ? args.pop() : null;
    if (!this.connected) return this;
    var msg = { e: event };
    if (args.length) msg.d = args[0];
    if (ack) {
      msg.a = ++this.ackSeq;
      this.acks[msg.a] = ack;
    }
    this.raw(msg);
    return this;
  };

  Socket.prototype.disconnect = function () {
    this.manual = true;
    clearTimeout(this.retryTimer);
    if (this.ws) {
      try {
        this.ws.close(1000);
      } catch (e) {
        /* already closed */
      }
    }
    return this;
  };
  Socket.prototype.close = Socket.prototype.disconnect;

  window.io = function (opts) {
    return new Socket(opts);
  };
})();

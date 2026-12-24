/**
 * Peer-to-peer layer. The browser that creates a match is its server: the match id starts with that device's id,
 * so a friend's browser connects straight to it (WebRTC through PeerJS) and calls the same engine functions there.
 * Matches hosted on this device are called directly.
 */
window.HubNet = (function () {
  const E = window.HubEngine, TAG = E.CONFIG.HOST_TAG, PREFIX = 'masudhub-';

  // Which argument holds the match id (decides where the call goes).
  const ID_ARG = {
    getGame: 0, ludoBotTurn: 0, joinRoom: 1, declineRoom: 1, startRoom: 1, cancelRoom: 1, removeSeat: 1, rematch: 1, resignGame: 1, react: 1,
    ludoRoll: 1, ludoMove: 1, ludoPair: 1, ludoIdle: 1, chessMove: 1, chessBotMove: 1,
    t29Bid: 1, t29Trump: 1, t29Play: 1, t29ShowTrump: 1, t29PairCall: 1, t29NextHand: 1, t29Bot: 1, monoAct: 1, monoBot: 1, monoDeal: 1
  };
  // Which argument is the calling player. The host fills it in from the connection, so nobody can play for someone else.
  const WHO_ARG = { getGame: 3, getSummaries: 0, ludoBotTurn: -1 };
  Object.keys(ID_ARG).forEach(fn => { if (!(fn in WHO_ARG)) WHO_ARG[fn] = 0; });
  const REMOTE_OK = Object.assign({ getSummaries: 1 }, ID_ARG);

  const hostOf = id => { const m = /^([a-z0-9]{8})-g/.exec(String(id || '')); return m ? m[1] : ''; };
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const lsGet = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignored */ } };

  function local(fn, args) {
    const f = E.api[fn]; if (typeof f !== 'function') throw new Error('Unknown action: ' + fn);
    try { return clone(f.apply(null, clone(args))); } finally { E.save(); }
  }

  // ---- who am I (sent with every call to a host) ----
  let me = { key: '', name: '', avatar: '' };
  function setMe(p) { me = { key: String(p.key || ''), name: String(p.name || ''), avatar: String(p.avatar || '') }; }

  // ---- matches hosted by friends that this device has opened (for the home screen) ----
  const remembered = () => lsGet('mgh_remote').split(',').filter(x => hostOf(x) && hostOf(x) !== TAG);
  function remember(id) { if (!hostOf(id) || hostOf(id) === TAG) return; const l = remembered().filter(x => x !== id); l.unshift(id); lsSet('mgh_remote', l.slice(0, 30).join(',')); }
  function forget(ids) { const drop = new Set(ids); lsSet('mgh_remote', remembered().filter(x => !drop.has(x)).join(',')); }

  // ---- PeerJS ----
  let peer = null, peerReady = null, problem = '';
  const listeners = [];
  function onStatus(fn) { listeners.push(fn); fn(status()); }
  function status() { return { ready: !!(peer && peer.open), problem: problem, id: TAG }; }
  function emit() { const s = status(); listeners.forEach(fn => { try { fn(s); } catch (e) { /* ignore */ } }); }

  /**
   * How two devices find a way to each other. STUN finds a direct path; when the networks do not allow one (mobile data,
   * office Wi-Fi), a TURN server relays the traffic. The Metered relay is this site's own (free plan, 500 MB a month);
   * it also listens on port 443 (TCP and TLS), which strict networks leave open. PeerJS's public relay is a fallback.
   */
  const METERED = { username: 'ec869db38574058243303cf7', credential: '1mq3PpAF5idBAhOs' };
  const ICE_SERVERS = [
    { urls: ['stun:stun.relay.metered.ca:80', 'stun:stun.l.google.com:19302'] },
    { urls: ['turn:global.relay.metered.ca:80', 'turn:global.relay.metered.ca:80?transport=tcp', 'turn:global.relay.metered.ca:443', 'turns:global.relay.metered.ca:443?transport=tcp'],
      username: METERED.username, credential: METERED.credential },
    { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' }
  ];
  function peerOptions() {
    // Local testing only: ?peerserver=localhost:9000 uses a PeerJS server on this machine.
    const q = new URLSearchParams(location.search).get('peerserver');
    if (q && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { const [host, port] = q.split(':'); return { host: host, port: Number(port) || 9000, path: '/', secure: false, debug: 1 }; }
    return { debug: 1, config: { iceServers: ICE_SERVERS } };
  }
  function startPeer() {
    if (peer && !peer.destroyed) return peerReady;
    peer = null;
    if (typeof window.Peer !== 'function' || !window.RTCPeerConnection) {
      problem = 'This browser cannot connect to friends (WebRTC is missing). Robot matches still work.';
      peerReady = Promise.reject(new Error(problem)); peerReady.catch(() => { }); emit(); return peerReady;
    }
    peer = new window.Peer(PREFIX + TAG, peerOptions());
    peerReady = new Promise((resolve, reject) => {
      peer.on('open', () => { problem = ''; emit(); resolve(peer); });
      peer.on('error', e => {
        const type = e && e.type;
        if (type === 'peer-unavailable') { const m = /masudhub-([a-z0-9]{8})/.exec(String(e.message || '')); if (m) drop(m[1], 'The host of this match is offline. Ask them to open Masud Gaming Hub.'); return; }
        if (type === 'unavailable-id') problem = 'Masud Gaming Hub is already open in another tab or window on this device. Use that one, or close it and reload.';
        else if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') problem = 'Cannot reach the connection server. Check the internet connection.';
        else if (type === 'browser-incompatible') problem = 'This browser cannot connect to friends.';
        emit(); reject(new Error(problem || String(e && e.message || e)));
      });
    });
    peerReady.catch(() => { });
    peer.on('connection', c => (c.metadata && c.metadata.rt ? serveRt(c) : serve(c)));
    peer.on('disconnected', () => { emit(); setTimeout(() => { try { if (peer && !peer.destroyed && peer.disconnected) peer.reconnect(); } catch (e) { /* ignore */ } }, 2500); });
    peer.on('open', emit);
    return peerReady;
  }
  // A phone or laptop that slept (or lost the internet) comes back online at once: reconnect to the connection server.
  function wake() {
    if (document.visibilityState === 'hidden' || !peer || /another tab/.test(problem)) return;
    try {
      if (peer.destroyed) { startPeer(); emit(); }
      else if (peer.disconnected) peer.reconnect();
    } catch (e) { /* ignore */ }
  }
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  setInterval(wake, 15000);

  /** Why a connection did not open, from what WebRTC got to (shown to the player, with a short code for a screenshot). */
  function watchIce(conn) {
    const w = { ice: 'new', relay: false, remote: false };
    const hook = () => {
      const pc = conn.peerConnection; if (!pc) return false;
      pc.addEventListener('iceconnectionstatechange', () => { w.ice = pc.iceConnectionState; });
      pc.addEventListener('icecandidate', e => { if (e.candidate && / typ relay/.test(e.candidate.candidate)) w.relay = true; });
      pc.addEventListener('signalingstatechange', () => { if (pc.remoteDescription) w.remote = true; });
      return true;
    };
    if (!hook()) { let n = 0; const iv = setInterval(() => { if (hook() || ++n > 50) clearInterval(iv); }, 100); }
    w.why = () => {
      const code = ' [ice ' + w.ice + (w.remote ? ', answered' : '') + (w.relay ? ', relay' : ', no relay') + ']';
      if (!w.remote) return 'The host’s device did not answer. Ask the host to keep Masud Gaming Hub open on the screen (not in the background), then try again.' + code;
      return 'The two devices could not reach each other: the network (often mobile data or an office/school Wi-Fi) blocks a direct link. Try again, or put both devices on Wi-Fi.' + code;
    };
    return w;
  }

  // ---- guest side: one connection per host ----
  const conns = {};
  let seq = 0;
  function drop(tag, why) {
    const c = conns[tag]; if (!c) return; delete conns[tag];
    Object.keys(c.pending).forEach(id => { const p = c.pending[id]; clearTimeout(p.t); p.reject(new Error(why)); });
    if (c.fail) c.fail(new Error(why));
    try { if (c.conn) c.conn.close(); } catch (e) { /* ignore */ }
  }
  function connTo(tag) {
    if (conns[tag]) return conns[tag].ready;
    const c = conns[tag] = { pending: {}, conn: null, fail: null };
    c.ready = startPeer().then(p => new Promise((resolve, reject) => {
      c.fail = reject;
      const conn = p.connect(PREFIX + tag, { reliable: true, serialization: 'json' }), w = watchIce(conn);
      const t = setTimeout(() => drop(tag, w.why()), 20000);
      conn.on('open', () => { clearTimeout(t); c.conn = conn; c.fail = null; resolve(c); });
      conn.on('data', m => {
        if (!m || m.t !== 'res' || !c.pending[m.id]) return;
        const pnd = c.pending[m.id]; delete c.pending[m.id]; clearTimeout(pnd.t);
        if (m.ok) pnd.resolve(m.value); else pnd.reject(new Error(m.error || 'The host could not do that.'));
      });
      conn.on('close', () => drop(tag, 'Lost the connection to the host. Trying again...'));
      conn.on('error', () => drop(tag, 'Lost the connection to the host. Trying again...'));
    }));
    c.ready.catch(() => { if (conns[tag] === c) delete conns[tag]; });
    return c.ready;
  }
  async function remote(tag, fn, args, ms) {
    const c = await connTo(tag);
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const t = setTimeout(() => { delete c.pending[id]; reject(new Error('The host did not answer in time.')); }, ms || 20000);
      c.pending[id] = { resolve: resolve, reject: reject, t: t };
      try { c.conn.send({ t: 'call', id: id, fn: fn, args: args, who: me }); } catch (e) { delete c.pending[id]; clearTimeout(t); reject(e); }
    });
  }

  // ---- host side: answer friends' calls ----
  function serve(conn) {
    conn.on('data', m => {
      if (!m || m.t !== 'call') return;
      const reply = (ok, v) => { try { conn.send(ok ? { t: 'res', id: m.id, ok: true, value: v } : { t: 'res', id: m.id, ok: false, error: String(v) }); } catch (e) { /* closed */ } };
      try {
        const who = m.who || {}, fn = String(m.fn || '');
        if (!conn._key) conn._key = String(who.key || '');
        if (!conn._key || String(who.key || '') !== conn._key) throw new Error('Please reload the page.');
        if (!Object.prototype.hasOwnProperty.call(REMOTE_OK, fn)) throw new Error('That is not allowed.');
        const args = Array.isArray(m.args) ? m.args.slice() : [];
        if (fn === 'getSummaries') args[1] = (Array.isArray(args[1]) ? args[1] : []).filter(id => hostOf(id) === TAG);
        else if (hostOf(args[ID_ARG[fn]]) !== TAG) throw new Error('This match is not on this device.');
        if (WHO_ARG[fn] >= 0) args[WHO_ARG[fn]] = conn._key;
        const sig = who.name + '|' + who.avatar;
        if (conn._sig !== sig) { local('registerPlayer', [conn._key, who.name, who.avatar]); conn._sig = sig; }
        reply(true, local(fn, args));
      } catch (e) { reply(false, e && e.message ? e.message : e); }
    });
  }

  // ---- live games (table tennis): a second, unordered channel for paddle input and ball updates ----
  // Messages that arrive late are simply replaced by newer ones, so nothing waits for a lost packet.
  const rtSubs = {}, rtHandlers = {};
  const hostClock = () => performance.now() / 1000;
  function serveRt(conn) {
    conn.on('data', m => {
      if (!m || typeof m !== 'object') return;
      if (m.t === 'hello') {
        const gid = String(m.gid || ''); if (hostOf(gid) !== TAG) return;
        conn._gid = gid; conn._key = String(m.key || ''); (rtSubs[gid] = rtSubs[gid] || new Set()).add(conn); return;
      }
      if (m.t === 'pi') { try { conn.send({ t: 'po', c: m.c, h: hostClock() }); } catch (e) { /* closed */ } return; }
      const h = conn._gid && rtHandlers[conn._gid]; if (h) { try { h(conn._key, m); } catch (e) { /* a bad message must not stop the host */ } }
    });
    const bye = () => { if (conn._gid && rtSubs[conn._gid]) rtSubs[conn._gid].delete(conn); };
    conn.on('close', bye); conn.on('error', bye);
  }
  /** Host: handle guests' live messages for this match (fn(playerKey, message)). */
  function rtHost(gid, fn) { rtHandlers[gid] = fn; }
  function rtHostStop(gid) { delete rtHandlers[gid]; }
  /** Host: send a live update to every guest watching this match. */
  function rtBroadcast(gid, m) { const subs = rtSubs[gid]; if (subs) subs.forEach(c => { try { if (c.open) c.send(m); } catch (e) { /* closed */ } }); }
  function rtCount(gid) { const subs = rtSubs[gid]; let n = 0; if (subs) subs.forEach(c => { if (c.open) n++; }); return n; }
  /**
   * Guest: open the live channel to the match host. onMsg gets the host's messages, onState(open) the connection state.
   * Reconnects by itself until close() is called.
   */
  function rtOpen(gid, onMsg, onState) {
    const tag = hostOf(gid); let conn = null, closed = false, timer = null, tries = 0;
    const retry = ms => { if (closed) return; clearTimeout(timer); timer = setTimeout(go, ms); };
    function go() {
      if (closed) return;
      startPeer().then(p => {
        if (closed) return;
        const c = p.connect(PREFIX + tag, { reliable: false, serialization: 'json', metadata: { rt: 1 } });
        let gone = false;
        const lost = () => { if (gone) return; gone = true; if (conn === c) conn = null; try { c.close(); } catch (e) { /* ignore */ } if (onState) onState(false); retry(Math.min(5000, 1000 + tries++ * 700)); };
        const t = setTimeout(() => { if (!c.open) lost(); }, 10000);
        c.on('open', () => { clearTimeout(t); if (closed) { try { c.close(); } catch (e) { /* ignore */ } return; } conn = c; tries = 0; try { c.send({ t: 'hello', gid: gid, key: me.key }); } catch (e) { /* ignore */ } if (onState) onState(true); });
        c.on('data', m => { if (m && typeof m === 'object') onMsg(m); });
        c.on('close', lost); c.on('error', lost);
      }, () => retry(3000));
    }
    go();
    return {
      send(m) { if (conn && conn.open) { try { conn.send(m); } catch (e) { /* ignore */ } } },
      close() { closed = true; clearTimeout(timer); try { if (conn) conn.close(); } catch (e) { /* ignore */ } conn = null; },
      isOpen() { return !!(conn && conn.open); }
    };
  }

  // ---- home screen: my own matches plus the ones friends host ----
  async function home(email) {
    const h = local('getHome', [email]), groups = {};
    remembered().forEach(id => { (groups[hostOf(id)] = groups[hostOf(id)] || []).push(id); });
    await Promise.all(Object.keys(groups).map(tag => {
      const cut = new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4000));
      return Promise.race([remote(tag, 'getSummaries', [email, groups[tag]], 4000), cut]).then(r => {
        h.games = h.games.concat(r.games || []); h.recent = h.recent.concat(r.recent || []);
        const seen = new Set((r.games || []).concat(r.recent || []).map(x => x.id));
        forget(groups[tag].filter(id => !seen.has(id)));   // the host no longer has it (or I left)
      }, () => { /* host offline: show it later */ });
    }));
    h.games.sort((a, b) => b.updatedAt - a.updatedAt); h.recent.sort((a, b) => b.updatedAt - a.updatedAt); h.recent = h.recent.slice(0, 6);
    return h;
  }

  /** The app calls every engine function through here. */
  async function call(fn, ...args) {
    const gid = fn in ID_ARG ? String(args[ID_ARG[fn]] || '') : '', tag = hostOf(gid);
    if (tag && tag !== TAG) {
      const r = await remote(tag, fn, args);
      remember(gid); if (fn === 'rematch' && r && r.id) remember(r.id);
      return r;
    }
    if (fn === 'getHome') return home(args[0]);
    return local(fn, args);
  }

  const isRemote = id => { const t = hostOf(id); return !!t && t !== TAG; };
  return { call: call, setMe: setMe, start: startPeer, onStatus: onStatus, status: status, isRemote: isRemote, hostOf: hostOf, newKey: () => 'p' + E.rid(11),
    rtHost: rtHost, rtHostStop: rtHostStop, rtBroadcast: rtBroadcast, rtCount: rtCount, rtOpen: rtOpen, hostClock: hostClock };
})();

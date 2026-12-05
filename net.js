// Verbinding tussen tv (host) en telefoons (clients).
// Echt: PeerJS (WebRTC). Test: ?test=1 gebruikt BroadcastChannel binnen één browser.
(function () {
  const TEST = new URLSearchParams(location.search).has('test');

  // ---------------------------------------------------------------- HOST
  function host(kamer, h) {
    const conns = new Map();      // id -> conn (of true in testmodus)
    const lastSeen = new Map();   // id -> tijdstip laatste bericht
    let api;

    function gotData(id, msg) { lastSeen.set(id, Date.now()); h.onData(id, msg); }
    function opened(id) { lastSeen.set(id, Date.now()); h.onConn(id); }
    function closed(id) {
      if (!conns.has(id)) return;
      const c = conns.get(id);
      conns.delete(id); lastSeen.delete(id);
      if (c && c !== true) { try { c.close(); } catch (e) {} }
      h.onClose(id);
    }

    // Wachthond: telefoon die 7 s niets stuurt, geldt als weg.
    setInterval(() => {
      const now = Date.now();
      for (const [id, t] of lastSeen) if (now - t > 7000) closed(id);
      for (const id of conns.keys()) api.send(id, { t: 'hb' });
    }, 2000);

    if (TEST) {
      const bc = new BroadcastChannel('pk-' + kamer);
      bc.onmessage = (e) => {
        const m = e.data; if (m.to !== 'host') return;
        if (m.type === 'open') { conns.set(m.from, true); opened(m.from); }
        else if (m.type === 'data') {
          if (!conns.has(m.from)) { conns.set(m.from, true); opened(m.from); }
          gotData(m.from, m.msg);
        } else if (m.type === 'close') closed(m.from);
      };
      setTimeout(() => h.onStatus('Testverbinding actief', true), 50);
      api = {
        send(id, msg) { if (conns.has(id)) bc.postMessage({ to: id, from: 'host', type: 'data', msg }); },
        ids: () => [...conns.keys()]
      };
      return api;
    }

    let peer = null, everOpen = false;
    function start() {
      h.onStatus('Kluis zoekt verbinding...', false);
      peer = new Peer(kamer, { debug: 1 });
      peer.on('open', () => { everOpen = true; h.onStatus('Kluis online', true); });
      peer.on('connection', (conn) => {
        const id = conn.connectionId;
        conn.on('open', () => { conns.set(id, conn); opened(id); });
        conn.on('data', (d) => gotData(id, d));
        conn.on('close', () => { if (conns.get(id) === conn) closed(id); });
        conn.on('error', () => { if (conns.get(id) === conn) closed(id); });
      });
      peer.on('disconnected', () => {
        h.onStatus('Koppelserver even weg, opnieuw proberen...', false);
        setTimeout(() => { if (peer && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 2500);
      });
      peer.on('error', (err) => {
        h.onStatus('Verbindingsfout: ' + err.type, false);
        if (err.type === 'unavailable-id' || !everOpen) {
          // Naam nog bezet (bijv. na herladen) of nooit online geweest: opnieuw beginnen.
          try { peer.destroy(); } catch (e) {}
          setTimeout(start, 3000);
        }
      });
    }
    start();
    api = {
      send(id, msg) { const c = conns.get(id); if (c && c.open) { try { c.send(msg); } catch (e) {} } },
      ids: () => [...conns.keys()]
    };
    return api;
  }

  // -------------------------------------------------------------- CLIENT
  function client(kamer, h) {
    const myId = 'c' + Math.random().toString(36).slice(2, 10);
    let lastHost = 0, isOpen = false;

    function gotData(msg) { lastHost = Date.now(); if (msg && msg.t === 'hb') return; h.onData(msg); }
    function setOpen(v) {
      if (v === isOpen) return;
      isOpen = v;
      v ? h.onOpen() : h.onClose();
    }

    if (TEST) {
      const bc = new BroadcastChannel('pk-' + kamer);
      bc.onmessage = (e) => { const m = e.data; if (m.to === myId) { setOpen(true); gotData(m.msg); } };
      setTimeout(() => { bc.postMessage({ to: 'host', from: myId, type: 'open' }); lastHost = Date.now(); setOpen(true); }, 100);
      window.addEventListener('beforeunload', () => bc.postMessage({ to: 'host', from: myId, type: 'close' }));
      setInterval(() => bc.postMessage({ to: 'host', from: myId, type: 'data', msg: { t: 'ping' } }), 1500);
      return {
        send(msg) { bc.postMessage({ to: 'host', from: myId, type: 'data', msg }); },
        isOpen: () => isOpen
      };
    }

    let peer = null, conn = null, dialTimer = null;

    function dial() {
      clearTimeout(dialTimer);
      if (!peer || peer.destroyed || !peer.open) return;
      if (conn) { try { conn.close(); } catch (e) {} }
      h.onStatus('Verbinden met de kluis...');
      const c = peer.connect(kamer, { serialization: 'json', reliable: true });
      conn = c;
      c.on('open', () => { if (conn !== c) return; lastHost = Date.now(); setOpen(true); });
      c.on('data', (d) => { if (conn === c) gotData(d); });
      c.on('close', () => { if (conn === c) { setOpen(false); dialTimer = setTimeout(dial, 1500); } });
      c.on('error', () => { if (conn === c) { setOpen(false); dialTimer = setTimeout(dial, 1500); } });
    }

    function restart() {
      setOpen(false);
      clearTimeout(dialTimer);
      if (conn) { try { conn.close(); } catch (e) {} conn = null; }
      if (peer) { try { peer.destroy(); } catch (e) {} }
      h.onStatus('Verbinden met de kluis...');
      peer = new Peer({ debug: 1 });
      peer.on('open', dial);
      peer.on('disconnected', () => { setTimeout(() => { if (peer && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000); });
      peer.on('error', (err) => {
        if (err.type === 'peer-unavailable') { h.onStatus('De kluis staat nog niet aan. Even geduld...'); dialTimer = setTimeout(dial, 2500); }
        else { h.onStatus('Verbindingsfout, opnieuw proberen...'); setTimeout(restart, 3000); }
      });
      lastHost = Date.now();
    }

    // Wachthond: 7 s niets van de tv gehoord terwijl verbonden: opnieuw verbinden.
    setInterval(() => {
      if (conn && isOpen) { try { conn.send({ t: 'ping' }); } catch (e) {} }
      if (isOpen && Date.now() - lastHost > 7000) restart();
    }, 1500);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - lastHost > 4000) restart();
    });

    restart();
    return {
      send(msg) { if (conn && conn.open) { try { conn.send(msg); } catch (e) {} } },
      isOpen: () => isOpen
    };
  }

  window.Net = { host, client, TEST };
})();

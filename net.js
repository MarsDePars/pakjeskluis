// Verbinding tussen tv (host) en telefoons (clients).
// Echt: PeerJS (WebRTC). Test: ?test=1 gebruikt BroadcastChannel binnen één browser.
(function () {
  const PARAMS = new URLSearchParams(location.search);
  const TEST = PARAMS.has('test');
  // Alleen voor lokaal testen met een eigen koppelserver: ?ps=localhost:9000
  function peerOpties() {
    const o = { debug: 1 };
    const ps = PARAMS.get('ps');
    if (ps) { const [host, port] = ps.split(':'); Object.assign(o, { host, port: Number(port), path: '/', secure: false }); }
    return o;
  }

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

    let peer = null, everOpen = false, gestopt = false, idBezet = false;
    // Staat het spel in een ander tabblad open? Dan neemt dit (nieuwe) tabblad het over en stopt het oude.
    try {
      const lock = new BroadcastChannel('pk-host-' + kamer);
      lock.postMessage('nieuw');
      lock.onmessage = (e) => {
        if (e.data !== 'nieuw' || gestopt) return;
        gestopt = true;
        try { peer && peer.destroy(); } catch (err) {}
        h.onStatus('Gestopt: het spel is in een ander tabblad geopend', false);
        if (h.onOvername) h.onOvername();
      };
    } catch (e) {}
    // Status: zodra er telefoons verbonden zijn, is de koppelserver niet meer nodig voor het spel.
    function meldStatus() {
      if (gestopt || !peer || peer.destroyed) return;
      if (peer.open) { idBezet = false; h.onStatus('Kluis online', true); }
      else if (conns.size > 0) h.onStatus('Telefoons verbonden (koppelserver herstelt op de achtergrond)', true);
      else h.onStatus('Koppelserver even weg, opnieuw proberen...', false);
    }
    function start() {
      if (gestopt) return;
      h.onStatus(idBezet ? 'Het spel staat nog open in een ander tabblad of venster. Sluit dat, dan gaat het hier verder...' : 'Kluis zoekt verbinding...', false);
      peer = new Peer(kamer, peerOpties());
      peer.on('open', () => { everOpen = true; meldStatus(); });
      peer.on('connection', (conn) => {
        const id = conn.connectionId;
        conn.on('open', () => { conns.set(id, conn); opened(id); meldStatus(); });
        conn.on('data', (d) => gotData(id, d));
        conn.on('close', () => { if (conns.get(id) === conn) { closed(id); meldStatus(); } });
        conn.on('error', () => { if (conns.get(id) === conn) { closed(id); meldStatus(); } });
      });
      peer.on('disconnected', meldStatus);
      peer.on('error', (err) => {
        if (!everOpen || (err.type === 'unavailable-id' && conns.size === 0)) {
          // Nooit online geweest, of naam bezet en niemand verbonden: helemaal opnieuw beginnen.
          idBezet = err.type === 'unavailable-id';
          h.onStatus(idBezet ? 'Het spel staat nog open in een ander tabblad of venster. Sluit dat, dan gaat het hier verder...' : 'Verbindingsfout (' + err.type + '), opnieuw proberen...', false);
          try { peer.destroy(); } catch (e) {}
          setTimeout(start, 3000);
        } else {
          // Spel loopt: bestaande verbindingen met de telefoons nooit afbreken. De wachthond hieronder herstelt de koppelserver.
          meldStatus();
        }
      });
    }
    // Wachthond koppelserver: elke 4 s opnieuw proberen zolang hij weg is.
    setInterval(() => {
      if (gestopt) return;
      if (peer && !peer.destroyed && peer.disconnected) { try { peer.reconnect(); } catch (e) {} }
      meldStatus();
    }, 4000);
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
      if (!peer || peer.destroyed) return;
      if (!peer.open) { dialTimer = setTimeout(dial, 2000); return; }   // wacht tot de koppelserver er weer is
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
      const p = new Peer(peerOpties());
      peer = p;
      p.on('open', () => { if (!isOpen) dial(); });
      p.on('error', (err) => {
        if (peer !== p) return;
        if (err.type === 'peer-unavailable') { h.onStatus('De kluis staat nog niet aan. Even geduld...'); dialTimer = setTimeout(dial, 2500); }
        else if (!isOpen) { h.onStatus('Verbindingsfout, opnieuw proberen...'); setTimeout(restart, 3000); }
        // Al verbonden met de tv: niets afbreken, de koppelserver is dan niet nodig.
      });
      lastHost = Date.now();
    }

    // Wachthond: 7 s niets van de tv gehoord terwijl verbonden: opnieuw verbinden.
    setInterval(() => {
      if (peer && !peer.destroyed && peer.disconnected) { try { peer.reconnect(); } catch (e) {} }
      if (conn && isOpen) { try { conn.send({ t: 'ping' }); } catch (e) {} }
      if (isOpen && Date.now() - lastHost > 7000) restart();
      else if (!isOpen && Date.now() - lastHost > 15000) restart();   // lukt verbinden niet: helemaal opnieuw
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

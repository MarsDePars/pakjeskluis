// Telefooncontroller voor CTA: Cousins Take Action
(() => {
  'use strict';
  const app = document.getElementById('app');
  const params = new URLSearchParams(location.search);
  const kamer = params.get('k');
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  if (!kamer) {
    app.innerHTML = '<div class="midden"><div class="kop" style="font-size:44px">CTA</div><div>Scan de QR-code om mee te doen.</div></div>';
    return;
  }

  let cid;
  // Test: per tabblad een eigen id (sessionStorage); echt: per telefoon (localStorage).
  const opslag = Net.TEST ? sessionStorage : localStorage;
  try { cid = opslag.getItem('pk-cid'); if (!cid) { cid = 'id' + Math.random().toString(36).slice(2, 12); opslag.setItem('pk-cid', cid); } }
  catch (e) { cid = 'id' + Math.random().toString(36).slice(2, 12); }

  let view = null, viewSleutel = '', statusTekst = 'Verbinden met de kluis...', verbonden = false;

  // Scherm aan houden
  let wakeLock = null;
  async function houWakker() {
    try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => (wakeLock = null)); } } catch (e) {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') houWakker(); });
  document.addEventListener('pointerdown', houWakker, { once: false, passive: true });

  const net = Net.client(kamer, {
    onOpen() { verbonden = true; net.send({ t: 'hallo', cid }); render(true); },
    onClose() { verbonden = false; render(true); },
    onStatus(t) { statusTekst = t; if (!verbonden) render(true); },
    onData(m) {
      if (m.t === 'view') { view = m; render(); }
      else if (m.t === 'tril') { try { navigator.vibrate && navigator.vibrate(m.ms || 30); } catch (e) {} }
    }
  });

  function zetKleur(k) { document.documentElement.style.setProperty('--kleur', k || '#ff3ea5'); }

  function render(forceer = false) {
    if (!verbonden || !view) {
      viewSleutel = '';
      app.innerHTML = `<div class="midden"><div class="kop" style="font-size:44px">CTA</div>
        <div class="groot knipper">${esc(statusTekst)}</div>
        <div style="opacity:.7;font-size:15px">Zit je op dezelfde wifi als de laptop?</div></div>`;
      return;
    }
    const sleutel = JSON.stringify(view);
    if (!forceer && sleutel === viewSleutel) return;
    // Tijdens het spelen het touchpad niet opnieuw opbouwen.
    if (view.view === 'pad' && viewSleutel && JSON.parse(viewSleutel).view === 'pad' && !forceer) { viewSleutel = sleutel; return; }
    viewSleutel = sleutel;
    zetKleur(view.kleur);
    const naambalk = view.naam ? `<div class="naambalk"><span>${esc(view.naam)}</span><span>${esc(view.rol || '')}</span></div>` : '';

    switch (view.view) {
      case 'kies':
        app.innerHTML = `<div class="midden">
          <div class="kop" style="font-size:40px">${esc(view.titel)}</div>
          <div class="groot" style="font-size:24px">Wie ben jij?</div>
          ${view.opties.map((o) => `<button class="knop" data-slot="${esc(o.slot)}" style="border-color:${esc(o.kleur)}" ${o.bezet ? 'disabled' : ''}>
            Ik ben ${esc(o.naam)}${o.bezet ? '<small>al bezet</small>' : (o.rol ? `<small>${esc(o.rol)}</small>` : '')}</button>`).join('')}
          </div>`;
        app.querySelectorAll('[data-slot]').forEach((b) => b.addEventListener('click', () => { houWakker(); net.send({ t: 'claim', slot: b.dataset.slot }); }));
        break;

      case 'klaar':
        app.innerHTML = `${naambalk}<div class="midden">
          <div class="kop" style="font-size:46px">Klaar voor actie?</div>
          <div>Jij speelt als <b>${esc(view.naam)}</b>.</div>
          <button class="knop" id="klaar" style="font-size:30px">KLAAR!</button>
          <button class="knop" id="los" style="border-color:#666;font-size:16px;padding:10px">Oeps, ik ben iemand anders</button>
        </div>`;
        document.getElementById('klaar').onclick = () => { houWakker(); net.send({ t: 'klaar' }); };
        document.getElementById('los').onclick = () => net.send({ t: 'loslaten' });
        break;

      case 'wacht':
        app.innerHTML = `${naambalk}<div class="midden">
          <div class="groot ${view.stemming === 'goed' ? 'goed' : view.stemming === 'fout' ? 'fout' : ''}">${esc(view.tekst || 'Kijk naar de tv!')}</div>
        </div>`;
        break;

      case 'pad':
        bouwPad();
        break;

      case 'vraag':
        app.innerHTML = `${naambalk}<div class="vraag">${esc(view.vraag)}</div>
          <div class="opties">${view.opties.map((o, i) => `<button class="knop ${view.gekozen === i ? 'gekozen' : ''}" data-i="${i}" ${view.gekozen !== null && view.gekozen !== undefined ? 'disabled' : ''}><b>${'ABCD'[i]}</b><span>${esc(o)}</span></button>`).join('')}</div>
          <div class="status">${view.gekozen !== null && view.gekozen !== undefined ? 'Antwoord verstuurd. Kijk naar de tv!' : 'Kies snel, de tijd loopt!'}</div>`;
        app.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => net.send({ t: 'antwoord', i: Number(b.dataset.i) })));
        break;

      case 'lees':
        app.innerHTML = `${naambalk}<div class="midden">
          <div class="kop" style="font-size:36px">${view.samen ? 'Lees samen voor!' : 'Jij leest voor!'}</div>
          <div class="regels">${view.regels.map(esc).join('<br>')}</div>
          <button class="knop" id="verder" style="font-size:24px">Volgende</button></div>`;
        document.getElementById('verder').onclick = () => net.send({ t: 'verder' });
        break;

      case 'code':
        app.innerHTML = `${naambalk}<div class="midden">
          <div class="kop" style="font-size:40px">Jouw buit</div>
          <div class="code">${esc(view.code)}</div>
          <div class="regels" style="font-size:19px">${esc(view.tekst)}</div>
          ${view.open ? '<div class="groot goed">✓ Kistje open!</div>' : '<button class="knop" id="open" style="font-size:26px">KISTJE OPEN!</button><div style="opacity:.7;font-size:15px">Tik pas als je slot echt open is.</div>'}</div>`;
        if (!view.open) document.getElementById('open').onclick = () => net.send({ t: 'open' });
        break;
    }
  }

  function bouwPad() {
    const helftTekst = view.helft === 'boven' ? 'Jij verdedigt de BOVENSTE helft' : view.helft === 'onder' ? 'Jij verdedigt de ONDERSTE helft' : 'Schuif je vinger omhoog en omlaag';
    app.innerHTML = `<div class="naambalk"><span>${esc(view.naam)}</span><span>${esc(view.rol || '')}</span></div>
      <div id="pad"><div class="lijn" style="top:50%"></div><div class="uitleg">${helftTekst}</div></div>`;
    const pad = document.getElementById('pad'), lijn = pad.querySelector('.lijn');
    let laatst = 0, wacht = null, y = 0.5;
    function verstuur() { net.send({ t: 'pos', y }); laatst = performance.now(); wacht = null; }
    function beweeg(e) {
      e.preventDefault();
      const r = pad.getBoundingClientRect();
      const p = e.touches ? e.touches[0] : e;
      y = Math.max(0, Math.min(1, (p.clientY - r.top) / r.height));
      lijn.style.top = (y * 100) + '%';
      const nu = performance.now();
      if (nu - laatst > 25) verstuur(); else if (!wacht) wacht = setTimeout(verstuur, 25);
    }
    pad.addEventListener('touchstart', beweeg, { passive: false });
    pad.addEventListener('touchmove', beweeg, { passive: false });
    pad.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') { pad.setPointerCapture(e.pointerId); beweeg(e); } });
    pad.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch' && e.buttons) beweeg(e); });
  }

  render(true);
})();

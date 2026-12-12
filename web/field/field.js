'use strict';
(() => {
  const language = new URLSearchParams(location.search).get('lang');
  const english = language === 'en' || (language !== 'pt' && !navigator.language.toLowerCase().startsWith('pt'));
  const say = (pt,en) => english ? en : pt;
  const id = key => document.getElementById(key);
  document.documentElement.lang = english ? 'en' : 'pt-PT';
  document.querySelector('[hreflang="'+(english?'en':'pt')+'"]').setAttribute('aria-current','page');
  if (english) for (const node of document.querySelectorAll('[data-en]')) node.textContent = node.dataset.en;

  function clear() {
    document.querySelectorAll('[data-field]').forEach(node => node.textContent = '—');
    id('field-receipt').hidden = true;
    id('receipt-value').textContent = '—';
    if (id('shadow-release')) id('shadow-release').textContent = '—';
    id('field-time').textContent = '';
  }
  async function refresh() {
    try {
      const response = await fetch('/api/field/status',{cache:'no-store'});
      if (response.status === 404) {
        clear();
        if (id('shadow-release')) id('shadow-release').textContent = say('reservado', 'private');
        id('field-sync').textContent = say('Estado reservado à equipa', 'Field status is private');
        return;
      }
      if (!response.ok) throw Error(response.status);
      const data = await response.json();
      for (const node of document.querySelectorAll('[data-field]')) {
        const value = data[node.dataset.field];
        node.textContent = Number.isFinite(value) ? String(value) : '—';
      }
      const {verified_sessions:verified,sessions_checked:checked} = data;
      const measured = Number.isInteger(verified) && Number.isInteger(checked) && checked > 0 && verified >= 0 && verified <= checked;
      id('field-receipt').hidden = !measured;
      if (measured) {
        id('field-receipt').max = checked;
        id('field-receipt').value = verified;
      }
      id('receipt-value').textContent = measured ? verified+' / '+checked : checked===0 ? say('Sem sessões verificadas pelo DGX','No sessions checked') : '—';
      id('field-sync').textContent = data.demo ? say('Demonstração', 'Demo') : say('Área da equipa', 'Team view');
      const time = Date.parse(data.latest_report_at);
      id('field-time').textContent = Number.isFinite(time) ? say('Último relatório: ','Latest report: ')+new Date(time).toISOString() : say('Ainda sem relatório de rover.','Awaiting first rover report.');
      const names = {ready:say('pronto','ready'),blocked:say('bloqueado','blocked'),pending:say('pendente','pending')};
      if (id('shadow-release')) id('shadow-release').textContent = names[data.shadow_release_status] || say('desconhecido','unknown');
    } catch {
      clear(); id('field-sync').textContent = say('Estado indisponível','Status unavailable');
    }
    setTimeout(refresh,60000);
  }
  refresh();
})();

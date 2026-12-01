// Страница подписи перехода. Кошелёк — расширение браузера (Rabby, MetaMask: window.ethereum, EIP-1193).
// Порядок: предложение → подключение кошелька (сеть Ethereum, тот же адрес) → свежая котировка Enso →
// approve на точную сумму (если нужно) → основная транзакция → сервер ждёт receipt и пишет в Telegram.
// Весь текст выводится через textContent (данные с сервера и из сети не интерпретируются как HTML).

const qs = new URLSearchParams(location.search);
const ID = qs.get('p');
const TOKEN = qs.get('t');
const $ = (id) => document.getElementById(id);
const pct = (x) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(2)}%`);
const usd = (x) => (x === null || x === undefined ? '—' : `$${Number(x).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const ETHERSCAN = 'https://etherscan.io/tx/';

let proposal = null;
let account = null;
let quote = null;
let busy = false;

function status(text, kind = 'muted') {
  const el = $('status');
  el.textContent = text;
  el.className = kind;
}

function log(text, kind, hash) {
  const li = document.createElement('li');
  li.textContent = text;
  if (kind) li.className = kind;
  if (hash) {
    li.append(' ');
    const a = document.createElement('a');
    a.href = ETHERSCAN + hash;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'Etherscan';
    li.append(a);
  }
  $('log').append(li);
}

async function api(method, path, body) {
  const r = await fetch(`/api/proposals/${encodeURIComponent(ID)}${path}`, {
    method,
    headers: { 'x-proposal-token': TOKEN, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status, body: j });
  return j;
}

const ERRORS = {
  link_invalid_or_expired: 'Ссылка недействительна или истекла — откройте свежее предложение в Telegram.',
  not_found: 'Предложение не найдено.',
  wallet_mismatch: 'Подключён другой адрес — переключите аккаунт в кошельке на адрес предложения.',
  quote_unavailable: 'Котировка сейчас недоступна (Enso или сеть) — попробуйте через минуту.',
  status: 'Предложение уже не активно.',
};
const explain = (e) => ERRORS[e?.message] ?? e?.message ?? String(e);

function show(id, on = true) {
  $(id).hidden = !on;
}

function renderProposal(p) {
  $('title').textContent = `${p.from.name} → ${p.to.name}`;
  $('from').textContent = `${p.from.name} · ${pct(p.from.apy)} · Pharos ${p.from.risk}`;
  $('to').textContent = `${p.to.name} · ${pct(p.to.apy)} · Pharos ${p.to.risk}`;
  $('value').textContent = usd(p.value_in_usd);
  $('payback').textContent = p.payback_days === null ? '—' : `${p.payback_days.toFixed(1)} дн.`;
  $('gain').textContent = usd(p.gain_30d_usd);
  $('wallet').textContent = p.wallet;
  if (p.research?.summary) {
    $('research').textContent = `Ресерч: ${p.research.summary}`;
    show('research');
  }
  show('proposal');
}

async function load() {
  if (!ID || !TOKEN) return status('В ссылке нет предложения — откройте её из Telegram.', 'err');
  try {
    proposal = await api('GET', '');
  } catch (e) {
    return status(explain(e), 'err');
  }
  renderProposal(proposal);
  const active = ['sent', 'signing', 'stale'].includes(proposal.status);
  if (!active) return status(`Статус: ${proposal.status}. Действий не требуется.`);
  if (!window.ethereum)
    return status('Кошелёк не найден. Откройте страницу в браузере с Rabby или MetaMask (или во встроенном браузере кошелька).', 'err');
  status('Подключите кошелёк, чтобы получить свежую котировку.');
  show('connect');
  show('reject');
}

async function connect() {
  const eth = window.ethereum;
  const [acc] = await eth.request({ method: 'eth_requestAccounts' });
  const chain = await eth.request({ method: 'eth_chainId' });
  if (chain !== '0x1') {
    status('Переключаю кошелёк на сеть Ethereum…');
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x1' }] });
  }
  account = String(acc).toLowerCase();
  if (account !== proposal.wallet) {
    status(`Подключён ${short(account)}, а предложение для ${short(proposal.wallet)}. Переключите аккаунт.`, 'err');
    return false;
  }
  show('connect', false);
  return true;
}

function renderQuote(q) {
  quote = q;
  const k = q.quote ?? {};
  $('q-out').textContent = `${usd(k.value_out_usd)} (из ${usd(k.value_in_usd)})`;
  $('q-min').textContent = k.min_amount_out ? `${(Number(BigInt(k.min_amount_out) / 10n ** 12n) / 1e6).toLocaleString('en-US')} долей` : '—';
  $('q-impact').textContent = k.price_impact === null ? '—' : pct(k.price_impact);
  $('q-gas').textContent = k.gas_usd === null ? '—' : `до ${usd(k.gas_usd)}`;
  $('q-steps').textContent =
    q.status === 'signing' ? (q.approvals?.length ? 'approve на точную сумму + переход' : 'переход (approve не нужен)') : '—';
  const w = $('warnings');
  w.replaceChildren(...(q.warnings ?? []).map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  show('quote');
  show('requote');
  show('sign', q.status === 'signing');
  if (q.status === 'signing') {
    const s = q.summary;
    status(
      s
        ? `Переход выгоден: ${pct(s.apy_from)} → ${pct(s.apy_to)}, окупаемость ${s.payback_days === null ? '—' : s.payback_days.toFixed(1) + ' дн'}. Котировка действует ~2 минуты.`
        : 'Переход выгоден. Котировка действует ~2 минуты.',
      'ok',
    );
  } else status('Сейчас переход невыгоден — подписывать не нужно. Причины ниже.', 'err');
}

async function getQuote() {
  status('Запрашиваю свежую котировку Enso…');
  show('sign', false);
  renderQuote(await api('POST', '/quote', { wallet: account }));
}

const hex = (v) => '0x' + BigInt(v ?? 0).toString(16);

async function send(tx) {
  return window.ethereum.request({
    method: 'eth_sendTransaction',
    params: [{ from: account, to: tx.to, data: tx.data, value: hex(tx.value) }],
  });
}

async function waitReceipt(hash) {
  for (;;) {
    const r = await window.ethereum.request({ method: 'eth_getTransactionReceipt', params: [hash] });
    if (r) return r;
    await new Promise((res) => setTimeout(res, 3000));
  }
}

async function sign() {
  for (const a of quote.approvals ?? []) {
    status('Подтвердите approve в кошельке (ровно на сумму свопа)…');
    const h = await send(a.tx);
    await api('POST', '/submitted', { kind: 'approve', hash: h });
    log('approve отправлен', '', h);
    status('Жду подтверждения approve…');
    const r = await waitReceipt(h);
    if (r.status !== '0x1') {
      log('approve не прошёл', 'err', h);
      return status('approve отклонён сетью — переход не отправлен.', 'err');
    }
    log('approve подтверждён', 'ok', h);
  }
  status('Подтвердите переход в кошельке…');
  const h = await send(quote.tx);
  await api('POST', '/submitted', { kind: 'main', hash: h });
  show('sign', false);
  show('requote', false);
  show('reject', false);
  log('переход отправлен', '', h);
  status('Транзакция отправлена. Жду подтверждения — результат придёт и в Telegram.');
  const r = await waitReceipt(h);
  if (r.status === '0x1') {
    log('переход выполнен', 'ok', h);
    status('✅ Готово: переход выполнен.', 'ok');
  } else {
    log('транзакция отклонена сетью', 'err', h);
    status('Транзакция не прошла (revert). Средства остались на месте, кроме газа.', 'err');
  }
}

/** Обёртка для кнопок: одна операция за раз, ошибки — в статус. */
const action = (fn) => async () => {
  if (busy) return;
  busy = true;
  document.querySelectorAll('button').forEach((b) => (b.disabled = true));
  try {
    await fn();
  } catch (e) {
    if (e?.code === 4001) status('Отменено в кошельке.', 'muted');
    else status(explain(e), 'err');
  } finally {
    busy = false;
    document.querySelectorAll('button').forEach((b) => (b.disabled = false));
  }
};

$('connect').onclick = action(async () => {
  if (await connect()) await getQuote();
});
$('requote').onclick = action(getQuote);
$('sign').onclick = action(sign);
$('reject').onclick = action(async () => {
  await api('POST', '/reject');
  ['connect', 'requote', 'sign', 'reject'].forEach((id) => show(id, false));
  status('Предложение отклонено.');
});

window.ethereum?.on?.('accountsChanged', () => location.reload());
load();

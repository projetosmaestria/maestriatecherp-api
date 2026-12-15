// Simulador da API do XKEYchat para o ambiente demo e os testes (dados fictícios; nada sai da máquina).
// Não existe conta de teste do XKEYchat: todo teste do SAX Web usa este simulador, nunca a API real.
// Sobe junto com a API demo (subir.sh); a configuração XKEYchat das empresas do demo aponta a URL para cá.
// Sozinho: node demo/xkeychat_simulado.js [porta]   (padrão 3097)
// Nos testes: const sim = require('./demo/xkeychat_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (formato de https://flwchat.readme.io/ e do SAX desktop, uIntegracaoHelena.pas):
//   GET  /chat/v1/channel?ChannelType=Whatsapp        canais
//   GET  /chat/v1/template?pageSize&pageNumber        { items, totalItems }
//   GET  /core/v2/department | /core/v1/agent | /chat/v1/chatbot | /core/v1/portfolio
//   GET  /core/v1/contact/phonenumber/:tel            contato ou 404
//   POST /core/v1/contact | PUT /core/v2/contact/:id
//   GET  /core/v2/file?type=UNDEFINED&Name=x          { urlUpload, tempFileId } → PUT urlUpload → POST /core/v2/file { tempFileId } → { id }
//   POST /chat/v1/message/send                        { id, status: QUEUED } (sem espera); depois manda o webhook
//                                                     MESSAGE_UPDATED (SENT e DELIVERED; telefone terminado em 0000 → FAILED)
//   POST /chat/v1/send/text                           { id, sessionId, status }
//   GET  /chat/v1/message/:id | /chat/v1/message/:id/status
//   GET  /chat/v2/session/:id                         atendimento (um aberto por telefone: o envio usa o aberto ou abre outro)
//   PUT  /chat/v1/session/:id/complete                conclui o atendimento (corpo guardado em sessao.conclusao)
// Autenticação: Authorization: Bearer token-ficticio-xkeychat (outro token → 401).
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar429, falhar500, demorarMs,
//   falharEnvio, webhook (URL que recebe os eventos), atrasoWebhookMs }, POST /_simulador/reiniciar,
//   POST /_simulador/evento { id, status, failureReason } (manda um MESSAGE_UPDATED para o webhook),
//   POST /_simulador/sessao { to, minutosAtras, clienteEscreveu } (atendimento já aberto para o telefone),
//   POST /_simulador/resposta { to, text? } (o cliente escreve no atendimento aberto; com `text`, a mensagem do contato
//   fica em /chat/v1/message/:id e o webhook recebe MESSAGE_RECEIVED — ex.: SIM ao termo de entrega do retrabalho).
const http = require('http');
const crypto = require('crypto');

const TOKEN = 'token-ficticio-xkeychat';
const uuid = () => crypto.randomUUID();

function dadosIniciais() {
  return {
    canais: [
      { id: 'c0a8b1e2-0000-4000-8000-000000000001', name: 'Comercial (fictício)', identity: '5543990000001', active: true, type: 'CLOUDAPI_WHATSAPP' },
      { id: 'c0a8b1e2-0000-4000-8000-000000000002', name: 'Cobrança (fictício)', identity: '5543990000002', active: true, type: 'CLOUDAPI_WHATSAPP' },
      // Canal não oficial (modelo de mensagem): os modelos dele servem ao formato "WhatsApp - modelo de mensagem" da carta
      { id: 'c0a8b1e2-0000-4000-8000-000000000003', name: 'Atendimento (fictício)', identity: '5543990000003', active: true, type: 'ZAPI_WHATSAPP' },
    ],
    templates: [
      { id: 'a1000000-0000-4000-8000-000000000001', name: 'cobranca_vencida', text: 'Olá {{nome}}, o título {{documento}} de {{valor}} venceu em {{vencimento}}.', status: 'APPROVED', fileType: null, active: true, channelId: 'c0a8b1e2-0000-4000-8000-000000000002' },
      { id: 'a1000000-0000-4000-8000-000000000002', name: 'boleto_disponivel', text: 'Olá {{nome}}, segue o boleto do documento {{documento}}.', status: 'APPROVED', fileType: 'DOCUMENT', active: true, channelId: 'c0a8b1e2-0000-4000-8000-000000000002' },
      { id: 'a1000000-0000-4000-8000-000000000003', name: 'aviso_geral', text: 'Olá {{nome}}! {{mensagem}}', status: 'APPROVED', fileType: null, active: true, channelId: 'c0a8b1e2-0000-4000-8000-000000000001' },
      { id: 'a1000000-0000-4000-8000-000000000004', name: 'lembrete_pagamento', text: 'Oi {{nome}}, lembrete: o documento {{documento}} vence em {{vencimento}}. Pix: {{pix}}', status: 'APPROVED', fileType: null, active: true, channelId: 'c0a8b1e2-0000-4000-8000-000000000003' },
      { id: 'a1000000-0000-4000-8000-000000000005', name: 'campanha_antiga', text: 'Promoção encerrada {{nome}}', status: 'APPROVED', fileType: null, active: false, channelId: 'c0a8b1e2-0000-4000-8000-000000000001' },
    ],
    equipes: [{ id: 'd1000000-0000-4000-8000-000000000001', name: 'Financeiro' }, { id: 'd1000000-0000-4000-8000-000000000002', name: 'Vendas' }],
    atendentes: [{ id: 'e1000000-0000-4000-8000-000000000001', name: 'Atendente Demo 1', email: 'atendente1@exemplo.com' }, { id: 'e1000000-0000-4000-8000-000000000002', name: 'Atendente Demo 2', email: 'atendente2@exemplo.com' }],
    chatbots: [{ id: 'f1000000-0000-4000-8000-000000000001', name: 'Robô da cobrança' }],
    carteiras: [{ id: 'b1000000-0000-4000-8000-000000000001', name: 'Carteira Norte' }, { id: 'b1000000-0000-4000-8000-000000000002', name: 'Carteira Sul' }],
    contatos: [],
    arquivos: new Map(),
    mensagens: [],
    sessoes: [],
  };
}

function criar() {
  let db = dadosIniciais();
  const config = { falhar429: 0, falhar500: 0, demorarMs: 0, falharEnvio: 0, webhook: process.env.XKEYCHAT_SIMULADO_WEBHOOK || '', atrasoWebhookMs: 200, contador: 0 };
  const chamadas = [];
  let porta = 0;

  const json = (res, status, dados, extras = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extras }); res.end(dados === undefined ? '' : JSON.stringify(dados)); };
  const agoraIso = (minutos = 0) => new Date(Date.now() - minutos * 60000).toISOString();
  /** Atendimento aberto do telefone ou um novo (como o XKEYchat: a mensagem entra no atendimento em andamento). */
  function sessaoDo(to) {
    let s = db.sessoes.find((x) => x.to === to && x.status !== 'COMPLETED');
    if (!s) { s = { id: uuid(), to, status: 'IN_PROGRESS', createdAt: agoraIso(), startAt: agoraIso(), endAt: null, lastMessageIn: null, conclusao: null }; db.sessoes.push(s); }
    return s;
  }
  const lerCorpo = (req) => new Promise((ok) => { const partes = []; req.on('data', (c) => partes.push(c)); req.on('end', () => ok(Buffer.concat(partes))); });

  function avisar(mensagem, status, falha = null) {
    mensagem.status = status;
    if (falha) mensagem.failureReason = falha;
    if (!config.webhook) return;
    const corpo = JSON.stringify({ eventType: 'MESSAGE_UPDATED', date: new Date().toISOString(), content: { id: mensagem.id, sessionId: mensagem.sessionId, status, failureReason: falha, direction: 'FROM_HUB' } });
    const u = new URL(config.webhook);
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(corpo) } });
    r.on('error', () => {});
    r.end(corpo);
  }

  function agendarSituacao(m) {
    const falha = /0000$/.test(m.to) ? 'Número sem WhatsApp (simulado)' : null;
    setTimeout(() => {
      if (falha) return avisar(m, 'FAILED', falha);
      avisar(m, 'SENT');
      setTimeout(() => avisar(m, 'DELIVERED'), config.atrasoWebhookMs);
    }, config.atrasoWebhookMs).unref();
  }

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const caminho = url.pathname;
    const bruto = await lerCorpo(req);
    let corpo = {};
    const ehJson = String(req.headers['content-type'] || '').includes('json');
    try { corpo = bruto.length && ehJson ? JSON.parse(bruto.toString('utf8')) : {}; } catch (e) { return json(res, 400, { text: 'JSON inválido' }); }
    chamadas.push({ metodo: req.method, caminho, corpo: ehJson ? corpo : `(${bruto.length} bytes)`, autorizacao: req.headers.authorization ? 'Bearer ***' : '', em: new Date().toISOString() });

    // Controle do simulador
    if (caminho === '/_simulador/estado') return json(res, 200, { chamadas, mensagens: db.mensagens, contatos: db.contatos, arquivos: [...db.arquivos.keys()], config });
    if (caminho === '/_simulador/config' && req.method === 'POST') { Object.assign(config, corpo); return json(res, 200, config); }
    if (caminho === '/_simulador/reiniciar' && req.method === 'POST') {
      db = dadosIniciais(); chamadas.length = 0;
      Object.assign(config, { falhar429: 0, falhar500: 0, demorarMs: 0, falharEnvio: 0, contador: 0 });
      return json(res, 200, { ok: true });
    }
    if (caminho === '/_simulador/sessao' && req.method === 'POST') {
      const inicio = agoraIso(Number(corpo.minutosAtras) || 0);
      const s = { id: uuid(), to: corpo.to, status: 'IN_PROGRESS', createdAt: inicio, startAt: inicio, endAt: null, lastMessageIn: corpo.clienteEscreveu ? inicio : null, conclusao: null };
      db.sessoes.push(s);
      return json(res, 200, s);
    }
    if (caminho === '/_simulador/resposta' && req.method === 'POST') {
      const s = sessaoDo(corpo.to);
      s.lastMessageIn = agoraIso();
      if (corpo.text === undefined) return json(res, 200, s);
      const recebida = { id: uuid(), sessionId: s.id, to: null, de: corpo.to, body: { text: String(corpo.text) }, status: 'RECEIVED', direction: 'TO_HUB', criadaEm: agoraIso() };
      db.mensagens.push(recebida);
      if (config.webhook) {
        const evento = JSON.stringify({ eventType: 'MESSAGE_RECEIVED', date: agoraIso(), content: { id: recebida.id, sessionId: s.id, direction: 'TO_HUB', text: recebida.body.text, contact: { phonenumber: corpo.to } } });
        const u = new URL(config.webhook);
        const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(evento) } });
        r.on('error', () => {});
        r.end(evento);
      }
      return json(res, 200, { sessao: s, mensagem: recebida });
    }
    if (caminho === '/_simulador/evento' && req.method === 'POST') {
      const m = db.mensagens.find((x) => x.id === corpo.id);
      if (!m) return json(res, 404, { text: 'Mensagem não encontrada' });
      avisar(m, corpo.status || 'READ', corpo.failureReason || null);
      return json(res, 200, { ok: true });
    }

    // Upload direto (imita a URL assinada do armazenamento: sem token)
    let m = caminho.match(/^\/_upload\/([\w-]+)$/);
    if (m && req.method === 'PUT') {
      const temp = db.arquivos.get(m[1]);
      if (!temp) return json(res, 404, { text: 'Upload não encontrado' });
      temp.tamanho = bruto.length; temp.tipo = req.headers['content-type'] || '';
      return json(res, 200, undefined);
    }

    if (String(req.headers.authorization || '') !== `Bearer ${TOKEN}`) return json(res, 401, { text: 'Unauthorized' });
    config.contador += 1;
    if (config.demorarMs > 0) await new Promise((ok) => setTimeout(ok, config.demorarMs));
    if (config.falhar429 > 0) { config.falhar429 -= 1; return json(res, 429, { text: 'Too Many Requests' }, { 'Retry-After': '2' }); }
    if (config.falhar500 > 0) { config.falhar500 -= 1; return json(res, 500, { error: true, text: 'Erro interno simulado' }); }

    const lista = (itens) => json(res, 200, { items: itens, totalItems: itens.length, pageNumber: 1, pageSize: 100 });
    if (caminho === '/chat/v1/channel') return json(res, 200, db.canais);
    if (caminho === '/chat/v1/template') return lista(Number(url.searchParams.get('pageNumber') || 1) > 1 ? [] : db.templates);
    if (caminho === '/core/v2/department') return json(res, 200, db.equipes);
    if (caminho === '/core/v1/agent') return json(res, 200, db.atendentes);
    if (caminho === '/chat/v1/chatbot') return json(res, 200, db.chatbots);
    if (caminho === '/core/v1/portfolio') return json(res, 200, db.carteiras);

    m = caminho.match(/^\/core\/v1\/contact\/phonenumber\/(\d+)$/);
    if (m) { const c = db.contatos.find((x) => x.phoneNumber === m[1]); return c ? json(res, 200, c) : json(res, 404, { text: 'Contact not found' }); }
    if (caminho === '/core/v1/contact' && req.method === 'POST') {
      if (!corpo.phoneNumber) return json(res, 400, { text: 'phoneNumber obrigatório' });
      if (db.contatos.some((x) => x.phoneNumber === corpo.phoneNumber)) return json(res, 409, { text: 'Contato já existe' });
      const c = { id: uuid(), name: corpo.name || '', phoneNumber: corpo.phoneNumber, portfolioIds: corpo.portfolioIds || [] };
      db.contatos.push(c);
      return json(res, 200, c);
    }
    m = caminho.match(/^\/core\/v2\/contact\/([\w-]+)$/);
    if (m && req.method === 'PUT') {
      const c = db.contatos.find((x) => x.id === m[1]);
      if (!c) return json(res, 404, { text: 'Contact not found' });
      if (corpo.name) c.name = corpo.name;
      if (corpo.portfolioIds) c.portfolioIds = corpo.portfolioIds;
      return json(res, 200, c);
    }

    if (caminho === '/core/v2/file' && req.method === 'GET') {
      const temp = uuid();
      db.arquivos.set(temp, { nome: url.searchParams.get('Name') || '', tamanho: 0 });
      return json(res, 200, { urlUpload: `http://127.0.0.1:${porta}/_upload/${temp}`, tempFileId: temp });
    }
    if (caminho === '/core/v2/file' && req.method === 'POST') {
      const temp = db.arquivos.get(corpo.tempFileId);
      if (!temp || !temp.tamanho) return json(res, 400, { text: 'Arquivo temporário não enviado' });
      temp.id = uuid();
      return json(res, 200, { id: temp.id, name: temp.nome });
    }

    if (caminho === '/chat/v1/message/send' && req.method === 'POST') {
      if (!corpo.to || !corpo.body || !(corpo.body.text || corpo.body.templateId || corpo.body.fileId || corpo.body.fileUrl)) return json(res, 400, { text: 'to e body são obrigatórios' });
      if (config.falharEnvio > 0) { config.falharEnvio -= 1; return json(res, 400, { text: 'Canal desconectado (simulado)' }); }
      const msg = { id: uuid(), sessionId: sessaoDo(corpo.to).id, to: corpo.to, from: corpo.from || null, body: corpo.body, botId: corpo.botId || null, botKey: corpo.botKey || null,
        user: corpo.user || null, department: corpo.department || null, status: 'QUEUED', direction: 'FROM_HUB', criadaEm: new Date().toISOString() };
      db.mensagens.push(msg);
      agendarSituacao(msg);
      return json(res, 200, { id: msg.id, sessionId: msg.sessionId, status: 'QUEUED', createdAt: msg.criadaEm });
    }
    if (caminho === '/chat/v1/send/text' && req.method === 'POST') {
      const msg = { id: uuid(), sessionId: corpo.sessionId || uuid(), to: corpo.to || null, body: { text: corpo.text }, status: 'SENT', direction: 'FROM_HUB', criadaEm: new Date().toISOString() };
      db.mensagens.push(msg);
      return json(res, 200, { id: msg.id, sessionId: msg.sessionId, status: msg.status });
    }
    m = caminho.match(/^\/chat\/v1\/message\/([\w-]+)(\/status)?$/);
    if (m && req.method === 'GET') {
      const msg = db.mensagens.find((x) => x.id === m[1]);
      if (!msg) return json(res, 404, { text: 'Message not found' });
      return json(res, 200, m[2] ? { id: msg.id, status: msg.status, failureReason: msg.failureReason || null } : { id: msg.id, sessionId: msg.sessionId, direction: msg.direction, text: (msg.body || {}).text || null, status: msg.status, createdAt: msg.criadaEm });
    }
    m = caminho.match(/^\/chat\/v2\/session\/([\w-]+)$/);
    if (m && req.method === 'GET') {
      const s = db.sessoes.find((x) => x.id === m[1]);
      if (!s) return json(res, 404, { text: 'Session not found' });
      const { conclusao, to, ...publica } = s;
      return json(res, 200, publica);
    }
    m = caminho.match(/^\/chat\/v1\/session\/([\w-]+)\/complete$/);
    if (m && req.method === 'PUT') {
      const s = db.sessoes.find((x) => x.id === m[1]);
      if (!s) return json(res, 404, { text: 'Session not found' });
      s.status = 'COMPLETED'; s.endAt = agoraIso(); s.conclusao = corpo;
      const { conclusao, to, ...publica } = s;
      return json(res, 200, publica);
    }
    return json(res, 404, { text: 'Recurso não encontrado no simulador' });
  });

  return {
    servidor, chamadas, config,
    get db() { return db; },
    ouvir: (p = 0) => new Promise((ok) => servidor.listen(p, '127.0.0.1', () => { porta = servidor.address().port; ok(porta); })),
    fechar: () => new Promise((ok) => servidor.close(() => ok())),
  };
}

module.exports = { criar, dadosIniciais, TOKEN };

if (require.main === module) {
  const p = Number(process.argv[2] || process.env.PORTA_XKEYCHAT || 3097);
  criar().ouvir(p).then((x) => console.log(`XKEYchat simulado em http://127.0.0.1:${x}`));
}

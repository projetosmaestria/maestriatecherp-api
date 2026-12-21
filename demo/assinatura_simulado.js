// Simulador das plataformas de assinatura eletrônica (XKEY Assinatura/PlugSign e D4Sign) para o ambiente demo e os
// testes (dados fictícios; nada sai da máquina). Todo teste do SAX Web usa este simulador, nunca as APIs reais.
// Sobe junto com a API demo (subir.sh); as integrações do demo apontam a URL para cá:
//   XKEY Assinatura: http://127.0.0.1:<porta>/xkey      D4Sign: http://127.0.0.1:<porta>/d4sign
// Sozinho: node demo/assinatura_simulado.js [porta]   (padrão 3096)
// Nos testes: const sim = require('./demo/assinatura_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas:
//   /xkey    (o que o SAX desktop chama em _Shared/integracoes/XKEYassinaturaeletronica; Authorization: Bearer token-ficticio-assinatura)
//            POST /files/upload (multipart) → { data: { document_key } }; POST /requests/documents → { data: { id, signing_key } };
//            POST /requests/cancelled { signing_key }; POST /reminders/email { signing_key }
//            Retorno: só pelo header x-retorno (a API do SAX Web manda só para endereço local), em JSON { document_key, status }.
//   /d4sign  (documentação https://docapi.d4sign.com.br; tokenAPI e cryptKey na query string: tokenAPI=token-ficticio-d4sign,
//            cryptKey=chave-ficticia-d4sign)
//            GET  /api/v1/safes → [{ uuid_safe, name-safe }] (dois cofres)
//            GET  /api/v1/folders/:cofre/find → [{ uuid_safe, uuid_folder, name, dt_cadastro }]
//            POST /api/v1/documents/:cofre/upload (multipart file [+ uuid_folder]) → { uuid }
//            POST /api/v1/documents/:uuid/webhooks { url } → { message: "Webhook successfully registered" }
//            POST /api/v1/documents/:uuid/createlist { signers } → { message: [{ key_signer, email, status: "created" }] }
//            POST /api/v1/documents/:uuid/sendtosigner { skip_email, workflow, message } → { message: "File sent to successfully signing" }
//            GET  /api/v1/documents/:uuid → [{ uuidDoc, nameDoc, statusId, statusName }]
//            GET  /api/v1/documents/:uuid/list → [{ uuidDoc, statusId, list: [{ key_signer, email, signed }] }]
//            POST /api/v1/documents/:uuid/resend { email, key_signer } → { message }
//            POST /api/v1/documents/:uuid/cancel { comment } → documento com statusId 6
//            POST /api/v1/documents/:uuid/download { type, language } → { url, name } (link temporário, sem token)
//            Webhook (POSTBack 1.0): POST urlencoded na URL cadastrada com uuid, type_post, message [, email]
//            (1 finalizado, 2 e-mail não entregue, 3 cancelado, 4 um signatário assinou).
// Controle: GET /_simulador/estado, POST /_simulador/reiniciar,
//   POST /_simulador/assinar { documento, situacao: "assinado" | "recusado" | "cancelado" | "nao_entregue", email }
//   (D4Sign "assinado": um retorno 4 por signatário e depois o 1; manda o retorno para a API).
const http = require('http');
const crypto = require('crypto');

const TOKEN_XKEY = 'token-ficticio-assinatura';
const TOKEN_D4 = 'token-ficticio-d4sign';
const CHAVE_D4 = 'chave-ficticia-d4sign';
// Cofres e pastas fictícios da conta D4Sign
const COFRES_D4 = [
  { uuid: 'cofre-ficticio-0001', nome: 'Contratos (fictício)', pastas: [{ uuid: 'pasta-ficticia-0001', nome: 'Clientes' }, { uuid: 'pasta-ficticia-0002', nome: 'Fornecedores' }] },
  { uuid: 'cofre-ficticio-0002', nome: 'Orçamentos e pedidos (fictício)', pastas: [{ uuid: 'pasta-ficticia-0003', nome: '2026' }] },
];
const FASES_D4 = { 1: 'Processando', 2: 'Aguardando Signatários', 3: 'Aguardando Assinaturas', 4: 'Finalizado', 5: 'Arquivado', 6: 'Cancelado', 7: 'Editando' };

/** O PDF dentro do multipart (de %PDF- até o fim da parte). */
function pdfDoMultipart(bruto) {
  const inicio = bruto.indexOf('%PDF-');
  if (inicio < 0) return Buffer.alloc(0);
  const fim = bruto.indexOf('\r\n--', inicio);
  return bruto.subarray(inicio, fim < 0 ? bruto.length : fim);
}

function criar() {
  let docs = new Map();
  let endereco = '';
  const ler = (req) => new Promise((resolve) => { const partes = []; req.on('data', (p) => partes.push(p)); req.on('end', () => resolve(Buffer.concat(partes))); });
  const responder = (res, status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };
  const fase = (doc) => ({ uuidDoc: doc.id, nameDoc: doc.nome || 'contrato.pdf', type: 'application/pdf', uuidSafe: doc.cofre, safeName: 'Contratos (fictício)',
    statusId: String(doc.statusId), statusName: FASES_D4[doc.statusId], statusComment: doc.comentario || '', whoCanceled: doc.statusId === 6 ? 'simulador@exemplo.com.br' : '' });

  async function postar(url, corpo, formato) {
    const r = await fetch(url, formato === 'json'
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      : { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(corpo).toString() }).catch(() => null);
    return { enviado: !!r, status: r ? r.status : 0, tipo: corpo.type_post || corpo.status };
  }

  /** Manda o(s) retorno(s) da situação para a API, no formato de cada plataforma. */
  async function retornar(doc, situacao, email) {
    if (doc.plataforma === 'XKEY') {
      if (!doc.retorno) return [{ enviado: false }];
      return [await postar(doc.retorno, { document_key: doc.id, status: situacao === 'assinado' ? 'signed' : situacao === 'cancelado' ? 'cancelled' : 'refused' }, 'json')];
    }
    if (!doc.webhook) return [{ enviado: false }];
    const envios = [];
    if (situacao === 'assinado') {
      for (const s of doc.signatarios || []) envios.push(await postar(doc.webhook, { uuid: doc.id, type_post: '4', message: 'Signed', email: s.email }));
      envios.push(await postar(doc.webhook, { uuid: doc.id, type_post: '1', message: 'Finished document' }));
    } else if (situacao === 'cancelado') {
      envios.push(await postar(doc.webhook, { uuid: doc.id, type_post: '3', message: 'Cancelled document' }));
    } else if (situacao === 'nao_entregue') {
      envios.push(await postar(doc.webhook, { uuid: doc.id, type_post: '2', message: 'E-mail not sent', email: email || ((doc.signatarios || [])[0] || {}).email || '' }));
    }
    return envios;
  }

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const caminho = url.pathname;
    const corpoBruto = await ler(req);
    let corpo = {};
    if (String(req.headers['content-type'] || '').includes('json')) { try { corpo = JSON.parse(corpoBruto.toString() || '{}'); } catch (e) { corpo = {}; } }

    if (caminho === '/_simulador/estado') return responder(res, 200, { documentos: [...docs.values()].map(({ retorno, webhook, pdf, ...d }) => ({ ...d, webhook: !!webhook })) });
    if (caminho === '/_simulador/reiniciar') { docs = new Map(); return responder(res, 200, { ok: true }); }
    if (caminho === '/_simulador/assinar' && req.method === 'POST') {
      const doc = docs.get(String(corpo.documento));
      if (!doc) return responder(res, 404, { message: 'documento não encontrado' });
      const situacao = ['recusado', 'cancelado', 'nao_entregue'].includes(corpo.situacao) ? corpo.situacao : 'assinado';
      if (situacao === 'assinado') { doc.situacao = 'ASSINADO'; doc.statusId = 4; (doc.signatarios || []).forEach((s) => { s.signed = '1'; }); }
      if (situacao === 'recusado') { doc.situacao = 'RECUSADO'; doc.statusId = 6; }
      if (situacao === 'cancelado') { doc.situacao = 'CANCELADO'; doc.statusId = 6; }
      return responder(res, 200, { ok: true, retorno: await retornar(doc, situacao, corpo.email) });
    }
    // Link temporário do download (D4Sign devolve um link sem token)
    let m = caminho.match(/^\/d4sign\/_arquivo\/([^/]+)$/);
    if (m) {
      const doc = docs.get(m[1]);
      if (!doc || url.searchParams.get('t') !== doc.linkDownload) return responder(res, 404, { message: 'link expirado' });
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      return res.end(Buffer.concat([doc.pdf || Buffer.from('%PDF-1.4\n'), Buffer.from(`\n% assinado (simulador) ${doc.id}\n%%EOF\n`)]));
    }

    if (caminho.startsWith('/xkey/')) {
      if (req.headers.authorization !== `Bearer ${TOKEN_XKEY}`) return responder(res, 401, { message: 'Unauthenticated.' });
      const rota = caminho.slice(5);
      if (rota === '/files/upload' && req.method === 'POST') {
        const id = crypto.randomBytes(12).toString('hex');
        docs.set(id, { id, plataforma: 'XKEY', situacao: 'CARREGADO', bytes: corpoBruto.length, retorno: req.headers['x-retorno'] || null });
        return responder(res, 200, { data: { document_key: id, download: `http://127.0.0.1/xkey/files/download/${id}` } });
      }
      if (rota === '/requests/documents' && req.method === 'POST') {
        const doc = docs.get(String(corpo.document_key));
        if (!doc) return responder(res, 422, { message: 'document_key inválido' });
        if (!Array.isArray(corpo.email) || !corpo.email.length) return responder(res, 422, { message: 'Informe os signatários' });
        Object.assign(doc, { situacao: 'ENVIADO', signatarios: corpo.email.map((e) => ({ email: e })), signing_key: crypto.randomBytes(8).toString('hex'), retorno: doc.retorno || req.headers['x-retorno'] || null });
        return responder(res, 200, { data: { id: Math.floor(Math.random() * 100000), signing_key: doc.signing_key } });
      }
      const porChave = () => [...docs.values()].find((d) => d.signing_key && d.signing_key === corpo.signing_key);
      if (rota === '/requests/cancelled' && req.method === 'POST') {
        const doc = porChave();
        if (!doc) return responder(res, 404, { message: 'signing_key não encontrado' });
        doc.situacao = 'CANCELADO';
        return responder(res, 200, { message: 'Solicitação cancelada' });
      }
      if (rota === '/reminders/email' && req.method === 'POST') {
        const doc = porChave();
        if (!doc) return responder(res, 404, { message: 'signing_key não encontrado' });
        doc.lembretes = (doc.lembretes || 0) + 1;
        return responder(res, 200, { message: 'Lembrete enviado' });
      }
      return responder(res, 404, { message: 'rota do simulador XKEY não encontrada' });
    }

    if (caminho.startsWith('/d4sign/')) {
      // Autenticação da documentação: tokenAPI e cryptKey na query string
      if (url.searchParams.get('tokenAPI') !== TOKEN_D4 || url.searchParams.get('cryptKey') !== CHAVE_D4) return responder(res, 401, { message: 'Acesso negado' });
      const rota = caminho.slice(7);
      if (rota === '/api/v1/safes' && req.method === 'GET') return responder(res, 200, COFRES_D4.map((c) => ({ uuid_safe: c.uuid, 'name-safe': c.nome })));
      m = rota.match(/^\/api\/v1\/folders\/([^/]+)\/find$/);
      if (m && req.method === 'GET') {
        const cofre = COFRES_D4.find((c) => c.uuid === m[1]);
        if (!cofre) return responder(res, 404, { message: 'cofre não encontrado' });
        return responder(res, 200, cofre.pastas.map((p) => ({ uuid_safe: cofre.uuid, uuid_folder: p.uuid, name: p.nome, dt_cadastro: '2026-10-01 09:00:00' })));
      }
      m = rota.match(/^\/api\/v1\/documents\/([^/]+)\/upload$/);
      if (m && req.method === 'POST') {
        if (!String(req.headers['content-type'] || '').startsWith('multipart/form-data')) return responder(res, 400, { message: 'Envie o arquivo em form-data (file)' });
        const pdf = pdfDoMultipart(corpoBruto);
        if (!pdf.length) return responder(res, 400, { message: 'Arquivo inválido' });
        const id = crypto.randomUUID();
        const nome = (String(corpoBruto.subarray(0, 2000)).match(/filename="([^"]+)"/) || [])[1] || 'contrato.pdf';
        const cofre = COFRES_D4.find((c) => c.uuid === m[1]);
        if (!cofre) return responder(res, 404, { message: 'cofre não encontrado' });
        const pasta = (corpoBruto.toString('latin1').match(/name="uuid_folder"\r\n\r\n([^\r]+)/) || [])[1] || null;
        if (pasta && !cofre.pastas.some((p) => p.uuid === pasta)) return responder(res, 400, { message: 'pasta não encontrada no cofre' });
        docs.set(id, { id, plataforma: 'D4SIGN', cofre: m[1], pasta, nome, situacao: 'CARREGADO', statusId: 1, bytes: pdf.length, pdf, webhook: null, lembretes: 0 });
        return responder(res, 200, { uuid: id });
      }
      m = rota.match(/^\/api\/v1\/documents\/([^/]+)(\/[a-z]+)?$/);
      const doc = m && docs.get(m[1]);
      if (!doc) return responder(res, 404, { message: 'documento não encontrado' });
      const acao = `${req.method} ${m[2] || ''}`;
      switch (acao) {
        case 'POST /webhooks':
          if (!/^https?:\/\//.test(String(corpo.url || ''))) return responder(res, 400, { message: 'URL inválida' });
          doc.webhook = corpo.url;
          return responder(res, 200, { message: 'Webhook successfully registered' });
        case 'POST /createlist': {
          const signers = Array.isArray(corpo.signers) ? corpo.signers : [];
          const faltando = signers.some((s) => !s.email || s.act === undefined || s.foreign === undefined || s.certificadoicpbr === undefined || s.assinatura_presencial === undefined);
          if (!signers.length || faltando) return responder(res, 400, { message: 'signers: email, act, foreign, certificadoicpbr e assinatura_presencial são obrigatórios' });
          doc.signatarios = signers.map((s) => ({ key_signer: crypto.randomBytes(6).toString('base64'), email: s.email, signed: '0' }));
          doc.statusId = 2;
          return responder(res, 200, { message: doc.signatarios.map((s) => ({ key_signer: s.key_signer, email: s.email, act: '1', status: 'created', success: '1' })) });
        }
        case 'POST /sendtosigner':
          if (corpo.skip_email === undefined || corpo.workflow === undefined) return responder(res, 400, { message: 'skip_email e workflow são obrigatórios' });
          if (!(doc.signatarios || []).length) return responder(res, 400, { message: 'Cadastre os signatários antes' });
          doc.situacao = 'ENVIADO'; doc.statusId = 3;
          return responder(res, 200, { message: 'File sent to successfully signing' });
        case 'GET ':
          return responder(res, 200, [fase(doc)]);
        case 'GET /list':
          return responder(res, 200, [{ ...fase(doc), list: (doc.signatarios || []).map((s) => ({ key_signer: s.key_signer, email: s.email, signed: s.signed, user_name: '' })) }]);
        case 'POST /resend': {
          const s = (doc.signatarios || []).find((x) => x.key_signer === corpo.key_signer && x.email === corpo.email);
          if (!s) return responder(res, 400, { message: 'email e key_signer não conferem' });
          if (doc.statusId !== 3) return responder(res, 400, { message: 'Documento não está aguardando assinaturas' });
          doc.lembretes += 1; s.lembretes = (s.lembretes || 0) + 1;
          return responder(res, 200, { message: 'Email resent successfully' });
        }
        case 'POST /cancel':
          if ([4, 6].includes(doc.statusId)) return responder(res, 400, { message: 'Documento não pode ser cancelado' });
          doc.situacao = 'CANCELADO'; doc.statusId = 6; doc.comentario = String(corpo.comment || '');
          return responder(res, 200, fase(doc));
        case 'POST /download':
          doc.linkDownload = crypto.randomBytes(8).toString('hex');
          return responder(res, 200, { url: `${endereco}/d4sign/_arquivo/${doc.id}?t=${doc.linkDownload}`, name: doc.nome.replace(/\.pdf$/i, '') });
        default:
          return responder(res, 404, { message: 'rota do simulador D4Sign não encontrada' });
      }
    }
    return responder(res, 404, { message: 'rota do simulador não encontrada' });
  });

  return {
    servidor,
    ouvir: (porta) => new Promise((resolve) => servidor.listen(porta, '127.0.0.1', () => {
      const p = servidor.address().port;
      endereco = `http://127.0.0.1:${p}`;
      resolve(p);
    })),
    fechar: () => new Promise((resolve) => servidor.close(() => resolve())),
    documentos: () => docs,
    retornar: (id, situacao, email) => retornar(docs.get(id), situacao, email),
  };
}

module.exports = { criar, TOKEN_XKEY, TOKEN_D4, CHAVE_D4 };

if (require.main === module) {
  const porta = Number(process.argv[2]) || 3096;
  criar().ouvir(porta).then((p) => console.log(`Simulador de assinatura eletrônica em http://127.0.0.1:${p} (/xkey e /d4sign)`));
}

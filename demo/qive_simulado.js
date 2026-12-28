// Simulador da API da Qive (captura de notas) para o ambiente demo e os testes: dados fictícios, nada sai da máquina.
// Usado pelo "Testar conexão" de Integrações > Qive e por Vendas > Notas Fiscais Qive e Conhecimentos de Transporte Qive.
// A API demo aponta para cá com QIVE_URL_BASE.
//   node demo/qive_simulado.js [porta]   (padrão 3109)
// Com X-API-ID e X-API-KEY abaixo (outro acesso → 401):
//   GET  /v1/nfe/<papel>  created_at[from|to], cnpj[], access_key[], limit e cursor → { status, count, data: [{ access_key, xml }] }
//   POST /v1/dfe/cte      { Filters: { IsTaker, CreatedAt } } → { Total, Ctes: [{ AccessKey, Xml }], Paginator } (uma página)
// Os documentos são os mesmos emitentes fictícios do simulador da SEFAZ, dos últimos 9 dias (nada com a data de hoje).
const http = require('http');
const sefaz = require('./sefaz_dfe_simulado');

const API_ID = 'demo-ficticio';
const API_KEY = 'chave-ficticia-demo';

const DESTINATARIO = '11222333000343'; // empresa 3 do demo, a que tem a Qive ativa
const DIA = 86400000;
const b64 = (x) => Buffer.from(x, 'utf8').toString('base64');
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** NF-e e CT-e fictícios, com datas relativas a hoje: { nfe: [{ chave, dia, xml }], cte: [...] }. */
function documentos(destinatario, hoje = new Date()) {
  const quando = (n) => new Date(hoje.getTime() - n * DIA);
  const base = (emit, modelo, numero, dias) => ({
    emit, numero, emissao: quando(dias), autorizacao: new Date(quando(dias).getTime() + 3600000), protocolo: `${modelo === 57 ? 2 : 1}4126${String(numero).padStart(10, '0')}`,
    chave: sefaz.chave({ uf: emit.uf, data: quando(dias), cnpj: emit.cnpj, modelo, numero }),
  });
  const nfe = [1, 2, 4, 6, 9].map((dias, i) => {
    const itens = [sefaz.PRODUTOS[i % 4], sefaz.PRODUTOS[(i + 2) % 4]].map((p, k) => ({ ...p, q: 3 + i + k }));
    const d = { ...base(sefaz.EMITENTES[i % 4], 55, 7100 + i, dias), itens, valor: Math.round(itens.reduce((s, p) => s + p.q * p.vUn, 0) * 100) / 100 };
    return { chave: d.chave, dia: iso(d.emissao), xml: sefaz.procNFe(d, destinatario) };
  });
  const cte = [1, 3, 5, 8].map((dias, i) => {
    const d = { ...base(sefaz.TRANSPORTADORAS[i % 2], 57, 7500 + i, dias), rem: sefaz.EMITENTES[i % 4], valor: 185 + i * 42.5, nfes: [nfe[i].chave] };
    return { chave: d.chave, dia: iso(d.emissao), xml: sefaz.procCTe(d, destinatario) };
  });
  return { nfe, cte };
}

function criar({ destinatario = DESTINATARIO } = {}) {
  const servidor = http.createServer((req, res) => {
    const responder = (status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };
    if (req.headers['x-api-id'] !== API_ID || req.headers['x-api-key'] !== API_KEY) return responder(401, { status: { code: 401, message: 'Unauthorized' } });
    const url = new URL(req.url, 'http://qive');
    const noPeriodo = (de, ate) => (d) => (!de || d.dia >= String(de).slice(0, 10)) && (!ate || d.dia <= String(ate).slice(0, 10));
    if (req.method === 'GET' && url.pathname.startsWith('/v1/nfe/')) {
      const q = url.searchParams;
      const chaves = q.getAll('access_key[]');
      const lista = url.pathname === '/v1/nfe/received' ? documentos(destinatario).nfe : [];
      const filtradas = lista.filter(chaves.length ? (d) => chaves.includes(d.chave) : noPeriodo(q.get('created_at[from]'), q.get('created_at[to]')));
      const cursor = Number(q.get('cursor')) || 0;
      const pagina = filtradas.slice(cursor, cursor + (Number(q.get('limit')) || 50));
      return responder(200, { status: { code: 200, message: 'Ok' }, count: pagina.length, data: pagina.map((d) => ({ access_key: d.chave, xml: b64(d.xml) })) });
    }
    if (req.method === 'POST' && url.pathname === '/v1/dfe/cte') {
      let corpo = '';
      req.on('data', (p) => { corpo += p; });
      return req.on('end', () => {
        const f = (JSON.parse(corpo || '{}').Filters) || {};
        const periodo = f.CreatedAt || {};
        const lista = f.IsTaker ? documentos(destinatario).cte.filter(noPeriodo(periodo.From, periodo.To)) : [];
        responder(200, { Total: lista.length, Ctes: lista.map((d) => ({ AccessKey: d.chave, Xml: b64(d.xml) })), Paginator: '' });
      });
    }
    return responder(404, { status: { code: 404, message: 'Not found' } });
  });
  return {
    ouvir: (porta) => new Promise((ok, erro) => { servidor.once('error', erro); servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port)); }),
    fechar: () => new Promise((ok) => servidor.close(ok)),
  };
}

module.exports = { criar, documentos, API_ID, API_KEY };

if (require.main === module) {
  criar().ouvir(Number(process.argv[2]) || 3109).then((p) => console.log(`Simulador da Qive em http://127.0.0.1:${p}`))
    .catch((e) => { console.error('Simulador da Qive não subiu:', e.message); process.exit(1); });
}

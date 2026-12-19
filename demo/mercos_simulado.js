// Simulador da API da Mercos (força de vendas) para o ambiente demo e os testes (dados fictícios; nada sai da máquina).
// Nenhum teste do SAX Web chama a Mercos de verdade. Sobe junto com a API demo (subir.sh); a integração Mercos da
// empresa 1 do demo aponta a URL para cá (demo/dados/mercos.js).
// Sozinho: node demo/mercos_simulado.js [porta]   (padrão 3085)
// Nos testes: const sim = require('./demo/mercos_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Base: /api/v1 (e /api/v2 para os pedidos, como a Mercos). Rotas imitadas (formato da documentação da Mercos):
//   GET  formas_pagamento | condicoes_pagamento | segmentos | produtos | pedidos/status | pedidos/tipo   (lista)
//   GET  <recurso>/:id
//   Paginação: até 50 registros por chamada, ordenados por ultima_alteracao; com mais, o cabeçalho
//   MEUSPEDIDOS_LIMITOU_REGISTROS = 1 e a próxima página vem com ?alterado_apos=<ultima_alteracao do último>.
// Autenticação: cabeçalhos ApplicationToken e CompanyToken iguais aos TOKENS abaixo; outro acesso → 401.
// Limite: a cada LIMITE chamadas seguidas (padrão: nunca), responde 429 { tempo_ate_permitir_novamente: 1 }.

const http = require('http');

const TOKENS = { application: 'app-token-ficticio-mercos', company: 'company-token-ficticio-mercos' };
const POR_PAGINA = 50;

function dadosIniciais() {
  const data = (i) => `2026-12-${String(1 + (i % 18)).padStart(2, '0')} 10:${String(i % 60).padStart(2, '0')}:00`;
  return {
    formas_pagamento: [
      { id: 101, nome: 'Boleto bancário' }, { id: 102, nome: 'PIX' }, { id: 103, nome: 'Cartão de crédito' }, { id: 104, nome: 'Depósito em conta' },
    ].map((x, i) => ({ ...x, excluido: false, ultima_alteracao: data(i) })),
    condicoes_pagamento: [
      { id: 201, nome: 'À vista', valor_minimo: 0 }, { id: 202, nome: '30 dias', valor_minimo: 0 }, { id: 203, nome: '30/60/90 dias', valor_minimo: 500 },
    ].map((x, i) => ({ ...x, excluido: false, ultima_alteracao: data(i) })),
    segmentos: [
      { id: 301, nome: 'Varejo' }, { id: 302, nome: 'Atacado' }, { id: 303, nome: 'Distribuidor' }, { id: 304, nome: 'Construção civil' },
    ].map((x, i) => ({ ...x, excluido: false, ultima_alteracao: data(i) })),
    'pedidos/status': [{ id: 401, nome: 'Em análise' }, { id: 402, nome: 'Aprovado' }, { id: 403, nome: 'Faturado' }]
      .map((x, i) => ({ ...x, excluido: false, ultima_alteracao: data(i) })),
    'pedidos/tipo': [{ id: 501, nome: 'Venda' }, { id: 502, nome: 'Bonificação' }, { id: 503, nome: 'Reposição' }]
      .map((x, i) => ({ ...x, excluido: false, ultima_alteracao: data(i) })),
    produtos: Array.from({ length: 12 }, (_, i) => ({
      id: 9000 + i, codigo: `${100 + i}-UN`, nome: `Produto de demonstração ${i + 1}`, preco_tabela: 10 + i * 2.5, saldo_estoque: 5 * i,
      unidade: 'UN', ativo: true, excluido: false, ultima_alteracao: data(i),
    })),
  };
}

function criar({ limite = 0 } = {}) {
  const dados = dadosIniciais();
  let chamadas = 0;
  let porta = 0;
  const responder = (res, status, corpo, cabecalhos = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...cabecalhos });
    res.end(corpo === undefined ? '' : JSON.stringify(corpo));
  };
  const servidor = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.headers.applicationtoken !== TOKENS.application || req.headers.companytoken !== TOKENS.company) {
      return responder(res, 401, { mensagem: 'Não autorizado. Verifique os tokens de acesso.' });
    }
    chamadas += 1;
    if (limite && chamadas % limite === 0) return responder(res, 429, { tempo_ate_permitir_novamente: 1 });
    const caminho = url.pathname.replace(/^\/api\/v[12]\//, '').replace(/\/+$/, '');
    if (req.method !== 'GET') return responder(res, 405, { mensagem: 'Método não simulado.' });
    const recurso = Object.keys(dados).find((k) => caminho === k || caminho.startsWith(`${k}/`));
    if (!recurso) return responder(res, 404, { mensagem: 'Recurso não encontrado.' });
    const resto = caminho.slice(recurso.length).replace(/^\//, '');
    if (resto) {
      const um = dados[recurso].find((x) => String(x.id) === resto);
      return um ? responder(res, 200, um) : responder(res, 404, { mensagem: 'Registro não encontrado.' });
    }
    const apos = url.searchParams.get('alterado_apos') || '';
    const lista = dados[recurso].filter((x) => !apos || x.ultima_alteracao > apos).sort((a, b) => (a.ultima_alteracao < b.ultima_alteracao ? -1 : 1));
    const pagina = lista.slice(0, POR_PAGINA);
    return responder(res, 200, pagina, lista.length > POR_PAGINA ? { MEUSPEDIDOS_LIMITOU_REGISTROS: '1' } : {});
  });
  return {
    dados,
    get porta() { return porta; },
    ouvir: (p = 0) => new Promise((pronto) => servidor.listen(p, '127.0.0.1', () => { porta = servidor.address().port; pronto(porta); })),
    fechar: () => new Promise((pronto) => servidor.close(() => pronto())),
  };
}

module.exports = { criar, dadosIniciais, TOKENS, POR_PAGINA };

if (require.main === module) {
  const p = Number(process.argv[2]) || 3085;
  criar().ouvir(p).then((x) => console.log(`Mercos simulada em http://127.0.0.1:${x}/api/v1`));
}

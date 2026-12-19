// Simulador da API da Mercos (força de vendas) para o ambiente demo e os testes (dados fictícios; nada sai da máquina).
// Nenhum teste do SAX Web chama a Mercos de verdade. Sobe junto com a API demo (subir.sh); a integração Mercos da
// empresa 1 do demo aponta a URL para cá (demo/dados/mercos.js).
// Sozinho: node demo/mercos_simulado.js [porta]   (padrão 3085)
// Nos testes: const sim = require('./demo/mercos_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Base: /api/v1 (e /api/v2 para os pedidos, como a Mercos). Rotas imitadas (formato da documentação da Mercos):
//   GET  formas_pagamento | condicoes_pagamento | segmentos | produtos | pedidos/status | pedidos/tipo   (lista)
//   GET  <recurso>/:id
//   GET  pedidos (v2) e pedidos/:id — pedidos fictícios recentes (horas antes de agora), ligados aos códigos que o demo
//        grava no Mais ações > Mercos (demo/dados/mercos.js): clientes 5551002/5551003, transportadora 8801, produtos
//        9100/9110/9120, condição 201, forma 101, tipo 4401, criador 7101. Um cliente novo (5559001), um item sem vínculo
//        (9999), um orçamento (status 1) e um cancelado (status 0).
//   GET  clientes/:id — o cadastro do cliente na Mercos.
//   Envios da fila SAX → Mercos (etapa 3), guardados em `recebidos` [{ metodo, caminho, corpo }] para os testes e a demo:
//   PUT  ajustar_estoque_em_lote · POST produtos_tabela_preco_em_lote · POST pedidos/:id/status · POST pedidos/cancelar/:id
//   POST faturamento (devolve o cabeçalho MeusPedidosID) · PUT faturamento/:id · POST titulos_vencidos (MeusPedidosID)
//   PUT  titulos_vencidos/:id. Pedido, faturamento ou título que não existe → 404. `recusar[caminho sem o id] = status`
//   força um erro (ex.: sim.recusar['ajustar_estoque_em_lote'] = 400).
//   Cadastros (etapa 4): POST/PUT em clientes, transportadoras, condicoes_pagamento, formas_pagamento, pedidos/status,
//   pedidos/tipo, produtos, categorias, tabelas_preco e variacoes (o criado aparece nos GET); ligações do cliente
//   (clientes_tabela_preco, clientes_condicoes_pagamento, usuarios_clientes) só respondem 200.
//   Etapa 5: POST imagens_produto (produto que não existe → 404; código no MeusPedidosID; guardadas em `imagens`),
//   POST promocoes (201 com { id, regras: [{ regra_id }] }) e PUT promocoes/:id (404 se não existe) e PUT pedidos/:id
//   (v2): altera os campos do pedido e os itens ({ id, ... } altera, { id, excluido } exclui, sem id inclui); item que
//   não existe → 422 "Os itens <ids> não existem no pedido".
//   Paginação: até 50 registros por chamada, ordenados por ultima_alteracao; com mais, o cabeçalho
//   MEUSPEDIDOS_LIMITOU_REGISTROS = 1 e a próxima página vem com ?alterado_apos=<ultima_alteracao do último>.
// Autenticação: cabeçalhos ApplicationToken e CompanyToken iguais aos TOKENS abaixo; outro acesso → 401.
// Limite: a cada LIMITE chamadas seguidas (padrão: nunca), responde 429 { tempo_ate_permitir_novamente: 1 }.

const http = require('http');

const TOKENS = { application: 'app-token-ficticio-mercos', company: 'company-token-ficticio-mercos' };
const POR_PAGINA = 50;

// Data no formato da Mercos (AAAA-MM-DD HH:MM:SS), horas antes de agora (hora local)
function horasAtras(h) {
  const d = new Date(Date.now() - h * 3600 * 1000);
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
}

const CLIENTES = [
  { id: 5551002, razao_social: 'Mercearia Bom Preço Ltda', nome_fantasia: 'Bom Preço', tipo: 'J', cnpj: '11.444.777/0001-61', inscricao_estadual: 'ISENTO',
    rua: 'Rua das Palmeiras', numero: '120', complemento: '', bairro: 'Centro', cidade: 'Curitiba', estado: 'PR', cep: '80010-000', segmento_id: 301,
    emails: [{ email: 'compras@bompreco.exemplo' }], telefones: [{ numero: '41999990001' }] },
  { id: 5551003, razao_social: 'Distribuidora Horizonte Ltda', nome_fantasia: 'Horizonte', tipo: 'J', cnpj: '22.333.444/0001-81', inscricao_estadual: '',
    rua: 'Avenida Brasil', numero: '2000', complemento: 'Galpão 3', bairro: 'Industrial', cidade: 'Londrina', estado: 'PR', cep: '86010-000', segmento_id: 302,
    emails: [], telefones: [{ numero: '4333330002' }] },
  { id: 5559001, razao_social: 'Casa do Construtor Exemplo Ltda', nome_fantasia: 'Casa do Construtor', tipo: 'J', cnpj: '11.222.333/0001-81', inscricao_estadual: '',
    rua: 'Rua Sete de Setembro', numero: '45', complemento: '', bairro: 'Centro', cidade: 'Maringá', estado: 'PR', cep: '87013-000', segmento_id: 304,
    emails: [{ email: 'contato@casaconstrutor.exemplo' }], telefones: [{ numero: '44988880003' }] },
];

function pedido(id, numero, horas, cliente, status, itens, extra = {}) {
  const c = CLIENTES.find((x) => x.id === cliente) || {};
  const lista = itens.map(([produto, qtd, tabela, liquido], i) => ({
    id: id * 10 + i, produto_id: produto, produto_codigo: String(produto), produto_nome: `Produto Mercos ${produto}`, tabela_preco_id: null,
    quantidade: qtd, preco_tabela: tabela, preco_liquido: liquido, subtotal: Math.round(qtd * liquido * 100) / 100, excluido: false,
  }));
  const total = Math.round(lista.reduce((t, x) => t + x.subtotal, 0) * 100) / 100;
  return {
    id, numero, status, cliente_id: cliente, criador_id: 7101, tipo_pedido_id: 4401, condicao_pagamento_id: 201, condicao_pagamento: '30 dias',
    forma_pagamento_id: 101, transportadora_id: 8801, transportadora_nome: 'Transportadora da Mercos', valor_frete: 0, total,
    data_emissao: horasAtras(horas + 1).slice(0, 10), ultima_alteracao: horasAtras(horas), observacoes: 'Pedido de demonstração vindo da Mercos.',
    contato_nome: 'Comprador', extras: [], endereco_entrega: null, representada_id: 1, representada_nome_fantasia: 'Empresa demo', representada_razao_social: 'Empresa demo',
    cliente_razao_social: c.razao_social, cliente_nome_fantasia: c.nome_fantasia, cliente_cnpj: c.cnpj, cliente_rua: c.rua, cliente_numero: c.numero,
    cliente_complemento: c.complemento, cliente_bairro: c.bairro, cliente_cidade: c.cidade, cliente_estado: c.estado, cliente_cep: c.cep,
    itens: lista, ...extra,
  };
}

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
    'pedidos/status': [{ id: 401, nome: 'Em análise' }, { id: 402, nome: 'Aprovado' }, { id: 403, nome: 'Faturado' },
      { id: 7001, nome: 'Aguardando aprovação' }, { id: 7002, nome: 'Em separação' }, { id: 7003, nome: 'Despachado' }]
      .map((x, i) => ({ ...x, excluido: false, ultima_alteracao: data(i) })),
    'pedidos/tipo': [{ id: 501, nome: 'Venda' }, { id: 502, nome: 'Bonificação' }, { id: 503, nome: 'Reposição' }, { id: 4401, nome: 'Venda' }, { id: 4402, nome: 'Bonificação' }]
      .map((x, i) => ({ ...x, excluido: false, ultima_alteracao: data(i) })),
    produtos: Array.from({ length: 12 }, (_, i) => ({
      id: 9000 + i, codigo: `${100 + i}-UN`, nome: `Produto de demonstração ${i + 1}`, preco_tabela: 10 + i * 2.5, saldo_estoque: 5 * i,
      unidade: 'UN', ativo: true, excluido: false, ultima_alteracao: data(i),
    })).concat([[9100, '1-SC', 'Cimento CP II-E 32 50 kg'], [9110, '2-SC', 'Argamassa colante AC-I 20 kg'], [9120, '3-SC', 'Argamassa colante AC-III 20 kg'],
      [9130, '4-KG', 'Rejunte flexível cinza platina 1 kg']].map(([id, codigo, nome], i) => ({ id, codigo, nome, preco_tabela: 20 + i, saldo_estoque: 0, unidade: codigo.split('-')[1], ativo: true, excluido: false, ultima_alteracao: data(20 + i) }))),
    clientes: [
      ...CLIENTES,
      // códigos dos vínculos do demo (etapa 1) que não vêm nos pedidos: existem na Mercos para o envio dos cadastros
      { id: 5551000, razao_social: 'Atacadão Exemplo Ltda', nome_fantasia: 'Atacadão Exemplo', tipo: 'J', cnpj: '33.444.555/0001-81', estado: 'SC', cidade: 'Joinville' },
      { id: 5551001, razao_social: 'Comercial Vale Verde Ltda', nome_fantasia: 'Vale Verde', tipo: 'J', cnpj: '44.555.666/0001-81', estado: 'SC', cidade: 'Blumenau' },
    ].map((c) => ({ ...c, excluido: false, ultima_alteracao: horasAtras(30) })),
    // Cadastros com os códigos dos vínculos do demo (etapa 4: o envio faz PUT neles)
    transportadoras: [{ id: 8801, nome: 'Transportadora Demonstração', cidade: 'Joinville', estado: 'SC' }].map((x, i) => ({ ...x, excluido: false, ultima_alteracao: data(i) })),
    tabelas_preco: [{ id: 501, nome: 'Tabela varejo', tipo: 'P' }, { id: 502, nome: 'Tabela atacado', tipo: 'P' }].map((x, i) => ({ ...x, excluido: false, ultima_alteracao: data(i) })),
    pedidos: [
      pedido(880001, 1001, 20, 5551002, 2, [[9100, 10, 12.5, 12.5], [9110, 4, 30, 27]]),
      pedido(880002, 1002, 18, 5551003, 2, [[9120, 6, 18, 18]], { valor_frete: 25 }),
      pedido(880003, 1003, 16, 5559001, 2, [[9100, 2, 12.5, 12.5]]),
      pedido(880004, 1004, 14, 5551002, 1, [[9110, 3, 30, 30]]),
      pedido(880005, 1005, 12, 5551003, 2, [[9100, 1, 12.5, 12.5], [9999, 2, 8, 8]]),
      pedido(880006, 1006, 10, 5551002, 0, [[9120, 1, 18, 18]]),
    ],
  };
}

const CADASTROS = ['clientes', 'transportadoras', 'condicoes_pagamento', 'formas_pagamento', 'pedidos/status', 'pedidos/tipo', 'produtos', 'categorias', 'tabelas_preco', 'variacoes'];
const LIGACOES = ['clientes_tabela_preco', 'clientes_condicoes_pagamento', 'usuarios_clientes'];

function criar({ limite = 0 } = {}) {
  const dados = dadosIniciais();
  let chamadas = 0;
  let porta = 0;
  const recebidos = [];
  const recusar = {};
  const criados = { faturamento: new Set(), titulos_vencidos: new Set() };
  let proximoId = 770000;
  const imagens = [];
  const promocoes = new Map();
  const responder = (res, status, corpo, cabecalhos = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...cabecalhos });
    res.end(corpo === undefined ? '' : JSON.stringify(corpo));
  };
  // Envio (POST/PUT): lê o corpo, guarda e responde como a Mercos
  const receber = (req, res, caminho) => {
    let texto = '';
    req.on('data', (c) => { texto += c; });
    req.on('end', () => {
      let corpo = null;
      try { corpo = texto ? JSON.parse(texto) : null; } catch (e) { return responder(res, 400, { mensagem: 'JSON inválido.' }); }
      const metodo = req.method;
      recebidos.push({ metodo, caminho, corpo });
      const base = caminho.replace(/\/\d+$/, '').replace(/\/\d+\/status$/, '/status');
      if (recusar[base]) return responder(res, recusar[base], { mensagem: `Recusado pelo simulador (${base}).` });
      const id = Number((caminho.match(/(\d+)(\/status)?$/) || [])[1]) || 0;
      const existePedido = (x) => dados.pedidos.some((p) => Number(p.id) === x);
      if (metodo === 'PUT' && caminho === 'ajustar_estoque_em_lote') return responder(res, 200, Array.isArray(corpo) ? corpo : []);
      if (metodo === 'POST' && caminho === 'produtos_tabela_preco_em_lote') return responder(res, 201, Array.isArray(corpo) ? corpo : []);
      if (metodo === 'POST' && /^pedidos\/\d+\/status$/.test(caminho)) return existePedido(id) ? responder(res, 200, {}) : responder(res, 404, { mensagem: 'Pedido não encontrado.' });
      // Etapa 5: fotos, promoções e alteração do pedido
      if (metodo === 'POST' && caminho === 'imagens_produto') {
        const prod = (dados.produtos || []).find((x) => Number(x.id) === Number(corpo && corpo.produto_id) && !x.excluido);
        if (!prod) return responder(res, 404, { mensagem: 'Produto não encontrado.' });
        proximoId += 1;
        imagens.push({ id: proximoId, produto_id: prod.id, ordem: corpo.ordem, tamanho: String(corpo.imagem_base64 || '').length });
        return responder(res, 201, undefined, { MeusPedidosID: String(proximoId) });
      }
      if (metodo === 'POST' && caminho === 'promocoes') {
        proximoId += 1;
        const regras = (Array.isArray(corpo && corpo.regras) ? corpo.regras : []).map((r, i) => ({ ...r, regra_id: proximoId * 10 + i + 1 }));
        promocoes.set(proximoId, { ...(corpo || {}), id: proximoId, regras });
        return responder(res, 201, { id: proximoId, regras }, { MeusPedidosID: String(proximoId) });
      }
      if (metodo === 'PUT' && /^promocoes\/\d+$/.test(caminho)) {
        if (!promocoes.has(id)) return responder(res, 404, { mensagem: 'Promoção não encontrada.' });
        promocoes.set(id, { ...promocoes.get(id), ...(corpo || {}), id });
        return responder(res, 200, {});
      }
      if (metodo === 'PUT' && /^pedidos\/\d+$/.test(caminho)) {
        const ped = dados.pedidos.find((x) => Number(x.id) === id);
        if (!ped) return responder(res, 404, { mensagem: 'Pedido não encontrado.' });
        const itens = Array.isArray(corpo && corpo.itens) ? corpo.itens : [];
        const faltam = itens.filter((i) => i.id && !ped.itens.some((x) => Number(x.id) === Number(i.id))).map((i) => i.id);
        if (faltam.length) return responder(res, 422, { mensagem: `Os itens ${faltam.join(', ')} não existem no pedido.` });
        const { itens: _ignorar, ...cab } = corpo || {};
        Object.assign(ped, cab);
        for (const i of itens) {
          const atual = i.id ? ped.itens.find((x) => Number(x.id) === Number(i.id)) : null;
          if (atual) Object.assign(atual, { ...i, quantidade: Number(i.quantidade ?? atual.quantidade), excluido: !!i.excluido });
          else ped.itens.push({ id: id * 10 + ped.itens.length, excluido: false, ...i, quantidade: Number(i.quantidade) || 0 });
        }
        ped.ultima_alteracao = new Date().toISOString().slice(0, 19).replace('T', ' ');
        return responder(res, 200, {});
      }
      if (metodo === 'POST' && /^pedidos\/cancelar\/\d+$/.test(caminho)) return existePedido(id) ? responder(res, 200, {}) : responder(res, 404, { mensagem: 'Pedido não encontrado.' });
      for (const r of ['faturamento', 'titulos_vencidos']) {
        if (metodo === 'POST' && caminho === r) {
          proximoId += 1;
          criados[r].add(proximoId);
          return responder(res, 201, undefined, { MeusPedidosID: String(proximoId) });
        }
        if (metodo === 'PUT' && new RegExp(`^${r}/\\d+$`).test(caminho)) return criados[r].has(id) ? responder(res, 200, {}) : responder(res, 404, { mensagem: 'Registro não encontrado.' });
      }
      // Cadastros (etapa 4): POST cria (código no cabeçalho MeusPedidosID; variação também no corpo), PUT altera ou
      // exclui ({ excluido: true }); código que não existe → 404. Ligações do cliente só respondem 200.
      if (metodo === 'POST' && LIGACOES.some((l) => caminho === l || caminho === `${l}/liberar_todas`)) return responder(res, 200, {});
      const cadastro = CADASTROS.find((r) => caminho === r || new RegExp(`^${r}/\\d+$`).test(caminho));
      if (cadastro) {
        if (!dados[cadastro]) dados[cadastro] = [];
        const agora = new Date().toISOString().slice(0, 19).replace('T', ' ');
        if (metodo === 'POST' && caminho === cadastro) {
          proximoId += 1;
          const novo = { ...(corpo || {}), id: proximoId, excluido: false, ultima_alteracao: agora };
          if (Array.isArray(novo.itens_variacao)) novo.itens_variacao = novo.itens_variacao.map((it, i) => ({ ...it, id: proximoId * 100 + i + 1 }));
          dados[cadastro].push(novo);
          return responder(res, 201, cadastro === 'variacoes' ? { id: proximoId } : undefined, { MeusPedidosID: String(proximoId) });
        }
        if (metodo === 'PUT' && caminho !== cadastro) {
          const atual = dados[cadastro].find((x) => Number(x.id) === id);
          if (!atual) return responder(res, 404, { mensagem: 'Registro não encontrado.' });
          Object.assign(atual, corpo || {}, { id, ultima_alteracao: agora });
          return responder(res, 200, {});
        }
      }
      return responder(res, 405, { mensagem: 'Método não simulado.' });
    });
  };
  const servidor = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.headers.applicationtoken !== TOKENS.application || req.headers.companytoken !== TOKENS.company) {
      return responder(res, 401, { mensagem: 'Não autorizado. Verifique os tokens de acesso.' });
    }
    chamadas += 1;
    if (limite && chamadas % limite === 0) return responder(res, 429, { tempo_ate_permitir_novamente: 1 });
    const caminho = url.pathname.replace(/^\/api\/v[12]\//, '').replace(/\/+$/, '');
    if (req.method !== 'GET') return receber(req, res, caminho);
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
    recebidos,
    recusar,
    criados,
    imagens,
    promocoes,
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

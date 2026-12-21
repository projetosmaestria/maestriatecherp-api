// Simulador da API da SIS eCommerce para o ambiente demo e os testes (dados fictícios; nada sai da máquina). Nenhum
// teste do SAX Web chama a SIS eCommerce de verdade.
// Sobe junto com a API demo (subir.sh); a integração SIS eCommerce da empresa 1 do demo aponta a URL para cá
// (demo/dados/sisecommerce.js).
// Sozinho: node demo/sisecommerce_simulado.js [porta]   (padrão 3085)
// Nos testes: const sim = require('./demo/sisecommerce_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Formato imitado do que o SAX desktop usa (uIntegracaoSISeCommerce.pas): autenticação Basic base64(apelido:token)
// em toda chamada (outra → 401).
//   GET  pedidos?status=<código>&pagina=<n>     { pedidos: [...] } — 2 pedidos por página; página sem pedidos = fim
//   GET  pedidos/:id                            { pedido: {...} }
//   PUT  produtos/:id_sku { produtos: [{ id_sku, qtd }] } ou { produtos: [{ id_sku, preco }] }   (id >= 990000 → 404)
//   GET  produtos/:id_sku                       estoque e preço recebidos
// Status fictícios: 1 aguardando pagamento (orçamento), 2 pagamento aprovado (pedido), 3 enviado, 9 cancelado.
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar429, falhar500, demorarMs },
//   POST /_simulador/reiniciar, POST /_simulador/pedido { ...campos } (acrescenta pedido fictício; devolve o pedido),
//   POST /_simulador/pedido/:id { ...campos } (altera um pedido, ex.: status_codigo: 2).
const http = require('http');

const APELIDO = 'loja-ficticia-demo';
const TOKEN = 'token-ficticio-sisecommerce';
const POR_PAGINA = 2;

const p2 = (n) => String(n).padStart(2, '0');
const dataLoja = (ms = Date.now()) => {
  const d = new Date(ms - 3 * 3600000);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
};
const r2 = (v) => Math.round(v * 100) / 100;

const STATUS = [
  { codigo: 1, nome: 'Aguardando pagamento' }, { codigo: 2, nome: 'Pagamento aprovado' }, { codigo: 3, nome: 'Enviado' }, { codigo: 9, nome: 'Cancelado' },
];
const PAGAMENTOS = [
  { id: 11, nome: 'Cartão de crédito' }, { id: 12, nome: 'PIX' }, { id: 13, nome: 'Boleto bancário' },
];
const ENVIOS = { pac: { id: 21, nome: 'Correios PAC' }, sedex: { id: 22, nome: 'Correios SEDEX' }, retira: { id: 23, nome: 'Retirar na loja' } };
const CANAIS = { loja: { id: 1, nome: 'Loja virtual' }, marketplace: { id: 7, nome: 'Marketplace Fictício' } };

// CPF com dígitos verificadores válidos gerado de um número (fictício)
function cpfFicticio(n) {
  const base = String(400000000 + n * 7907).slice(0, 9).split('').map(Number);
  const dv = (nums, peso) => { const s = nums.reduce((a, d, i) => a + d * (peso - i), 0) % 11; return s < 2 ? 0 : 11 - s; };
  const d1 = dv(base, 10);
  const d2 = dv([...base, d1], 11);
  return [...base, d1, d2].join('');
}

const CLIENTES = [
  { nome: 'Marina', sobrenome: 'Fictícia Alves', email: 'marina.ficticia@exemplo.com.br', telefone: '11987650011', cidade: 'São Paulo', estado: 'SP', cep: '01310100', logradouro: 'Avenida Paulista', bairro: 'Bela Vista' },
  { nome: 'Rafael', sobrenome: 'Exemplo Duarte', email: 'rafael.exemplo@exemplo.com.br', telefone: '41998760012', cidade: 'Curitiba', estado: 'PR', cep: '80010000', logradouro: 'Rua XV de Novembro', bairro: 'Centro' },
  { nome: 'Beatriz', sobrenome: 'Demonstração Lima', email: 'beatriz.demo@exemplo.com.br', telefone: '51991230013', cidade: 'Porto Alegre', estado: 'RS', cep: '90010150', logradouro: 'Rua dos Andradas', bairro: 'Centro Histórico' },
];

/**
 * Monta um pedido no formato da SIS eCommerce. itens: [{ sku, id_sku, nome, qtd, valor_unitario }]. opcoes: status_codigo,
 * pagamento (id), envio (chave de ENVIOS), canal (chave de CANAIS), frete, descontos, cupom, marketplace_codigo_venda.
 */
function montarPedido(id, opcoes = {}) {
  const c = CLIENTES[(id - 1) % CLIENTES.length];
  const itens = (opcoes.itens || [{ sku: '880001', id_sku: '880001', nome: 'Caneca cerâmica fictícia', qtd: 2, valor_unitario: 39.9 }]).map((i, k) => ({
    id: id * 100 + k + 1, sku: String(i.sku), id_sku: String(i.id_sku || i.sku), nome: i.nome, qtd: i.qtd, valor_unitario: i.valor_unitario, valor_total: r2(i.qtd * i.valor_unitario),
  }));
  const subtotal = r2(itens.reduce((s, i) => s + i.valor_total, 0));
  const envio = r2(opcoes.frete ?? 19.9);
  const descontos = r2(opcoes.descontos ?? 0);
  const pg = PAGAMENTOS.find((p) => p.id === (opcoes.pagamento ?? 11)) || PAGAMENTOS[0];
  const ev = ENVIOS[opcoes.envio || 'pac'];
  const canal = CANAIS[opcoes.canal || 'loja'];
  return {
    id: String(id), data: opcoes.data || dataLoja(), status_codigo: opcoes.status_codigo ?? 2,
    totais: { envio, descontos, subtotal, total: r2(subtotal + envio - descontos) },
    cliente: {
      cpf: opcoes.cpf || cpfFicticio(id), cnpj: opcoes.cnpj || '', nome: c.nome, sobrenome: c.sobrenome, apelido: '', rg: '', email: c.email, telefone: c.telefone,
    },
    endereco_entrega: { cep: c.cep, logradouro: c.logradouro, numero: String(100 + id), bairro: c.bairro, complemento: id % 2 ? 'Apto 12' : '', cidade: c.cidade, estado: c.estado },
    canal_venda_id: canal.id, canal_venda_nome: canal.nome,
    itens,
    marketplace_codigo_venda: opcoes.marketplace_codigo_venda || (canal === CANAIS.marketplace ? `MKT-${7000 + id}` : ''),
    codigo_cupom: opcoes.cupom || '', codigo_vale_compra: '',
    envio: { forma_de_envio_id: ev.id, forma_de_envio_nome: ev.nome },
    pagamento: { forma_de_pagamento_id: pg.id, forma_de_pagamento_nome: pg.nome, parcelas: opcoes.parcelas || 1 },
  };
}

function dadosIniciais() {
  return {
    proximo: 9005,
    pedidos: [
      montarPedido(9001, { status_codigo: 2, pagamento: 11, parcelas: 3, cupom: 'VENDEDORA10', descontos: 8 }),
      montarPedido(9002, { status_codigo: 1, pagamento: 13, envio: 'sedex' }),
      montarPedido(9003, { status_codigo: 2, pagamento: 12, canal: 'marketplace', itens: [{ sku: '880002', nome: 'Jogo de copos fictício', qtd: 1, valor_unitario: 89.9 }] }),
      montarPedido(9004, { status_codigo: 2, pagamento: 12, itens: [{ sku: 'SEM-VINCULO', nome: 'Produto sem vínculo fictício', qtd: 1, valor_unitario: 10 }] }),
    ],
    produtos: {},
  };
}

function criar() {
  let dados = dadosIniciais();
  let config = { falhar429: 0, falhar500: 0, demorarMs: 0 };
  let chamadas = [];
  let porta = 0;
  const autorizacao = `Basic ${Buffer.from(`${APELIDO}:${TOKEN}`).toString('base64')}`;

  const enviar = (res, status, corpo) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(corpo === undefined ? '' : JSON.stringify(corpo));
  };
  const ok = (res, corpo) => enviar(res, 200, corpo);
  const erro = (res, status, mensagem) => enviar(res, status, mensagem ? { erro: mensagem } : undefined);

  async function tratar(req, res, texto) {
    const url = new URL(req.url, 'http://local');
    const M = req.method;
    if (url.pathname.startsWith('/_simulador/')) {
      const corpo = texto ? JSON.parse(texto) : {};
      const c = url.pathname.replace('/_simulador/', '');
      if (c === 'estado') return ok(res, { ...dados, config, chamadas });
      if (c === 'config' && M === 'POST') { config = { ...config, ...corpo }; return ok(res, config); }
      if (c === 'reiniciar' && M === 'POST') { dados = dadosIniciais(); chamadas = []; config = { falhar429: 0, falhar500: 0, demorarMs: 0 }; return ok(res, { ok: true }); }
      if (c === 'pedido' && M === 'POST') {
        const p = montarPedido(dados.proximo++, corpo);
        dados.pedidos.push(p);
        return ok(res, p);
      }
      const x = c.match(/^pedido\/(\w+)$/);
      if (x && M === 'POST') {
        const p = dados.pedidos.find((y) => y.id === x[1]);
        if (!p) return erro(res, 404, 'Pedido não encontrado');
        Object.assign(p, corpo);
        return ok(res, p);
      }
      return erro(res, 404, 'Rota do simulador desconhecida');
    }

    const rota = url.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
    const q = url.searchParams;
    chamadas.push({ metodo: M, rota, query: Object.fromEntries(q.entries()), corpo: texto ? texto.slice(0, 500) : null });
    if (config.demorarMs) await new Promise((pronto) => setTimeout(pronto, config.demorarMs));
    if (req.headers.authorization !== autorizacao) return erro(res, 401, 'Acesso não autorizado');
    if (config.falhar429 > 0) { config.falhar429 -= 1; res.setHeader('Retry-After', '1'); return erro(res, 429, 'Limite de requisições excedido'); }
    if (config.falhar500 > 0) { config.falhar500 -= 1; return erro(res, 500, 'Erro interno simulado'); }

    let x;
    if (M === 'GET' && rota === 'pedidos') {
      const status = Number(q.get('status'));
      const pag = Math.max(1, Number(q.get('pagina')) || 1);
      const lista = dados.pedidos.filter((p) => !status || p.status_codigo === status).sort((a, b) => Number(a.id) - Number(b.id));
      return ok(res, { pedidos: lista.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA) });
    }
    if (M === 'GET' && (x = rota.match(/^pedidos\/(\w+)$/))) {
      const p = dados.pedidos.find((y) => y.id === x[1]);
      return p ? ok(res, { pedido: p }) : erro(res, 404, 'Pedido não encontrado');
    }
    if ((x = rota.match(/^produtos\/(\w+)$/))) {
      if (M === 'GET') return dados.produtos[x[1]] ? ok(res, dados.produtos[x[1]]) : erro(res, 404, 'Produto não encontrado');
      if (M === 'PUT') {
        if (Number(x[1]) >= 990000) return erro(res, 404, 'Produto não encontrado');
        const corpo = texto ? JSON.parse(texto) : {};
        const item = Array.isArray(corpo.produtos) ? corpo.produtos[0] : null;
        if (!item || String(item.id_sku) !== x[1]) return erro(res, 400, 'Informe produtos: [{ id_sku, qtd | preco }] com o mesmo id_sku da URL');
        const { id_sku: _id, ...valores } = item;
        dados.produtos[x[1]] = { ...(dados.produtos[x[1]] || {}), ...valores };
        return ok(res, { produtos: [{ id_sku: item.id_sku, ...dados.produtos[x[1]] }] });
      }
    }
    return erro(res, 404, 'Rota não encontrada');
  }

  const servidor = http.createServer((req, res) => {
    let texto = '';
    req.on('data', (c) => { texto += c; });
    req.on('end', () => {
      tratar(req, res, texto).catch((e) => erro(res, 500, e.message));
    });
  });

  return {
    ouvir: (p = 0) => new Promise((pronto) => servidor.listen(p, '127.0.0.1', () => { porta = servidor.address().port; pronto(porta); })),
    fechar: () => new Promise((pronto) => servidor.close(() => pronto())),
    estado: () => ({ dados, config, chamadas, porta }),
  };
}

module.exports = { criar, dadosIniciais, montarPedido, cpfFicticio, APELIDO, TOKEN, STATUS, PAGAMENTOS, ENVIOS, CANAIS };

if (require.main === module) {
  const p = Number(process.argv[2]) || 3085;
  criar().ouvir(p).then((x) => console.log(`SIS eCommerce simulada em http://127.0.0.1:${x}/`));
}

// Simulador da API do distribuidor para o ambiente demo e os testes (dados fictícios; nada sai da máquina). Nenhum teste do
// SAX Web chama a API de verdade.
// Sobe junto com a API demo (subir.sh); a integração API Distribuidor da empresa 1 do demo aponta para cá (demo/dados/distribuidor.js).
// Sozinho: node demo/distribuidor_simulado.js [porta]   (padrão 3077)
// Nos testes: const sim = require('./demo/distribuidor_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Formato imitado do que o SAX desktop usa (uIntegracaoDistribuidor.pas), só chamadas POST:
//   auth/getToken { username, password, identificador } → { erro, retorno: token }
//   api/getPedidos { dados: { data } } → { dados: [{ pedido, pedido_itens, pedido_cliente, pedido_endereco }] } da data do pedido
//   api/cadastroProdutos { dados: [produto] } → { erro, mensagem }
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar500, recusarProduto },
//   POST /_simulador/reiniciar, POST /_simulador/vencer (o token atual deixa de valer), POST /_simulador/pedido { ...campos },
//   POST /_simulador/pedido/:id { ...campos }.
const http = require('http');
const { cnpjFicticio, cpfFicticio } = require('./commerceplus_simulado');

const USUARIO = 'distribuidor-ficticio';
const SENHA = 'senha-ficticia-distribuidor';
const IDENTIFICADOR = 'identificador-ficticio';
const r2 = (v) => Math.round(v * 100) / 100;
const p2 = (n) => String(n).padStart(2, '0');
function dataHora(diasAtras = 0, minutos = 0) {
  const d = new Date(Date.now() - diasAtras * 86400000);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} 08:${p2(minutos % 60)}:00`;
}

const INTEGRADORES = [
  { nome_empresa: 'Sol Nascente Instalações Fictícias Ltda', nome_fantasia_empresa: 'Sol Nascente Fictícia', cnpj_empresa: cnpjFicticio(91100100) },
  { nome_empresa: 'Horizonte Obras Fictícias Ltda', nome_fantasia_empresa: 'Horizonte Fictícia', cnpj_empresa: cnpjFicticio(91100200) },
];
const CLIENTES = [
  ['Fernanda Alves Fictícia', 'Rua das Hortênsias', '310', 'Zona 07', '4115200', 'Maringá', 'PR', '87030-000'],
  ['Gustavo Nunes Fictício', 'Avenida das Torres', '1800', 'Gleba Fictícia', '4113700', 'Londrina', 'PR', '86050-000'],
  ['Helena Castro Fictícia', 'Rua Marechal Fictício', '77', 'Centro', '4106902', 'Curitiba', 'PR', '80010-000'],
  ['Igor Teles Fictício', 'Rua do Bosque', '12', 'Jardim Fictício', '4104808', 'Cascavel', 'PR', '85805-000'],
];

/** Pedido no formato do distribuidor. o: campos de `pedido` + { dias, itens: { grupo: [...] }, cliente, endereco, cnpjCliente }. */
function montarPedido(id, o = {}) {
  const { dias = 0, itens, cliente, endereco, cnpjCliente, integrador = id % 2, ...campos } = o;
  const c = CLIENTES[id % CLIENTES.length];
  const grupos = itens || { modulos: [{ id_item: 1, quantidade: 1, valor: 100 }] };
  const produtos = Object.values(grupos).flat().filter(Boolean).reduce((s, i) => s + r2(Number(i.quantidade) * Number(i.valor)), 0);
  const frete = Number(campos.valor_frete ?? 80);
  const desconto = Number(campos.valor_desconto || 0);
  const comissao = Number(campos.comissao_integrador || 0);
  const local = { cep: c[7], cidade_codigo: Number(c[4]), cidade_nome: c[5], bairro: c[3], uf_estado: c[6], endereco: c[1], numero_endereco: c[2], complemento: 'NULL' };
  return {
    pedido: {
      id, status: 2, forma_pagamento: 4, ...(INTEGRADORES[integrador] || {}), observacoes: '', motivo_cancelamento: null, modalidade_frete: 'CIF', descricao_pedido: `Kit fictício ${id}`,
      vendedor_email: 'rafael.lima@exemplo.com.br', cnpj_transportadora: null, valor_desconto: desconto, valor_frete: frete, comissao_integrador: comissao,
      valor_total: r2(produtos + frete + comissao - desconto), data: dataHora(dias, id), data_atualizacao: dataHora(dias, id), ...campos,
    },
    pedido_itens: grupos,
    pedido_cliente: {
      nome: cnpjCliente ? 'Mercado Fictício do Demo Ltda' : c[0], email: `cliente${id}@exemplo.com.br`, documento: cnpjCliente || cpfFicticio(710000000 + id), rg: 'NULL',
      telefone: '(44) 3000-0000', celular: '(44) 99900-0000', ...local, ...(cliente || {}),
    },
    pedido_endereco: { ...local, ...(endereco || {}) },
  };
}

const dadosIniciais = () => ({
  proximo: 5010,
  token: null,
  produtos: {},
  pedidos: [
    // Vários grupos, comissão do integrador e desconto; entra completo
    montarPedido(5001, { dias: 2, comissao_integrador: 150, valor_desconto: 30, observacoes: 'Entregar no período da manhã', itens: { modulos: [{ id_item: 1, quantidade: 20, valor: 39.9 }], estrutura: [{ id_item: 11, quantidade: 5, valor: 32.5 }], cabos: [{ id_item: 13, quantidade: 10, valor: 21 }] } }),
    // Grupo que o desktop não conhecia e entrega em outra cidade
    montarPedido(5002, { dias: 2, forma_pagamento: 3, modalidade_frete: 'FOB', valor_frete: 0, vendedor_email: 'juliana.nogueira@exemplo.com.br', itens: { modulos: [{ id_item: 2, quantidade: 12, valor: 18.9 }], carregadores_veiculares: [{ id_item: 15, quantidade: 2, valor: 79.9 }] },
      endereco: { cep: '86010-000', cidade_codigo: 4113700, cidade_nome: 'Londrina', bairro: 'Centro', endereco: 'Rua da Entrega Fictícia', numero_endereco: '55' } }),
    // Vendedor sem cadastro no SAX: vendedor padrão, com aviso
    montarPedido(5003, { dias: 1, vendedor_email: 'sem.cadastro@exemplo.com.br', cnpjCliente: cnpjFicticio(91200100), itens: { modulos: [{ id_item: 16, quantidade: 30, valor: 14.5 }] } }),
    // Produto que não existe no SAX: espera na lista
    montarPedido(5004, { dias: 1, itens: { modulos: [{ id_item: 1, quantidade: 2, valor: 39.9 }], string_box: [{ id_item: 999999, quantidade: 1, valor: 250 }] } }),
    // Forma de pagamento sem ligação nem código igual no SAX: forma padrão, com aviso
    montarPedido(5005, { forma_pagamento: 88, itens: { modulos: [{ id_item: 10, quantidade: 6, valor: 64.9 }] } }),
    // Total que não fecha com os itens: entra com aviso
    montarPedido(5006, { valor_total: 999.99, itens: { inversor: [{ id_item: 4, quantidade: 8, valor: 11.9 }] } }),
    // Já chega cancelado: não entra
    montarPedido(5007, { status: 9, motivo_cancelamento: 'Desistência fictícia', itens: { modulos: [{ id_item: 6, quantidade: 1, valor: 120 }] } }),
  ],
});

function criar() {
  let dados = dadosIniciais();
  let config = {};
  let chamadas = [];
  let serie = 0;
  const responder = (res, codigo, obj) => { res.writeHead(codigo, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

  function tratar(req, res, bruto) {
    const rota = req.url.split('?')[0].replace(/^\/+|\/+$/g, '');
    let corpo;
    try { corpo = bruto ? JSON.parse(bruto) : {}; } catch (e) { return responder(res, 400, { erro: true, mensagem: 'JSON inválido' }); }
    if (rota.startsWith('_simulador/')) return controle(res, rota.slice(11), corpo);
    chamadas.push({ rota, corpo: rota === 'auth/getToken' ? undefined : corpo });
    if (req.method !== 'POST') return responder(res, 405, { erro: true, mensagem: 'Use POST' });
    if (config.falhar500 > 0) { config.falhar500 -= 1; return responder(res, 500, { erro: true, mensagem: 'Falha fictícia' }); }
    if (rota === 'auth/getToken') {
      if (corpo.username !== USUARIO || corpo.password !== SENHA || corpo.identificador !== IDENTIFICADOR) return responder(res, 200, { erro: true, retorno: 'Usuário ou senha inválidos' });
      serie += 1;
      dados.token = `token-ficticio-${serie}`;
      return responder(res, 200, { erro: false, retorno: dados.token });
    }
    if (!dados.token || req.headers.authorization !== `Bearer ${dados.token}`) return responder(res, 401, { erro: true, mensagem: 'Token inválido ou expirado' });
    if (rota === 'api/getPedidos') {
      const data = corpo.dados && corpo.dados.data;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data || '')) return responder(res, 400, { erro: true, mensagem: 'Informe a data' });
      return responder(res, 200, { erro: false, dados: dados.pedidos.filter((p) => String(p.pedido.data).startsWith(data)) });
    }
    if (rota === 'api/cadastroProdutos') {
      const lista = corpo.dados;
      if (!Array.isArray(lista) || !lista.length) return responder(res, 200, { erro: true, mensagem: 'Informe os produtos' });
      if (config.recusarProduto && lista.some((i) => String(i.id_produto) === String(config.recusarProduto))) return responder(res, 200, { erro: true, mensagem: `Produto ${config.recusarProduto} recusado (fictício)` });
      lista.forEach((i) => { dados.produtos[i.id_produto] = i; });
      return responder(res, 200, { erro: false, mensagem: 'Dados inseridos com sucesso!' });
    }
    return responder(res, 404, { erro: true, mensagem: 'Rota não encontrada' });
  }

  function controle(res, rota, corpo) {
    if (rota === 'estado') return responder(res, 200, { ...dados, token: undefined, config, chamadas });
    if (rota === 'config') { config = { ...config, ...corpo }; return responder(res, 200, config); }
    if (rota === 'reiniciar') { dados = dadosIniciais(); config = {}; chamadas = []; return responder(res, 200, { ok: true }); }
    if (rota === 'vencer') { dados.token = null; return responder(res, 200, { ok: true }); }
    if (rota === 'pedido') {
      const p = montarPedido(dados.proximo, corpo);
      dados.proximo += 1;
      dados.pedidos.push(p);
      return responder(res, 200, p);
    }
    const [, id] = rota.match(/^pedido\/(\d+)$/) || [];
    const p = dados.pedidos.find((x) => x.pedido.id === Number(id));
    if (!p) return responder(res, 404, { erro: true, mensagem: 'Pedido não encontrado' });
    const { itens, cliente, endereco, ...campos } = corpo;
    Object.assign(p.pedido, campos);
    if (itens) p.pedido_itens = itens;
    if (cliente) Object.assign(p.pedido_cliente, cliente);
    if (endereco) Object.assign(p.pedido_endereco, endereco);
    return responder(res, 200, p);
  }

  const servidor = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => { try { tratar(req, res, Buffer.concat(partes).toString('utf8')); } catch (e) { responder(res, 500, { erro: true, mensagem: e.message }); } });
  });
  return {
    ouvir: (p = 0) => new Promise((pronto) => { servidor.listen(p, '127.0.0.1', () => pronto(servidor.address().port)); }),
    fechar: () => new Promise((pronto) => { servidor.close(() => pronto()); }),
    estado: () => ({ dados, config, chamadas }),
    configurar: (c) => { config = { ...config, ...c }; },
    vencerToken: () => { dados.token = null; },
  };
}

module.exports = { criar, montarPedido, dadosIniciais, USUARIO, SENHA, IDENTIFICADOR, INTEGRADORES, cnpjFicticio, cpfFicticio };

if (require.main === module) {
  criar().ouvir(Number(process.argv[2]) || 3077).then((x) => console.log(`API do distribuidor simulada em http://127.0.0.1:${x}/`));
}

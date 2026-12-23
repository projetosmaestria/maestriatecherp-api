// Simulador da API da Wapstore para o ambiente demo e os testes (dados fictícios; nada sai da máquina). Nenhum teste do SAX
// Web chama uma loja Wapstore de verdade. Sobe junto com a API demo (subir.sh); a integração da empresa 1 aponta para cá.
// Sozinho: node demo/wapstore_simulado.js [porta]   (padrão 3107)
// Nos testes: const sim = require('./demo/wapstore_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Formato do que o SAX desktop usa (uIntegracaoWapstore.pas; não há documentação pública):
//   POST /auth (App-Token + apiKey e secretKey no corpo JSON ou no cabeçalho) → { token }; as demais com Authorization: Bearer
//   GET statuses · GET orders?status=&offset=&limit= · GET orders/queue?status=&limit= · GET orders/<n> · DELETE orders/queue/<n>
//   PUT orders/<n>/status (responde vazio) · PUT products/stock-batch · PUT products/price-batch
//   POST e PUT products[/<id>] · GET products/<id> (com midias.imagens) · POST e PUT products-list[/<id>]
//   POST media/products/<id> { midias } · DELETE media/products { midias: [ids] }
//   GET, POST e PUT categories[/<id>] · POST e PUT brands[/<id>] · POST attributes · POST attributes/<id>/values
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar429, falhar500, vencerAcesso, recusarChaves,
//   apagarFotoFalha }, POST /_simulador/reiniciar, POST /_simulador/pedido { ...campos }, POST /_simulador/pedido/<n> { status },
//   POST /_simulador/produto { id, sku, nome }.
const http = require('http');
const { cpfFicticio, cnpjFicticio } = require('./commerceplus_simulado');

const API_KEY = 'chave-ficticia-demo';
const SECRET_KEY = 'segredo-ficticio-wapstore';
const r2 = (v) => Math.round(v * 100) / 100;
/** Data e hora de Brasília "AAAA-MM-DD HH:MM:SS". */
const dataHora = (ms = Date.now()) => new Date(ms - 3 * 3600000).toISOString().slice(0, 19).replace('T', ' ');

const SITUACOES = [[1, 'Aguardando pagamento'], [2, 'Pagamento aprovado'], [4, 'Entregue'], [6, 'Faturado'], [7, 'Enviado'], [9, 'Cancelado']];
const S = { AGUARDANDO: 1, APROVADO: 2, ENTREGUE: 4, FATURADO: 6, ENVIADO: 7, CANCELADO: 9 };
const nomeSituacao = (id) => (SITUACOES.find((s) => s[0] === Number(id)) || [])[1];
const FORMAS = { cartao: 'cartao-demo', pix: 'pix-demo', boleto: 'boleto-demo' };
const CANAIS = { loja: 'Loja Demo', marketplace: 'Marketplace Fictício' };
const FRETES = { economico: { id: 11, nome: 'Entrega Econômica', transportadora: 'Transporte Fictício' }, expresso: { id: 12, nome: 'Entrega Expressa', transportadora: 'Expresso Fictício' } };
const CUPOM = { id: 31, hash: 'VENDEDOR10' };

const CLIENTES = [
  ['Marina Lopes Fictícia', 'Rua das Acácias', '120', 'Zona 03', 'Maringá', 'PR', '87050-000'],
  ['Otávio Reis Fictício', 'Avenida Brasil', '2500', 'Centro', 'Londrina', 'PR', '86010-000'],
  ['Paula Nunes Fictícia', 'Rua XV de Novembro', '45', 'Centro', 'Curitiba', 'PR', '80020-310'],
  ['Renato Dias Fictício', 'Rua das Palmeiras', '9', 'Jardim América', 'Cascavel', 'PR', '85801-000'],
];

/**
 * Pedido no formato da loja. o: { status, forma, parcelas, canal, parceiro, frete (objeto ou null), valorFrete, descontos {},
 * itens [{ id, sku, nome, quantidade, valor, idAtributoSimples, itens (kit) }], cupom, seller, cnpj, cliente, entrega }.
 */
function montarPedido(numero, o = {}) {
  const c = CLIENTES[numero % CLIENTES.length];
  const itens = o.itens || [{ id: 501, sku: 'WAP-501', nome: 'Item fictício', quantidade: 1, valor: 100 }];
  const subtotal = r2(itens.reduce((s, i) => s + Number(i.valor) * Number(i.quantidade), 0));
  const frete = r2(o.valorFrete ?? 20);
  const descontos = { descontoAdicional: 0, descontoPromocao: 0, descontoRevendedor: 0, descontoBoleto: 0, descontoCupom: 0, ...(o.descontos || {}) };
  const total = r2(subtotal + frete - Object.values(descontos).reduce((s, v) => s + v, 0));
  const quando = dataHora(Date.now() - Math.max(1, 8100 - numero) * 60000);
  return {
    numeroPedido: numero, status: { id: o.status || S.APROVADO, nome: nomeSituacao(o.status || S.APROVADO), dataAlteracao: quando }, dataEmissao: quando, previsaoEntrega: '',
    canal: o.canal === undefined ? CANAIS.loja : o.canal, parceiroCanal: o.parceiro || '', canalLoja: o.canalLoja || '',
    valores: { frete, ...descontos, juros: 0, subtotal, totalPedido: total, total },
    cliente: {
      cpfCnpj: o.cnpj || cpfFicticio(810000000 + numero), nome: o.cnpj ? 'Comércio Fictício do Demo Ltda' : c[0], rgIe: '', sexo: '', nascimento: '', email: `comprador${numero}@exemplo.com.br`,
      telefone: '(44) 3000-0000', celular: '(44) 99900-0000', ...(o.cliente || {}),
    },
    entrega: { endereco: c[1], numero: c[2], complemento: '', bairro: c[3], cidade: c[4], uf: c[5], cep: c[6], ...(o.entrega || {}) },
    itens: itens.map((i) => ({ idAtributoSimples: 0, tipo: i.itens ? 'lista' : 'simples', ...i })),
    detalhes: o.seller ? { seller: { id: o.seller, nome: 'Vendedor Fictício da Loja', cnpj: '' } } : {}, cupom: o.cupom || null, vendaInterna: null, promocao: null,
    frete: o.frete === undefined ? FRETES.economico : o.frete,
    pagamento: [{ gateway: o.forma === undefined ? FORMAS.cartao : o.forma, quantidadeParcelas: o.parcelas || 1, valor: total, detalhes: { referenciaPedido: `REF-${numero}` } }],
  };
}

const CATEGORIAS = [[1, 'Loja', 0], [21, 'Ferramentas', 1], [22, 'Manuais', 21], [23, 'Elétricas', 21], [24, 'Decoração', 1], [25, 'Iluminação', 24]];

const dadosIniciais = () => ({
  proximo: 8010, proximoCadastro: 900, proximaFoto: 1,
  produtos: Object.fromEntries([501, 502, 503].map((id) => [id, { nome: `Produto fictício ${id}`, sku: `WAP-${id}`, midias: { imagens: [] } }])),
  kits: {}, marcas: {}, atributos: {}, valores: {}, estoque: {}, precos: {}, ocorrencias: [],
  categorias: Object.fromEntries(CATEGORIAS.map(([id, nome, pai]) => [id, { id, nome, idCategoriaPai: pai, ativo: true }])),
  pedidos: [
    montarPedido(8001, { parcelas: 3, itens: [{ id: 501, sku: 'WAP-501', nome: 'Produto fictício A', quantidade: 2, valor: 89.9 }, { id: 502, sku: 'WAP-502', nome: 'Produto fictício B', quantidade: 1, valor: 45.5 }] }),
    montarPedido(8002, { status: S.AGUARDANDO, forma: FORMAS.boleto, itens: [{ id: 502, sku: 'WAP-502', nome: 'Produto fictício B', quantidade: 1, valor: 120 }] }),
    montarPedido(8003, { canal: CANAIS.marketplace, forma: FORMAS.pix, descontos: { descontoPromocao: 10 }, itens: [{ id: 503, sku: 'WAP-503', nome: 'Produto fictício C', quantidade: 1, valor: 259 }] }),
    montarPedido(8004, { itens: [{ id: 599, sku: 'SEM-LIGACAO', nome: 'Produto sem ligação', quantidade: 1, valor: 60 }] }),
    montarPedido(8005, { frete: FRETES.expresso, valorFrete: 39.9, itens: [{ id: 501, sku: 'WAP-501', nome: 'Produto fictício A', quantidade: 1, valor: 89.9 }] }),
    montarPedido(8006, { cupom: CUPOM, descontos: { descontoCupom: 5 }, forma: FORMAS.pix, itens: [{ id: 502, sku: 'WAP-502', nome: 'Produto fictício B', quantidade: 2, valor: 45.5 }] }),
    montarPedido(8007, {
      itens: [{ id: 700, sku: 'KIT-DEMO', nome: 'Kit fictício', quantidade: 1, valor: 134.9, itens: [{ id: 501, sku: 'WAP-501', nome: 'Produto fictício A', quantidade: 1, valor: 89.9 }, { id: 502, sku: 'WAP-502', nome: 'Produto fictício B', quantidade: 1, valor: 45 }] }],
    }),
  ],
  fila: [8001, 8002, 8003, 8004, 8005, 8006, 8007],
});

function criar() {
  let dados = dadosIniciais();
  const zerada = () => ({ falhar429: 0, falhar500: 0, vencerAcesso: false, recusarChaves: false, apagarFotoFalha: false });
  let config = zerada();
  let chamadas = [];
  let acesso = { token: '', n: 0 };
  const enviar = (res, status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(corpo === undefined ? '' : JSON.stringify(corpo)); };
  const ok = (res, corpo) => enviar(res, 200, corpo);
  const recusa = (res, status, mensagem) => enviar(res, status, { status: 'erro', mensagem });
  const novoId = () => { const id = dados.proximoCadastro; dados.proximoCadastro += 1; return id; };
  const achar = (n) => dados.pedidos.find((p) => p.numeroPedido === Number(n));

  function autenticar(req, res, texto) {
    let corpo = {};
    try { corpo = JSON.parse(texto || '{}'); } catch (e) { corpo = {}; }
    const chave = corpo.apiKey || req.headers.apikey;
    const segredo = corpo.secretKey || req.headers.secretkey;
    chamadas.push({ metodo: 'POST', rota: 'auth', query: {}, corpo: null });
    if (config.recusarChaves || !req.headers['app-token'] || chave !== API_KEY || segredo !== SECRET_KEY) return recusa(res, 401, 'Credenciais inválidas');
    acesso = { n: acesso.n + 1, token: `acesso-ficticio-${acesso.n + 1}` };
    config.vencerAcesso = false;
    return ok(res, { token: acesso.token });
  }

  /** Atualiza os itens do lote só se todos existirem (a loja recusa o lote inteiro). */
  function lote(res, linhas, destino, campo) {
    const chaveDe = (l) => {
      const porSku = l.sku ? Object.entries(dados.produtos).find(([, p]) => p.sku === String(l.sku) || (p.atributosSimples || []).some((a) => a.sku === String(l.sku))) : null;
      if (porSku) return `sku:${l.sku}`;
      return l.idProduto && dados.produtos[l.idProduto] ? `${l.idProduto}/${l.idAtributoSimples || 0}` : '';
    };
    const falta = linhas.find((l) => !chaveDe(l));
    if (!linhas.length || falta) return recusa(res, 422, falta ? `Produto ${falta.sku || falta.idProduto} não encontrado` : 'Lote vazio');
    linhas.forEach((l) => { dados[destino][chaveDe(l)] = campo ? l[campo] : l; });
    return enviar(res, 204);
  }

  function tratar(req, res, texto) {
    const url = new URL(req.url, 'http://local');
    const M = req.method;
    const q = url.searchParams;
    if (url.pathname === '/auth' && M === 'POST') return autenticar(req, res, texto);
    const corpo = texto ? JSON.parse(texto) : {};
    if (url.pathname.startsWith('/_simulador/')) {
      const c = url.pathname.replace('/_simulador/', '');
      if (c === 'estado') return ok(res, { ...dados, config, chamadas });
      if (c === 'config' && M === 'POST') { config = { ...config, ...corpo }; return ok(res, config); }
      if (c === 'reiniciar' && M === 'POST') { dados = dadosIniciais(); chamadas = []; config = zerada(); return ok(res, { ok: true }); }
      if (c === 'pedido' && M === 'POST') { const p = montarPedido(dados.proximo, corpo); dados.proximo += 1; dados.pedidos.push(p); dados.fila.push(p.numeroPedido); return ok(res, p); }
      if (c === 'produto' && M === 'POST') { dados.produtos[corpo.id] = { midias: { imagens: [] }, ...dados.produtos[corpo.id], ...corpo }; return ok(res, corpo); }
      const x = c.match(/^pedido\/(\d+)$/);
      const p = x && achar(x[1]);
      if (p && M === 'POST') {
        const { status, ...resto } = corpo;
        Object.assign(p, resto);
        if (status) p.status = { id: status, nome: nomeSituacao(status), dataAlteracao: dataHora() };
        // Mudança de situação devolve o pedido à fila
        if (!dados.fila.includes(p.numeroPedido)) dados.fila.push(p.numeroPedido);
        return ok(res, p);
      }
      return recusa(res, 404, 'Rota do simulador desconhecida');
    }
    const rota = url.pathname.replace(/^\/+|\/+$/g, '');
    chamadas.push({ metodo: M, rota, query: Object.fromEntries(q.entries()), corpo: texto ? texto.slice(0, 3000) : null });
    if (config.vencerAcesso || !acesso.token || req.headers.authorization !== `Bearer ${acesso.token}` || !req.headers['app-token']) return recusa(res, 401, 'Acesso inválido ou expirado');
    if (config.falhar429 > 0) { config.falhar429 -= 1; res.setHeader('Retry-After', '1'); return recusa(res, 429, 'Limite de requisições'); }
    if (config.falhar500 > 0) { config.falhar500 -= 1; return recusa(res, 500, 'Erro interno simulado'); }

    const limite = Math.min(100, Number(q.get('limit')) || 50);
    const inicio = Math.max(0, Number(q.get('offset')) || 0);
    const listar = (lista, chave) => ok(res, { info: { total: lista.length, offset: inicio, limit: limite }, [chave]: lista.slice(inicio, inicio + limite) });
    const daSituacao = (p) => !q.get('status') || p.status.id === Number(q.get('status'));
    if (M === 'GET' && rota === 'statuses') return listar(SITUACOES.map(([id, nome]) => ({ id, nome })), 'status');
    if (M === 'GET' && rota === 'orders') return listar(dados.pedidos.filter(daSituacao), 'pedidos');
    if (M === 'GET' && rota === 'orders/queue') return ok(res, { pedidos: dados.fila.map(achar).filter((p) => p && daSituacao(p)).slice(0, limite) });
    let x = rota.match(/^orders\/queue\/(\d+)$/);
    if (x && M === 'DELETE') {
      if (!dados.fila.includes(Number(x[1]))) return recusa(res, 404, 'Pedido fora da fila');
      dados.fila = dados.fila.filter((n) => n !== Number(x[1]));
      return enviar(res, 204);
    }
    x = rota.match(/^orders\/(\d+)(\/status)?$/);
    if (x) {
      const p = achar(x[1]);
      if (!p) return recusa(res, 404, 'Pedido não encontrado');
      if (M === 'GET') return ok(res, p);
      if (M === 'PUT' && x[2]) {
        if (!nomeSituacao(corpo.status)) return recusa(res, 422, 'Situação inválida');
        p.status = { id: corpo.status, nome: nomeSituacao(corpo.status), dataAlteracao: dataHora() };
        dados.ocorrencias.push({ pedido: p.numeroPedido, ...corpo });
        return enviar(res, 200);
      }
    }
    if (M === 'PUT' && rota === 'products/stock-batch') return lote(res, corpo.estoques || [], 'estoque', 'estoque');
    if (M === 'PUT' && rota === 'products/price-batch') return lote(res, corpo.precos || [], 'precos');
    for (const [nome, destino] of [['products', 'produtos'], ['products-list', 'kits']]) {
      if (rota === nome && M === 'POST') {
        if (!corpo.nome || !corpo.sku) return recusa(res, 422, 'Informe o nome e o sku');
        if (Object.values(dados[destino]).some((p) => p.sku === corpo.sku)) return recusa(res, 422, `SKU ${corpo.sku} já cadastrado`);
        const id = novoId();
        dados[destino][id] = { ...corpo, midias: { imagens: [] } };
        return enviar(res, 201, { id });
      }
      x = rota.match(new RegExp(`^${nome}/(\\d+)$`));
      if (x && dados[destino][x[1]]) {
        if (M === 'GET') return ok(res, { id: Number(x[1]), ...dados[destino][x[1]] });
        if (M === 'PUT') { Object.assign(dados[destino][x[1]], corpo); return ok(res, { id: Number(x[1]) }); }
      }
    }
    x = rota.match(/^products\/(\d+)$/);
    if (x && M === 'GET' && dados.kits[x[1]]) return ok(res, { id: Number(x[1]), ...dados.kits[x[1]] });
    x = rota.match(/^media\/products\/(\d+)$/);
    if (x && M === 'POST') {
      const p = dados.produtos[x[1]] || dados.kits[x[1]];
      if (!p) return recusa(res, 404, 'Produto não encontrado');
      for (const m of corpo.midias || []) {
        const foto = Buffer.from(String(m.arquivoCodificado || ''), 'base64');
        if (foto[0] !== 0xff || foto[1] !== 0xd8) return recusa(res, 422, 'Imagem inválida (JPG)');
        p.midias.imagens.push({ id: dados.proximaFoto, bytes: foto.length, idAtributoSimples: m.idAtributoSimples || 0 }); dados.proximaFoto += 1;
      }
      return enviar(res, 200);
    }
    if (rota === 'media/products' && M === 'DELETE') {
      if (config.apagarFotoFalha) return recusa(res, 422, 'Não foi possível apagar');
      for (const p of [...Object.values(dados.produtos), ...Object.values(dados.kits)]) p.midias.imagens = p.midias.imagens.filter((i) => !(corpo.midias || []).includes(i.id));
      return enviar(res, 204);
    }
    if (rota === 'categories' && M === 'GET') return listar(Object.values(dados.categorias), 'categorias');
    for (const [nome, destino] of [['categories', 'categorias'], ['brands', 'marcas'], ['attributes', 'atributos']]) {
      if (rota === nome && M === 'POST') { if (!corpo.nome) return recusa(res, 422, 'Informe o nome'); const id = novoId(); dados[destino][id] = { id, ...corpo }; return enviar(res, 201, { id }); }
      x = rota.match(new RegExp(`^${nome}/(\\d+)$`));
      if (x && M === 'PUT') { if (!dados[destino][x[1]]) return recusa(res, 404, 'Cadastro não encontrado'); Object.assign(dados[destino][x[1]], corpo); return ok(res, { id: Number(x[1]) }); }
    }
    x = rota.match(/^attributes\/(\d+)\/values$/);
    if (x && M === 'POST') {
      if (!dados.atributos[x[1]]) return recusa(res, 404, 'Atributo não encontrado');
      const id = novoId(); dados.valores[id] = { atributo: Number(x[1]), ...corpo }; return enviar(res, 201, { id });
    }
    return recusa(res, 404, 'Rota não encontrada');
  }

  const servidor = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => { try { tratar(req, res, Buffer.concat(partes).toString('utf8')); } catch (e) { recusa(res, 500, e.message); } });
  });
  return {
    ouvir: (p = 0) => new Promise((pronto) => { servidor.listen(p, '127.0.0.1', () => pronto(servidor.address().port)); }),
    fechar: () => new Promise((pronto) => { servidor.close(() => pronto()); }),
    estado: () => ({ dados, config, chamadas, acesso }),
    configurar: (c) => { config = { ...config, ...c }; },
  };
}

module.exports = { criar, montarPedido, dadosIniciais, dataHora, cpfFicticio, cnpjFicticio, API_KEY, SECRET_KEY, SITUACOES, S, FORMAS, CANAIS, FRETES, CUPOM };

if (require.main === module) criar().ouvir(Number(process.argv[2]) || 3107).then((x) => console.log(`Wapstore simulada em http://127.0.0.1:${x}`));

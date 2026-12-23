// Simulador da API da Commerceplus e de um FTP de fotos para o ambiente demo e os testes (dados fictícios; nada sai da
// máquina). Nenhum teste do SAX Web chama a Commerceplus nem um FTP de verdade.
// Sobe junto com a API demo (subir.sh); a integração Commerceplus da empresa 1 do demo aponta para cá (demo/dados/commerceplus.js).
// Sozinho: node demo/commerceplus_simulado.js [porta] [porta do FTP]   (padrão 3079 e 3080)
// Nos testes: const sim = require('./demo/commerceplus_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//             const f = require('./demo/commerceplus_simulado').criarFtp({ tls }); const porta = await f.ouvir(0); f.arquivos (Map)
//
// Formato imitado do que o SAX desktop usa (uIntegracaoCommerceplus.pas): cabeçalhos User e Password em toda chamada.
//   GET  v1/pedidos?status=aprovado&situacao=aguardando|preparando&pagina=n e ?status=aguardando&pagina=n   lista (2 por página)
//   GET  v1/pedidos/:id · PUT v1/pedidos/:id (nota e rastreio) · PUT v1/pedidos/xmlnfe/:id { xmlnfe }
//   PUT  v1/estoques [{ sku, quantity }] · PUT v1/precos [{ sku, preco, precopromo }]   SKU que a loja não tem → recusa
//   POST v1/produtos { sku, ... }   SKU repetido → "SKU já cadastrado"
// Resposta aceita: { message: "sucesso" }; recusada: { error, message }. Limite de consultas: 407.
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar407, falhar500 },
//   POST /_simulador/reiniciar, POST /_simulador/pedido { ...campos }, POST /_simulador/pedido/:id { ...campos },
//   POST /_simulador/produto { sku, ...campos } (a loja passa a ter o SKU).
const http = require('http');
const net = require('net');

const USUARIO = 'loja-ficticia-demo';
const SENHA = 'senha-ficticia-commerceplus';
const FTP_USUARIO = 'fotos-demo';
const FTP_SENHA = 'senha-ficticia-ftp';
const POR_PAGINA = 2;

const p2 = (n) => String(n).padStart(2, '0');
const r2 = (v) => Math.round(v * 100) / 100;
const dataLoja = (ms = Date.now()) => {
  const d = new Date(ms - 3 * 3600000);
  return `${p2(d.getUTCDate())}/${p2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
};

function cnpjFicticio(raiz) {
  const base = `${String(raiz).padStart(8, '0')}0001`;
  const dv = (b) => {
    const pesos = b.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = pesos.reduce((s, x, i) => s + Number(b[i]) * x, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base);
  return `${base}${d1}${dv(base + d1)}`;
}
function cpfFicticio(n) {
  const base = String(n).padStart(9, '0');
  const dv = (b) => { const r = ([...b].reduce((s, x, i) => s + Number(x) * (b.length + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(base);
  return `${base}${d1}${dv(base + d1)}`;
}

// Instituições de pagamento, canais e tipos de frete fictícios
const INSTITUICOES = { cartao: cnpjFicticio(90100200), pix: cnpjFicticio(90100300), boleto: cnpjFicticio(90100400) };
const CANAIS = { loja: { canal: 'Loja Virtual Demo' }, marketplace: { canal: 'Marketplace Fictício', cnpjintermediador: cnpjFicticio(90200100) } };
const FRETES = { economico: 'Entrega Econômica', expresso: 'Entrega Expressa' };

const CLIENTES = [
  ['Beatriz', 'Lima Fictícia', 'Rua das Acácias', '120', 'Zona 03', 'Maringá', 'PR', '87050-000', '4115200'],
  ['Caio', 'Prado Fictício', 'Avenida Brasil', '2500', 'Centro', 'Londrina', 'PR', '86010-000', '4113700'],
  ['Denise', 'Rocha Fictícia', 'Rua XV de Novembro', '45', 'Centro', 'Curitiba', 'PR', '80020-310', '4106902'],
  ['Elias', 'Moura Fictício', 'Rua das Palmeiras', '9', 'Jardim América', 'Cascavel', 'PR', '85801-000', '4104808'],
];

/** Pedido no formato da loja. o: { status, situacao, instituicao, parcelas, canal, frete, valorFrete, desconto, itens, cnpj, cliente }. */
function montarPedido(id, o = {}) {
  const c = CLIENTES[id % CLIENTES.length];
  const itens = (o.itens || [{ sku: 'CP-1001', descricao: 'Item fictício', precounit: 100, qtd: 1 }]).map((i) => ({ ...i, precounit: String(i.precounit), qtd: String(i.qtd) }));
  const produtos = r2(itens.reduce((s, i) => s + Number(i.precounit) * Number(i.qtd), 0));
  const frete = r2(o.valorFrete ?? 20);
  const desconto = r2(o.desconto || 0);
  const taxas = r2(o.taxas || 0);
  const total = r2(produtos + frete + taxas - desconto);
  const endereco = { logradouro: c[2], numero: c[3], bairro: c[4], complemento: '', cidade: c[5], uf: c[6], cep: c[7], ibge: c[8] };
  return {
    idpedido: String(id), status: o.status || 'aprovado', situacao: o.situacao || 'aguardando', dt: o.dt || dataLoja(Date.now() - (9100 - id) * 60000),
    precofrete: String(frete), precodesconto: String(desconto), precotaxas: String(taxas), precoprodutos: String(total), precototal: String(total),
    parcelas: String(o.parcelas || 1), tipofrete: o.frete === undefined ? FRETES.economico : o.frete, cnpjemitente: '',
    cnpjinstituicaopagamento: o.instituicao === undefined ? INSTITUICOES.cartao : o.instituicao,
    canal: CANAIS.loja.canal, cnpjintermediador: '', ...(o.canal || {}),
    cliente: {
      ...(o.cnpj ? { cnpj: o.cnpj, razaosocial: 'Comércio Fictício do Demo Ltda', nomefantasia: 'Comércio Fictício' } : { cpf: cpfFicticio(700000000 + id), nome: c[0], sobrenome: c[1], sexo: '', dtnascimento: '' }),
      email: `cliente${id}@exemplo.com.br`, telefone: '(44) 3000-0000', telefone2: '(44) 99900-0000', endereco: { ...endereco }, ...(o.cliente || {}),
    },
    endereco, itens,
  };
}

const dadosIniciais = () => ({
  proximo: 9010,
  produtos: { 'CP-1001': {}, 'CP-1002': {}, 'CP-1003': {} },
  pedidos: [
    montarPedido(9001, { parcelas: 3, itens: [{ sku: 'CP-1001', descricao: 'Produto fictício A', precounit: 89.9, qtd: 2 }, { sku: 'CP-1002', descricao: 'Produto fictício B', precounit: 45.5, qtd: 1 }] }),
    montarPedido(9002, { status: 'aguardando', instituicao: INSTITUICOES.boleto, itens: [{ sku: 'CP-1002', descricao: 'Produto fictício B', precounit: 120, qtd: 1 }] }),
    montarPedido(9003, { situacao: 'preparando', canal: CANAIS.marketplace, instituicao: INSTITUICOES.pix, desconto: 10, itens: [{ sku: 'CP-1003', descricao: 'Produto fictício C', precounit: 259, qtd: 1 }] }),
    montarPedido(9004, { itens: [{ sku: 'SEM-VINCULO', descricao: 'Produto sem ligação', precounit: 60, qtd: 1 }] }),
    montarPedido(9005, { frete: FRETES.expresso, valorFrete: 39.9, itens: [{ sku: 'CP-1001', descricao: 'Produto fictício A', precounit: 89.9, qtd: 1 }] }),
  ],
});

function criar() {
  let dados = dadosIniciais();
  let config = { falhar407: 0, falhar500: 0 };
  let chamadas = [];
  const enviar = (res, status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(corpo === undefined ? '' : JSON.stringify(corpo)); };
  const ok = (res, corpo) => enviar(res, 200, corpo);
  const sucesso = (res) => ok(res, { message: 'sucesso' });
  const recusa = (res, status, message) => enviar(res, status, { error: true, message });

  function tratar(req, res, texto) {
    const url = new URL(req.url, 'http://local');
    const M = req.method;
    const corpo = texto ? JSON.parse(texto) : {};
    if (url.pathname.startsWith('/_simulador/')) {
      const c = url.pathname.replace('/_simulador/', '');
      if (c === 'estado') return ok(res, { ...dados, config, chamadas });
      if (c === 'config' && M === 'POST') { config = { ...config, ...corpo }; return ok(res, config); }
      if (c === 'reiniciar' && M === 'POST') { dados = dadosIniciais(); chamadas = []; config = { falhar407: 0, falhar500: 0 }; return ok(res, { ok: true }); }
      if (c === 'pedido' && M === 'POST') { const p = montarPedido(dados.proximo++, corpo); dados.pedidos.push(p); return ok(res, p); }
      if (c === 'produto' && M === 'POST') { dados.produtos[corpo.sku] = { ...corpo }; return ok(res, corpo); }
      const x = c.match(/^pedido\/(\w+)$/);
      const p = x && dados.pedidos.find((y) => y.idpedido === x[1]);
      if (p && M === 'POST') { Object.assign(p, corpo); return ok(res, p); }
      return recusa(res, 404, 'Rota do simulador desconhecida');
    }
    const rota = url.pathname.replace(/^\/+|\/+$/g, '');
    const q = url.searchParams;
    chamadas.push({ metodo: M, rota, query: Object.fromEntries(q.entries()), corpo: texto ? texto.slice(0, 3000) : null });
    if (req.headers.user !== USUARIO || req.headers.password !== SENHA) return recusa(res, 401, 'Usuário ou senha inválidos');
    if (config.falhar407 > 0) { config.falhar407 -= 1; return recusa(res, 407, 'Limite de requisições'); }
    if (config.falhar500 > 0) { config.falhar500 -= 1; return recusa(res, 500, 'Erro interno simulado'); }

    if (M === 'GET' && rota === 'v1/pedidos') {
      const pag = Math.max(1, Number(q.get('pagina')) || 1);
      const lista = dados.pedidos.filter((p) => (!q.get('status') || p.status === q.get('status')) && (!q.get('situacao') || p.situacao === q.get('situacao')));
      return ok(res, lista.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA));
    }
    let x = rota.match(/^v1\/pedidos\/xmlnfe\/(\w+)$/);
    if (x && M === 'PUT') {
      const p = dados.pedidos.find((y) => y.idpedido === x[1]);
      if (!p) return recusa(res, 404, 'Pedido não encontrado');
      if (!corpo.xmlnfe) return ok(res, { error: true, message: 'Informe o XML' });
      p.xmlnfe = corpo.xmlnfe; return sucesso(res);
    }
    x = rota.match(/^v1\/pedidos\/(\w+)$/);
    if (x) {
      const p = dados.pedidos.find((y) => y.idpedido === x[1]);
      if (!p) return recusa(res, 404, 'Pedido não encontrado');
      if (M === 'GET') return ok(res, p);
      if (M === 'PUT') { Object.assign(p, corpo); return sucesso(res); }
    }
    if (M === 'PUT' && ['v1/estoques', 'v1/precos'].includes(rota)) {
      if (!Array.isArray(corpo) || !corpo.length) return recusa(res, 400, 'Informe a lista de SKUs');
      const fora = corpo.find((i) => !dados.produtos[i.sku]);
      if (fora) return ok(res, { error: true, message: `SKU ${fora.sku} não encontrado` });
      for (const { sku, ...valores } of corpo) Object.assign(dados.produtos[sku], valores);
      return sucesso(res);
    }
    if (M === 'POST' && rota === 'v1/produtos') {
      if (!corpo.sku || !corpo.nome) return ok(res, { error: true, message: 'Informe o SKU e o nome' });
      if (dados.produtos[corpo.sku]) return ok(res, { error: true, message: 'SKU já cadastrado' });
      dados.produtos[corpo.sku] = corpo; return sucesso(res);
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
    estado: () => ({ dados, config, chamadas }),
  };
}

/** FTP fictício em memória. opcoes: { usuario, senha, tls: { key, cert } (aceita AUTH TLS), recusar: /nome/ (STOR recusado) }. */
function criarFtp({ usuario = FTP_USUARIO, senha = FTP_SENHA, tls = null, recusar = null } = {}) {
  const arquivos = new Map();
  const comandos = [];
  const abertos = new Set();
  const passivos = new Set();
  const servidor = net.createServer((bruto) => {
    abertos.add(bruto); bruto.on('close', () => abertos.delete(bruto)); bruto.on('error', () => {});
    let s = bruto; let usuarioDado = ''; let dentro = false; let protegido = false; let dados = null; let texto = '';
    const falar = (t) => s.write(`${t}\r\n`);
    const conexaoDados = () => new Promise((pronto) => {
      const usar = (c) => {
        dados.servidor.close();
        if (!protegido) { pronto(c); return; }
        const seguro = new (require('tls').TLSSocket)(c, { isServer: true, ...tls }); seguro.on('error', () => {}); pronto(seguro);
      };
      if (dados.socket) usar(dados.socket); else dados.aoLigar = usar;
    });
    async function tratar(linha) {
      const [, cmd, arg = ''] = linha.match(/^(\S+)\s?(.*)$/) || [];
      const c = String(cmd || '').toUpperCase();
      comandos.push(c === 'PASS' ? 'PASS ***' : linha);
      if (c === 'AUTH') {
        if (!tls) { falar('502 TLS indisponivel'); return; }
        falar('234 ok');
        bruto.removeAllListeners('data');
        s = new (require('tls').TLSSocket)(bruto, { isServer: true, ...tls }); s.on('error', () => {}); s.on('data', receber); return;
      }
      if (c === 'USER') { usuarioDado = arg; falar('331 senha'); return; }
      if (c === 'PASS') { dentro = usuarioDado === usuario && arg === senha; falar(dentro ? '230 ok' : '530 acesso negado'); return; }
      if (c === 'QUIT') { falar('221 ate logo'); s.end(); return; }
      if (!dentro) { falar('530 entre primeiro'); return; }
      if (['TYPE', 'PBSZ'].includes(c)) { falar('200 ok'); return; }
      if (c === 'PROT') { protegido = arg === 'P'; falar('200 ok'); return; }
      if (c === 'EPSV') {
        const estado = { socket: null, aoLigar: null };
        dados = estado;
        passivos.add(estado);
        estado.servidor = net.createServer((x) => { x.on('error', () => {}); if (estado.aoLigar) estado.aoLigar(x); else estado.socket = x; });
        estado.servidor.listen(0, '127.0.0.1', () => falar(`229 modo passivo (|||${estado.servidor.address().port}|)`)); return;
      }
      if (c === 'NLST') { falar('150 lista'); const x = await conexaoDados(); x.end([...arquivos.keys()].map((n) => `${n}\r\n`).join(''), () => falar('226 fim')); return; }
      if (c === 'STOR') {
        if (recusar && recusar.test(arg)) { falar('552 sem espaco'); return; }
        falar('150 pode enviar');
        const x = await conexaoDados(); const partes = [];
        x.on('data', (d) => partes.push(d)); x.on('end', () => { arquivos.set(arg, Buffer.concat(partes)); x.end(); falar('226 gravado'); }); return;
      }
      if (c === 'DELE') { falar(arquivos.delete(arg) ? '250 apagado' : '550 nao existe'); return; }
      falar('502 comando desconhecido');
    }
    function receber(d) {
      texto += d.toString('latin1');
      let i = texto.indexOf('\r\n');
      for (; i >= 0; i = texto.indexOf('\r\n')) { const linha = texto.slice(0, i); texto = texto.slice(i + 2); tratar(linha); }
    }
    s.on('data', receber);
    falar('220 FTP ficticio do demo');
  });
  return {
    arquivos, comandos,
    ouvir: (p = 0) => new Promise((pronto) => { servidor.listen(p, '127.0.0.1', () => pronto(servidor.address().port)); }),
    fechar: () => new Promise((pronto) => { abertos.forEach((x) => x.destroy()); passivos.forEach((x) => { x.servidor.close(); if (x.socket) x.socket.destroy(); }); servidor.close(() => pronto()); }),
  };
}

module.exports = { criar, criarFtp, dadosIniciais, montarPedido, cpfFicticio, cnpjFicticio, USUARIO, SENHA, FTP_USUARIO, FTP_SENHA, INSTITUICOES, CANAIS, FRETES };

if (require.main === module) {
  criar().ouvir(Number(process.argv[2]) || 3079).then((x) => console.log(`Commerceplus simulada em http://127.0.0.1:${x}/`));
  criarFtp().ouvir(Number(process.argv[3]) || 3080).then((x) => console.log(`FTP fictício das fotos em 127.0.0.1:${x}`));
}

// Simulador da API do ProJuris ADV para o ambiente demo e os testes (dados fictícios; nada sai da máquina).
// O cliente só tem o ambiente de PRODUÇÃO do ProJuris: todo teste do SAX Web usa este simulador, nunca a API real.
// Sobe junto com a API demo (subir.sh), que aponta PROJURIS_URL_API/PROJURIS_URL_AUTH para cá.
// Sozinho: node demo/projuris_simulado.js [porta]   (padrão 3098)
// Nos testes: const sim = require('./demo/projuris_simulado').criar(); await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (formato conferido em https://docs.projurisadv.com.br/ e no SAX desktop):
//   POST /auth/token                                      grant_type=password → { access_token, expires_in }
//   GET  /adv-service/unidade-organizacional/todos/arvore  { nodeWs: [ { nodeWs: [centros → projetos → atividades] } ] }
//   POST /adv-service/pessoa/consulta-completa             { totalRegistros, pessoasDadosBasicos } (filtro atualizadoDesde)
//   GET  /adv-service/pessoa/:id
//   POST /adv-service/receita-despesa/consulta             { totalRegistros, receitaDespesaConsultaResultadoWs } (dataFiltro EMISSAO)
//   GET  /adv-service/receita-despesa/:id
//   POST /adv-service/pagamento/baixa-unitaria             201; parcela já baixada → 412 erro.validacao.pagamento.baixado;
//                                                          baixa parcial → parcela nova com o restante
//   POST /adv-service/pagamento/estorno                    201 (volta a parcela para aberta)
//   GET  /adv-service/financeiro/conta/consulta | financeiro/plano-conta/consulta | usuario/consulta (paginados)
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar429, falhar500, expirarTokens },
//   POST /_simulador/reiniciar, POST /_simulador/receita { ... } (acrescenta título fictício),
//   POST /_simulador/alterar_parcela { codigoPagamento, ...campos }, POST /_simulador/remover_receita { codigo }
const http = require('http');

const CLIENT_ID = 'cliente-ficticio-demo';
const CLIENT_SECRET = 'segredo-ficticio-demo';
const USUARIO = 'integracao@escritorio.exemplo';
const SENHA = 'Senha-ficticia-2026';

const DIA = 86400000;
const meiaNoiteUtc = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const ARRAYS = ['pagamentoDepositoBancarioWs', 'pagamentoTransferenciaWs', 'pagamentoBoletoWs', 'pagamentoDuplicataWs', 'pagamentoOutroWs',
  'pagamentoCartaoWs', 'pagamentoDebitoEmContaWs', 'pagamentoPixWs', 'pagamentoCartaoDebitoWs', 'pagamentoDinheiroWs'];
const ARRAY_DO_TIPO = { BOLETO: 'pagamentoBoletoWs', PIX: 'pagamentoPixWs', TRANSFERENCIA: 'pagamentoTransferenciaWs', CARTAO: 'pagamentoCartaoWs', DINHEIRO: 'pagamentoDinheiroWs' };

// CPF com dígitos verificadores válidos, gerado a partir de um número (fictício, não pertence a ninguém conhecido)
function cpfFicticio(n) {
  const base = String(100000000 + n * 7919).slice(0, 9).split('').map(Number);
  const dv = (nums) => { const s = nums.reduce((a, d, i) => a + d * (nums.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(base); const d2 = dv([...base, d1]);
  return [...base, d1, d2].join('');
}

function dadosIniciais(hoje = new Date()) {
  const h = meiaNoiteUtc(hoje);
  const arvore = { chave: 1, valor: 'Escritório Modelo Advocacia', nodeWs: [
    { chave: 10, valor: 'Contencioso Cível', nodeWs: [
      { chave: 101, valor: 'Ações de cobrança', nodeWs: [{ chave: 1011, valor: 'Audiências', nodeWs: [] }, { chave: 1012, valor: 'Petições', nodeWs: [] }] },
      { chave: 102, valor: 'Direito do consumidor', nodeWs: [{ chave: 1021, valor: 'Acordos', nodeWs: [] }] },
    ] },
    { chave: 20, valor: 'Trabalhista', nodeWs: [
      { chave: 201, valor: 'Reclamações trabalhistas', nodeWs: [{ chave: 2011, valor: 'Perícias', nodeWs: [] }] },
    ] },
    { chave: 30, valor: 'Consultivo Empresarial', nodeWs: [
      { chave: 301, valor: 'Contratos', nodeWs: [] },
    ] },
  ] };
  const nomes = ['Ana Beatriz Figueira', 'Bruno Carvalho Neto', 'Comércio de Tecidos Aurora Ltda', 'Daniela Moreira Prado', 'Eduardo Lins Fontana',
    'Farmácia Bem Viver Ltda', 'Gabriela Teles Rocha', 'Hotel Serra Azul S.A.'];
  const pessoas = nomes.map((nome, i) => {
    const juridica = / Ltda| S\.A\./.test(nome);
    return {
      codigoPessoa: 5001 + i, nomePessoa: nome, razaoSocial: juridica ? nome : null,
      cpfOuCnpj: juridica ? `1${String(2345678 + i * 111).padStart(7, '0')}0001${String(10 + i).slice(-2)}` : cpfFicticio(i + 1),
      email: `contato${i + 1}@cliente-ficticio.exemplo`, telefone: i % 2 ? `11 9${String(81000000 + i * 1234).slice(0, 8)}` : `21 3${String(2000000 + i * 777).slice(0, 7)} / 21 9${String(88000000 + i).slice(0, 8)}`,
      logradouro: 'Rua das Acácias', numero: String(100 + i * 10), bairro: 'Centro', complemento: i % 3 ? null : 'Sala 2', cep: '01001000',
      cidade: { chave: 3550308, valor: 'São Paulo' }, estado: { chave: 35, valor: 'SP' },
      dataInclusao: h - (60 - i) * DIA, dataAlteracao: h - (10 - i) * DIA, flagHabilitado: true,
    };
  });
  const contas = [{ codigoConta: 71, nomeConta: 'Banco Exemplo - conta movimento' }, { codigoConta: 72, nomeConta: 'Caixa do escritório' }];
  const planos = [{ codigoPlanoConta: 81, nomePlanoConta: 'Honorários contratuais' }, { codigoPlanoConta: 82, nomePlanoConta: 'Honorários de êxito' },
    { codigoPlanoConta: 83, nomePlanoConta: 'Reembolso de custas' }];
  const usuarios = [{ codigoUsuario: 91, nomeUsuario: 'Advogada Responsável Um', login: 'adv.um' }, { codigoUsuario: 92, nomeUsuario: 'Advogado Responsável Dois', login: 'adv.dois' },
    { codigoUsuario: 93, nomeUsuario: 'Estagiária Três', login: 'estag.tres' }];

  let parcela = 700000;
  const receitas = [];
  const tipos = ['BOLETO', 'PIX', 'BOLETO', 'TRANSFERENCIA'];
  for (let i = 0; i < 12; i += 1) {
    const codigo = 900001 + i;
    const pessoa = pessoas[i % pessoas.length];
    const unidade = [1011, 1012, 1021, 2011, 301][i % 5];
    const qtd = (i % 3) + 1;
    const valorParcela = 350 + i * 75;
    const emissao = h - (25 - i * 2) * DIA;
    const r = {
      codigoReceitaDespesa: codigo, planoContaNatureza: 'RECEITA', tipoReceitaDespesa: 'R',
      modulos: [{ modulo: 'PROCESSO', codigoRegistroVinculo: 30000 + i, identificadorRegistroVinculo: `PROC-${2026}-${String(i + 1).padStart(4, '0')}`, vinculoPrincipal: true }],
      unidadeOrganizacional: { chave: unidade, valor: 'Unidade' }, fonecedorPessoa: { chave: pessoa.codigoPessoa, valor: pessoa.nomePessoa },
      data: emissao, dataCompetencia: emissao, numeroTotalParcelas: qtd, identificador: `RD-${codigo}`, valorTotalReceitaDespesa: valorParcela * qtd,
      receitaDespesaItemWs: [{ codigoReceitaDespesaItem: codigo * 10, planoConta: { chave: planos[i % 3].codigoPlanoConta, valor: planos[i % 3].nomePlanoConta }, centroCusto: null, valor: valorParcela * qtd, descricao: null }],
      usuariosResponsaveis: [{ chave: usuarios[i % 3].codigoUsuario, valor: usuarios[i % 3].nomeUsuario }],
    };
    for (const a of ARRAYS) r[a] = [];
    const tipo = tipos[i % tipos.length];
    for (let p = 1; p <= qtd; p += 1) {
      parcela += 1;
      r[ARRAY_DO_TIPO[tipo]].push({
        codigoPagamento: parcela, conta: { chave: contas[i % 2].codigoConta, valor: contas[i % 2].nomeConta }, dataVencimento: emissao + (30 * p) * DIA,
        valorPagamento: valorParcela, pagamentoTipo: tipo, dataBaixa: null, valorBaixa: null, baixado: false, numeroParcela: p, tipoParcela: 'PARCELA',
      });
    }
    receitas.push(r);
  }
  // Uma receita já baixada no ProJuris (não é importada) e uma despesa (ignorada)
  receitas[11][ARRAY_DO_TIPO[tipos[11 % 4]]].forEach((p) => { p.baixado = true; p.dataBaixa = h - DIA; p.valorBaixa = p.valorPagamento; });
  receitas.push({ ...receitas[0], codigoReceitaDespesa: 900099, tipoReceitaDespesa: 'D', planoContaNatureza: 'DESPESA', identificador: 'RD-900099',
    ...Object.fromEntries(ARRAYS.map((a) => [a, []])) });
  return { arvore, pessoas, contas, planos, usuarios, receitas, proximaParcela: parcela + 1, baixas: [], estornos: [] };
}

function criar({ hoje } = {}) {
  let db = dadosIniciais(hoje);
  const tokens = new Map();
  const config = { falhar429: 0, falhar500: 0, expirarTokens: false, contador: 0 };
  const chamadas = [];

  const json = (res, status, dados, extras = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extras }); res.end(dados === undefined ? '' : JSON.stringify(dados)); };
  const lerCorpo = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => ok(b)); });
  const parcelas = (r) => ARRAYS.flatMap((a) => r[a] || []);
  const pagina = (lista, url) => {
    const p = Number(url.searchParams.get('pagina') || 0); const q = Number(url.searchParams.get('quan-registros') || 200);
    return lista.slice(p * q, p * q + q);
  };
  const acharParcela = (codigoReceita, codigoPagamento) => {
    const r = db.receitas.find((x) => x.codigoReceitaDespesa === Number(codigoReceita));
    return { r, p: r ? parcelas(r).find((x) => x.codigoPagamento === Number(codigoPagamento)) : null };
  };

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const caminho = url.pathname;
    const bruto = await lerCorpo(req);
    let corpo = {};
    try { corpo = bruto && req.headers['content-type'] && req.headers['content-type'].includes('json') ? JSON.parse(bruto) : {}; } catch (e) { return json(res, 400, { mensagem: 'JSON inválido' }); }
    chamadas.push({ metodo: req.method, caminho, corpo: caminho.startsWith('/auth') ? '(oculto)' : corpo, em: new Date().toISOString() });

    // Controle do simulador
    if (caminho === '/_simulador/estado') return json(res, 200, { chamadas, baixas: db.baixas, estornos: db.estornos, receitas: db.receitas.length, config });
    if (caminho === '/_simulador/config' && req.method === 'POST') { Object.assign(config, corpo); return json(res, 200, config); }
    if (caminho === '/_simulador/reiniciar' && req.method === 'POST') { db = dadosIniciais(hoje); tokens.clear(); chamadas.length = 0; Object.assign(config, { falhar429: 0, falhar500: 0, expirarTokens: false }); return json(res, 200, { ok: true }); }
    if (caminho === '/_simulador/receita' && req.method === 'POST') { db.receitas.push(corpo); return json(res, 201, { ok: true }); }
    if (caminho === '/_simulador/alterar_parcela' && req.method === 'POST') {
      const r = db.receitas.find((x) => parcelas(x).some((p) => p.codigoPagamento === Number(corpo.codigoPagamento)));
      if (!r) return json(res, 404, { mensagem: 'Parcela não encontrada' });
      Object.assign(parcelas(r).find((p) => p.codigoPagamento === Number(corpo.codigoPagamento)), corpo);
      return json(res, 200, { ok: true });
    }
    if (caminho === '/_simulador/remover_receita' && req.method === 'POST') { db.receitas = db.receitas.filter((x) => x.codigoReceitaDespesa !== Number(corpo.codigo)); return json(res, 200, { ok: true }); }

    // Autenticação
    if (caminho === '/auth/token' && req.method === 'POST') {
      const f = new URLSearchParams(bruto);
      if (f.get('grant_type') !== 'password' || f.get('client_id') !== CLIENT_ID || f.get('client_secret') !== CLIENT_SECRET || f.get('username') !== USUARIO || f.get('password') !== SENHA) {
        return json(res, 401, { error: 'invalid_grant', error_description: 'Bad credentials' });
      }
      const t = `tok-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      tokens.set(t, Date.now() + 3600 * 1000);
      return json(res, 200, { access_token: t, token_type: 'bearer', expires_in: 3600 });
    }
    const t = String(req.headers.authorization || '').replace(/^Bearer /, '');
    if (!tokens.has(t) || config.expirarTokens) { config.expirarTokens = false; tokens.delete(t); return json(res, 401, { error: 'invalid_token' }); }
    config.contador += 1;
    if (config.falhar429 > 0) { config.falhar429 -= 1; return json(res, 429, { mensagem: 'Too Many Requests' }, { 'Retry-After': '1' }); }
    if (config.falhar500 > 0) { config.falhar500 -= 1; return json(res, 500, { mensagem: 'Erro interno simulado' }); }

    const base = caminho.replace(/^\/adv-service/, '');
    if (base === '/unidade-organizacional/todos/arvore') return json(res, 200, { nodeWs: [db.arvore] });
    if (base === '/pessoa/consulta-completa' && req.method === 'POST') {
      const desde = Number(corpo.atualizadoDesde) || 0;
      const lista = db.pessoas.filter((p) => p.dataAlteracao >= desde).map((p) => ({ codigoPessoa: p.codigoPessoa, nomePessoa: p.nomePessoa }));
      return json(res, 201, { totalRegistros: lista.length, pessoasDadosBasicos: pagina(lista, url) });
    }
    let m = base.match(/^\/pessoa\/(\d+)$/);
    if (m) { const p = db.pessoas.find((x) => x.codigoPessoa === Number(m[1])); return p ? json(res, 200, p) : json(res, 404, { mensagem: 'Pessoa não encontrada' }); }
    if (base === '/receita-despesa/consulta' && req.method === 'POST') {
      const ini = Number(corpo.dataPeridoInicio) || 0; const fim = Number(corpo.dataPeridoFim) || Infinity;
      const natureza = corpo.planoContaNatureza;
      const lista = db.receitas.filter((r) => r.data >= ini && r.data <= fim && (!natureza || r.planoContaNatureza === natureza)).map((r) => ({
        codigoReceitaDespesa: r.codigoReceitaDespesa, data: r.data, situacao: 'ABERTO', tipoReceitaDespesa: r.tipoReceitaDespesa, identificador: r.identificador,
        nomeFavorecido: r.fonecedorPessoa.valor, valor: r.valorTotalReceitaDespesa,
      }));
      return json(res, 201, { totalRegistros: lista.length, receitaDespesaConsultaResultadoWs: pagina(lista, url) });
    }
    m = base.match(/^\/receita-despesa\/(\d+)$/);
    if (m && req.method === 'GET') { const r = db.receitas.find((x) => x.codigoReceitaDespesa === Number(m[1])); return r ? json(res, 200, r) : json(res, 404, { mensagem: 'Receita/despesa não encontrada' }); }
    if (base === '/pagamento/baixa-unitaria' && req.method === 'POST') {
      const { r, p } = acharParcela(corpo.codigoReceitaDespesa, corpo.codigoPagamento);
      if (!p) return json(res, 400, { mensagens: [{ codigo: 'erro.validacao.pagamento.inexistente', mensagem: 'Pagamento não encontrado' }] });
      if (p.baixado) return json(res, 412, { mensagens: [{ codigo: 'erro.validacao.pagamento.baixado', mensagem: 'Pagamento já baixado' }] });
      if (!(Number(corpo.valorBaixa) > 0) || !corpo.dataBaixa || !corpo.conta || !Number.isInteger(corpo.conta.chave)) {
        return json(res, 400, { mensagens: [{ codigo: 'erro.validacao.campos', mensagem: 'valorBaixa, dataBaixa e conta.chave são obrigatórios' }] });
      }
      const devido = Number(p.valorPagamento) - (Number(corpo.descontos) || 0) + (Number(corpo.juros) || 0) + (Number(corpo.multa) || 0);
      const restante = Math.round((devido - Number(corpo.valorBaixa)) * 100) / 100;
      p.baixado = true; p.dataBaixa = Number(corpo.dataBaixa); p.valorBaixa = Number(corpo.valorBaixa);
      if (restante > 0.004) {
        const nova = { ...p, codigoPagamento: db.proximaParcela++, valorPagamento: restante, baixado: false, dataBaixa: null, valorBaixa: null, tipoParcela: 'PARCELA' };
        const array = ARRAYS.find((a) => (r[a] || []).includes(p));
        r[array].push(nova);
      }
      db.baixas.push({ ...corpo, restante });
      return json(res, 201, undefined);
    }
    if (base === '/pagamento/estorno' && req.method === 'POST') {
      const itens = Array.isArray(corpo.pagarReceberBaixaWs) ? corpo.pagarReceberBaixaWs : [];
      if (!itens.length) return json(res, 400, { mensagens: [{ codigo: 'erro.validacao.campos', mensagem: 'pagarReceberBaixaWs vazio' }] });
      for (const it of itens) {
        const { p } = acharParcela(it.codigoReceitaDespesa, it.codigoPagarReceberBaixa);
        if (!p) return json(res, 400, { mensagens: [{ codigo: 'erro.validacao.pagamento.inexistente', mensagem: 'Pagamento não encontrado' }] });
        if (!p.baixado) return json(res, 412, { mensagens: [{ codigo: 'erro.validacao.pagamento.aberto', mensagem: 'Pagamento não está baixado' }] });
        p.baixado = false; p.dataBaixa = null; p.valorBaixa = null;
      }
      db.estornos.push(corpo);
      return json(res, 201, undefined);
    }
    if (base === '/financeiro/conta/consulta') return json(res, 200, { totalRegistros: db.contas.length, contaConsultaResultadoWs: pagina(db.contas, url) });
    if (base === '/financeiro/plano-conta/consulta') return json(res, 200, { totalRegistros: db.planos.length, planoContaConsultaResultadoWs: pagina(db.planos, url) });
    if (base === '/usuario/consulta') return json(res, 200, { totalRegistros: db.usuarios.length, usuarioConsultaResultadoWs: pagina(db.usuarios, url) });
    return json(res, 404, { mensagem: 'Recurso não encontrado no simulador' });
  });

  return {
    servidor, chamadas, config,
    get db() { return db; },
    ouvir: (porta = 0) => new Promise((ok) => servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port))),
    fechar: () => new Promise((ok) => servidor.close(() => ok())),
  };
}

module.exports = { criar, dadosIniciais, CLIENT_ID, CLIENT_SECRET, USUARIO, SENHA };

if (require.main === module) {
  const porta = Number(process.argv[2] || process.env.PORTA_PROJURIS || 3098);
  criar().ouvir(porta).then((p) => console.log(`ProJuris simulado em http://127.0.0.1:${p} (auth: /auth/token, API: /adv-service)`));
}

/*
 * BB Pay (services/financeiro/link_pagamento/bbpay.js) contra o simulador do demo, sem banco de dados: corpo da criação,
 * token, convênio, geração, consulta, links do desktop, exclusão e a conta da baixa.
 * Rodar: npx jest test/financeiro/link_pagamento_bbpay
 */
process.env.COBRANCA_CHAVE_CRIPTOGRAFIA = 'a'.repeat(64);
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub', agora: () => ({ data: '2026-12-23', hora: '10:00:00' }),
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir, emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (r) => r(), __falso: falso,
	};
});
jest.mock('../../databases/sq_principal', () => ({ transaction: async () => ({ commit: async () => {} }), query: async () => [{ ok: 1 }] }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste' }));
jest.mock('node-fetch', () => jest.fn());

const b = require('../../services/financeiro/baixa/banco');
const cofre = require('../../services/financeiro/cobranca_bancaria/cofre');
const bbpay = require('../../services/financeiro/link_pagamento/bbpay');
const gerar = require('../../services/financeiro/link_pagamento/gerar');
const efetivacao = require('../../services/financeiro/link_pagamento/efetivacao');
const exclusao = require('../../services/financeiro/link_pagamento/exclusao');
const comum = require('../../services/financeiro/link_pagamento/comum');
const baixaLink = require('../../services/financeiro/baixa/link_pagamento');
const catalogo = require('../../controllers/financeiro/link_pagamento_filtros');
const simulador = require('../../demo/bbpay_simulado');

const falso = b.__falso;
const erroDe = async (p) => { try { await p; } catch (e) { return e; } throw new Error('deveria ter falhado'); };
const CLIENTE = { codigo: 7, nome: 'Ana Souza', documento: '529.982.247-25', email: 'ana@exemplo.com.br', celular: '(47) 99999-1111', logradouro: 'Rua A', numero: '10', bairro: 'Centro', cidade: 'Joinville', estado: 'SC', cep: '89200-000' };
const TITULO = { origem: 'RECEBER', codigo: 101, empresa: 1, cliente: 7, documento: 'NF 10/1', valor: 150, tipo_recebimento: 2, impedimento: '' };
const TIPO = { codigo: 21, nome: 'BB Pay', pix: 'S', boleto: 'S', validade: 3, unidade: 'DIA', convenio: simulador.CONVENIO };
let sim;
let base;
let config;
let linkGravado;

const simular = async (rota, corpo) => (await global.fetch(`${base}/_simular/${rota}`, corpo ? { method: 'POST', body: JSON.stringify(corpo) } : {})).json();

beforeAll(async () => { sim = simulador.criar(); base = `http://127.0.0.1:${await sim.ouvir(0)}`; });
afterAll(() => sim.fechar());
beforeEach(() => {
	falso.limpar();
	comum._colunas.clear();
	bbpay._tokens.clear();
	linkGravado = { id: 1, slug: 'BB1', app: 'BBPAY', tipo_link: 'BBPAY', status: 'WAITING', origem: 'RECEBER', agrupamento: 'N', ct_receb_id: 101, empresa_id: 1, valor_link: 150, valor_cobrado: 150, convenio: simulador.CONVENIO, tipo_recebimento_id: 21, metodo: 'NENHUM' };
	config = {
		ID: 3, EMPRESA_ID: 1, ATIVO: 'S', URL_OAUTH: `${base}/oauth/token`, URL: `${base}/checkout/`, APPKEY: simulador.APP_KEY, CLIENTID: simulador.CLIENT_ID, CLIENTSECRET: simulador.CLIENT_SECRET,
		SCOPE: bbpay.ESCOPOS_OBRIGATORIOS.join(' '), CARTA_COBRANCA_ID: 0, CERTIFICADO_CIFRADO: cofre.cifrar(bbpay.CAMPO_CRT, 1, 'CRT'), CERTIFICADO_CHAVE_CIFRADA: cofre.cifrar(bbpay.CAMPO_KEY, 1, 'KEY'), CERTIFICADO_VALIDADE: '2099-01-01',
	};
	falso.quando(/FROM pub\.cad_clie/, () => [{ ...CLIENTE }]);
	falso.quando(/information_schema/, () => [{ q: 1 }]);
	falso.quando(/pri\.integracao_bbpay/, () => [{ ...config }]);
	falso.quando(/fin\.tip_rece WHERE BBPAY = 'S'/, () => [{ ...TIPO }]);
	falso.quando(/FROM fin\.ct_receb WHERE CODIGO IN/, (r) => r.codigos.map((codigo) => ({ codigo, valor: 150 })));
	falso.quando(/WHERE L\.ID = :id/, () => [{ ...linkGravado }]);
});
const inseridos = () => falso.gravados(/INSERT INTO fin\.ct_receb_linkpagamento /);

describe('corpo da criação', () => {
	const dados = { convenio: 5, valor: 10.5, descricao: 'MaestriaTech - NF 1', cliente: { documento: '529.982.247-25', celular: '(47) 3333-1111', email: 'a@b.com' }, endereco: { logradouro: 'Rua A', numero: '10', cep: '89200-000', estado: 'SC' }, formas: ['PIX', 'BOLETO'], validade: 3, unidade: 'DIA' };
	const agora = new Date(2026, 11, 30, 22, 0, 0);
	test('campos do desktop, com a validade do tipo e o telefone do cliente', () => {
		const c = bbpay.montarCorpo(dados, agora);
		expect(c.geral).toEqual({ numeroConvenio: 5, timestampLimiteSolicitacao: '2027-01-02T23:59:59Z', pagamentoUnico: true, valorSolicitacao: 10.5, codigoConciliacaoSolicitacao: 'cobrancas Openfinance', descricaoSolicitacao: 'MaestriaTech - NF 1', urlCallback: '' });
		expect(c.devedor).toMatchObject({ tipoDocumento: 1, numeroDocumento: '52998224725', cep: '89200000', endereco: 'Rua A,10', uf: 'SC', dddTelefone: 47, telefone: 33331111 });
		expect(c.vencimento).toEqual({ data: '2027-01-02', multaValorFixo: 0, jurosPercentual: 0, descontos: [] });
		expect(c.formasPagamento).toEqual([{ codigoTipoPagamento: 'PIX', quantidadeParcelas: 1 }, { codigoTipoPagamento: 'BILLET', quantidadeParcelas: 1 }]);
	});
	test('sem endereço não manda o devedor; sem telefone não inventa um', () => {
		expect(bbpay.montarCorpo({ ...dados, endereco: {} }, agora).devedor).toEqual({});
		expect(bbpay.montarCorpo({ ...dados, cliente: { documento: '11222333000181', celular: '99' } }, agora).devedor).toMatchObject({ tipoDocumento: 2 });
		expect(bbpay.montarCorpo({ ...dados, cliente: { documento: '1', celular: '' } }, agora).devedor).not.toHaveProperty('telefone');
	});
	test('validade em minutos: instante exato em UTC', () => {
		expect(bbpay.limite(30, 'MINUTO', new Date('2026-12-23T13:00:00Z')).timestamp).toBe('2026-12-23T13:30:00Z');
	});
	test('telefone com 55 e zero à esquerda', () => {
		expect(bbpay.telefone('+55 (47) 99999-1111')).toEqual({ ddd: 47, numero: 999991111 });
		expect(bbpay.telefone('(55) 99999-1111')).toEqual({ ddd: 55, numero: 999991111 });
		expect(bbpay.telefone('99999-1111')).toBeNull();
	});
});

test.each([[0, 'WAITING'], [1, 'SUCCESS'], [800, 'CANCELED'], [850, 'CANCELED'], [900, 'CANCELED'], [77, null], [undefined, null]])('situação %s = %s', (codigo, status) => {
	expect(bbpay.interpretar({ codigoEstadoSolicitacao: codigo }).status).toBe(status);
});

describe('gerar', () => {
	test('cria no banco e grava o link com o convênio e o tipo usados', async () => {
		const r = await gerar.gerar(TITULO, { forma: 'bbpay', juros: 10 }, { usuario: 4 });
		const { ultimo } = await simular('estado');
		expect(ultimo.geral).toMatchObject({ numeroConvenio: simulador.CONVENIO, valorSolicitacao: 160, descricaoSolicitacao: 'MaestriaTech - NF 10/1' });
		const [{ repl }] = inseridos();
		expect(repl).toMatchObject({ CT_RECEB_ID: 101, TIPO: 'BBPAY', APP: 'BBPAY', STATUS: 'WAITING', VALOR_LINK: 150, VALOR_JUROS: 10, VALOR_COBRADO: 160, NUMERO_CONVENIO: simulador.CONVENIO, TIPO_RECEBIMENTO_ID: 21, METODO: 'NENHUM', METODO_TP_RECE: 'PIX,BOLETO', USUARIO_ID: 4 });
		expect(repl.SLUG).toBe(`BB${repl.SOLICITACAO_ID}`);
		expect(repl.TEXTO_QRCODE).toMatch(/^000201/);
		expect(repl.LINHA_DIGITAVEL).toMatch(/^00190/);
		expect(r.logs[0]).toMatch(/BB PAY GERADO.*Valor: 160,00/);
	});
	test('uma forma só: fica gravada como método', async () => {
		await gerar.gerar(TITULO, { forma: 'bbpay', metodos: ['PIX'] }, {});
		expect(inseridos()[0].repl).toMatchObject({ METODO: 'PIX', LINHA_DIGITAVEL: null });
	});
	test('e-mail, celular e nascimento não são obrigatórios; e-mail errado é recusado', async () => {
		falso.quando(/FROM pub\.cad_clie/, () => [{ ...CLIENTE, email: '', celular: '' }]);
		await gerar.gerar(TITULO, { forma: 'bbpay' }, {});
		expect((await erroDe(gerar.gerar(TITULO, { forma: 'bbpay', cliente: { email: 'x' } }, {}))).detalhes.campos).toEqual(['email']);
	});
	test('vários títulos e orçamento são recusados', async () => {
		expect((await erroDe(gerar.gerar(TITULO, { forma: 'bbpay', agrupamento: { modo: 'baixa_direta', titulos: [101] } }, {}))).status).toBe(422);
		expect((await erroDe(gerar.gerar({ ...TITULO, origem: 'ORCAMENTO' }, { forma: 'bbpay' }, {}))).status).toBe(422);
		expect(inseridos()).toHaveLength(0);
	});
	test('token recusado é renovado uma vez; o válido é reaproveitado', async () => {
		await gerar.gerar(TITULO, { forma: 'bbpay' }, {});
		await gerar.gerar(TITULO, { forma: 'bbpay' }, {});
		const antes = (await simular('estado')).pedidosDeToken;
		await simular('token', {});
		await gerar.gerar(TITULO, { forma: 'bbpay' }, {});
		expect((await simular('estado')).pedidosDeToken).toBe(antes + 1);
		expect(inseridos()).toHaveLength(3);
	});
	test('erro do banco: motivo na mensagem, sem credencial, nada gravado', async () => {
		config.APPKEY = 'appkey-errada';
		const e = await erroDe(gerar.gerar(TITULO, { forma: 'bbpay' }, {}));
		expect(e).toMatchObject({ status: 502, message: 'O BB Pay respondeu 403: App Key inválida (código 403)' });
		config.CLIENTSECRET = 'segredo-errado'; config.APPKEY = simulador.APP_KEY;
		const t = await erroDe(gerar.gerar(TITULO, { forma: 'bbpay' }, {}));
		expect(t.message).toMatch(/recusou a autenticação.*Credenciais inválidas/);
		expect(t.message).not.toMatch(/segredo-errado|cliente-demo/);
		expect(inseridos()).toHaveLength(0);
	});
	test('gravação que falha: a mensagem traz a solicitação que ficou no banco', async () => {
		falso.quando(/FROM fin\.ct_receb WHERE CODIGO IN/, () => []);
		const console_ = jest.spyOn(console, 'error').mockImplementation(() => {});
		const e = await erroDe(gerar.gerar(TITULO, { forma: 'bbpay' }, {}));
		console_.mockRestore();
		expect(e.message).toMatch(/A solicitação \d+ foi criada no BB Pay, mas não foi gravada/);
	});
	test.each([
		['integração desligada', () => { config.ATIVO = 'N'; }, /não está ativo/],
		['sem certificado', () => { config.CERTIFICADO_CIFRADO = null; }, /certificado \(\.crt e \.key\)/],
		['certificado vencido', () => { config.CERTIFICADO_VALIDADE = '2020-01-01'; }, /venceu em/],
		['sem tipo marcado', () => falso.quando(/fin\.tip_rece WHERE BBPAY = 'S'/, () => []), /Nenhum tipo de recebimento/],
		['sem convênio', () => falso.quando(/fin\.tip_rece WHERE BBPAY = 'S'/, () => [{ ...TIPO, convenio: 0 }]), /sem o convênio/],
		['base sem as colunas', () => falso.quando(/information_schema/, () => [{ q: 0 }]), /4\.4\.9\.4/],
		['certificado de outra empresa', () => { config.CERTIFICADO_CIFRADO = cofre.cifrar(bbpay.CAMPO_CRT, 2, 'CRT'); }, /não pôde ser aberto/],
	])('%s', async (nome, preparar, motivo) => {
		preparar();
		const e = await erroDe(gerar.gerar(TITULO, { forma: 'bbpay' }, {}));
		expect(e.status).toBe(409);
		expect(e.message).toMatch(motivo);
	});
	test('a janela recebe as formas, a validade e o aviso de endereço', async () => {
		falso.quando(/FROM pub\.cad_clie/, () => [{ ...CLIENTE, logradouro: '' }]);
		expect((await gerar.contexto(TITULO)).bbpay).toMatchObject({ ativo: true, disponivel: true, validade: 3, sem_endereco: true, metodos: [{ codigo: 'PIX' }, { codigo: 'BOLETO' }] });
		expect((await gerar.contexto({ ...TITULO, origem: 'ORCAMENTO' })).bbpay.ativo).toBe(false);
	});
});

describe('situação', () => {
	async function criado() {
		await gerar.gerar(TITULO, { forma: 'bbpay' }, {});
		const { repl } = inseridos().pop();
		Object.assign(linkGravado, { slug: repl.SLUG, solicitacao_id: repl.SOLICITACAO_ID, texto_qrcode: repl.TEXTO_QRCODE, linha_digitavel: repl.LINHA_DIGITAVEL });
		return repl.SOLICITACAO_ID;
	}
	const atualizacoes = () => falso.gravados(/UPDATE fin\.ct_receb_linkpagamento/);
	test('paga: grava só no link consultado', async () => {
		const numero = await criado();
		expect(await efetivacao.atualizar(1)).toMatchObject({ status: 'WAITING', mudou: false, aviso: '' });
		expect(atualizacoes()).toHaveLength(0);
		await simular('pagar', { numero });
		expect(await efetivacao.atualizar(1)).toMatchObject({ status: 'SUCCESS', anterior: 'WAITING', mudou: true });
		expect(atualizacoes()[0].sql).toMatch(/SET STATUS = :STATUS WHERE ID = :id/);
	});
	test('situação desconhecida não muda o link e avisa', async () => {
		await simular('estado', { numero: await criado(), codigo: 555 });
		const r = await efetivacao.atualizar(1);
		expect(r).toMatchObject({ status: 'WAITING', mudou: false });
		expect(r.aviso).toMatch(/código 555/);
	});
	test('link do desktop (sem tipo, slug nem convênio) é consultado pelo número da solicitação', async () => {
		const numero = await criado();
		Object.assign(linkGravado, { slug: '0', app: '0', tipo_link: 'NENHUM', convenio: 0, tipo_recebimento_id: 0 });
		falso.quando(/T\.BBPAY_CONVENIO AS convenio/, () => [{ convenio: simulador.CONVENIO }]);
		await simular('estado', { numero, codigo: 800 });
		expect(await efetivacao.atualizar(1)).toMatchObject({ status: 'CANCELED', slug: `BB${numero}` });
	});
	test('exclusão: paga agora impede', async () => {
		await simular('pagar', { numero: await criado() });
		expect((await erroDe(exclusao.conferirAntesDeExcluir(await comum.lerLink(null, 1)))).message).toMatch(/identificado agora/);
	});
});

test('serviço do link: PIX Sicredi, BB Pay (web e desktop) e MaestriaTech Pagamentos', () => {
	expect(comum.servicoDoLink({ app: 'SICREDI', tipo_link: 'SICREDI' })).toBe('pix');
	expect(comum.servicoDoLink({ app: 'BBPAY', tipo_link: 'BBPAY', slug: 'BB1' })).toBe('bbpay');
	expect(comum.servicoDoLink({ app: '0', slug: '0', tipo_link: 'NENHUM', solicitacao_id: 9 })).toBe('bbpay');
	expect(comum.servicoDoLink({ app: 'loja', slug: 'abc', tipo_link: 'NENHUM', solicitacao_id: 9 })).toBe('gateway');
	expect(catalogo.TIPO).toMatch(/'bbpay'/);
});

describe('baixa', () => {
	const tit = { codigo: 101, filial: 1, documento: 'NF', cliente: 7, valor: 150, valor_pago: 0, data_pagamento: null, juros: 0, desconto: 0, tipo_recebimento: 21, movimento_conta: 'S', conta: 9 };
	beforeEach(() => {
		falso.quando(/FROM fin\.ct_receb R/, () => [{ ...tit }]);
		falso.quando(/SELECT CODIGO AS tipo FROM fin\.tip_rece WHERE CODIGO = :c/, (r) => [{ tipo: r.c }]);
	});
	test('usa a conta do cartão "BB Pay" do tipo; sem ela, a do tipo', async () => {
		falso.quando(/BBPAY_CONTA_PIXBOLETO/, () => [{ conta: 4 }]);
		const link = { id: 1, bbpay: true, tipo_recebimento_id: 21, metodo: 'NENHUM' };
		expect(await baixaLink.baixarTitulo('T', { codigo: 101, link, codBaixa: 1 })).toMatchObject({ destino: 'conta', conta: 4 });
		falso.quando(/BBPAY_CONTA_PIXBOLETO/, () => [{ conta: 0 }]);
		expect(await baixaLink.baixarTitulo('T', { codigo: 101, link, codBaixa: 1 })).toMatchObject({ conta: 9 });
	});
});

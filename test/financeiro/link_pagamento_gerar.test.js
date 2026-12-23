/*
 * Geração do link de pagamento (services/financeiro/link_pagamento/{calculo,gerar,gateway}.js), sem banco e sem rede:
 * contas do título, do desmembramento e da baixa direta, corpo mandado ao XKEY Pagamentos, regras de link aguardando,
 * gravação do link/agrupamento e o PIX Sicredi. Rodar: npx jest test/financeiro/link_pagamento_gerar
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => ({ toString: () => mockFin }), PRI: () => 'pri', PUB: () => 'pub', agora: () => ({ data: '2026-12-23', hora: '10:00:00' }),
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir, emTransacao: (t, rotina) => rotina(t || 'T'), __falso: falso,
	};
});
let mockFin = 'fin';
const mockTravas = [];
jest.mock('../../databases/sq_principal', () => ({
	transaction: async () => ({ commit: async () => {} }),
	query: async (sql) => { mockTravas.push(/GET_LOCK/.test(sql) ? 'pegou' : 'soltou'); return [{ ok: 1 }]; },
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste' }));
jest.mock('node-fetch', () => jest.fn());
const mockCriarPix = jest.fn();
jest.mock('../../services/vendas/pdv/pix/bancos', () => ({ ...jest.requireActual('../../services/vendas/pdv/pix/bancos'), criarCliente: () => ({ criar: mockCriarPix }) }));

const fetch = require('node-fetch');
const b = require('../../services/financeiro/baixa/banco');
const calculo = require('../../services/financeiro/link_pagamento/calculo');
const gateway = require('../../services/financeiro/link_pagamento/gateway');
const gerar = require('../../services/financeiro/link_pagamento/gerar');
const pix = require('../../services/financeiro/link_pagamento/pix_sicredi');
const comum = require('../../services/financeiro/link_pagamento/comum');
const bancos = jest.requireActual('../../services/vendas/pdv/pix/bancos');

const falso = b.__falso;
const resposta = (corpo, status = 200) => ({ ok: status < 300, status, text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) });
const erroDe = async (p) => { try { await p; } catch (e) { return e; } throw new Error('deveria ter falhado'); };

const CLIENTE = { codigo: 7, nome: 'Ana Souza', documento: '529.982.247-25', email: 'ana@exemplo.com.br', celular: '(47) 99999-1111', nascimento: '1990-05-10', logradouro: 'Rua A', numero: '10', complemento: '', bairro: 'Centro', cidade: 'Joinville', estado: 'SC', cep: '89200-000' };
const TIPO = { codigo: 5, nome: 'Link', pix: 'S', boleto: 'N', debito: 'N', credito: 'S', parcelas: 6, validade: 3, unidade: 'DIA' };
const TITULO = { origem: 'RECEBER', codigo: 101, empresa: 1, cliente: 7, documento: 'NF 10/1', valor: 150, tipo_recebimento: 2, impedimento: '' };

beforeEach(() => {
	falso.limpar();
	comum._colunas.clear();
	mockTravas.length = 0;
	fetch.mockReset();
	mockCriarPix.mockReset();
	falso.quando(/FROM pub\.cad_clie/, () => [{ ...CLIENTE }]);
	falso.quando(/integracao_increazy/, () => [{ id: 1, empresa: 1, url: 'https://gw.teste/', token: 'TK', hash: 'HS', ativo: 'S', carta: 0, tipo_orcamento: 5 }]);
	falso.quando(/fin\.tip_rece WHERE (INCREAZY = 'S'|CODIGO = :c)/, () => [{ ...TIPO }]);
	falso.quando(/information_schema/, () => [{ q: 1 }]);
	falso.quando(/FROM fin\.ct_receb WHERE CODIGO IN/, (r) => r.codigos.map((codigo) => ({ codigo, valor: 150 })));
	falso.quando(/WHERE L\.ID = :id/, (r) => [{ id: r.id, slug: 'abc123', app: 'loja', status: 'WAITING', origem: 'RECEBER', agrupamento: 'N', url: 'https://pag.teste/abc123', valor_link: 150, valor_cobrado: 150 }]);
	fetch.mockResolvedValue(resposta({ slug: 'abc123', id: 9, cart_id: 8, app: 'loja', status: 'waiting', url: 'https://pag.teste/abc123', created_at: '2026-12-23T10:00:00.000Z', extra: { name: 'NF 10/1' } }));
});

describe('contas do título avulso', () => {
	test('total = título + juros - desconto', () => {
		expect(calculo.valores({ titulo: 100, juros: 5.25, desconto: 1.1 })).toEqual({ valor_link: 100, juros: 5.25, desconto: 1.1, valor_cobrado: 104.15 });
	});
	test('total digitado: a diferença vira juros ou desconto; igual à conta, mantém os dois', () => {
		expect(calculo.valores({ titulo: 100, total: 110 })).toMatchObject({ juros: 10, desconto: 0, valor_cobrado: 110 });
		expect(calculo.valores({ titulo: 100, total: '90.55' })).toMatchObject({ juros: 0, desconto: 9.45, valor_cobrado: 90.55 });
		expect(calculo.valores({ titulo: 100, juros: 5, desconto: 2, total: 103 })).toMatchObject({ juros: 5, desconto: 2, valor_cobrado: 103 });
	});
	test('desconto que zera o título, total zero e negativos são recusados', () => {
		expect(() => calculo.valores({ titulo: 100, desconto: 100 })).toThrow(/desconto não pode/);
		expect(() => calculo.valores({ titulo: 100, total: 0 })).toThrow(/maior que zero/);
		expect(() => calculo.valores({ titulo: 100, juros: -1 })).toThrow(/negativo/);
	});
});

describe('desmembramento', () => {
	const base = { titulos: [{ valor: 100 }, { valor: 200 }], documento: 'DOC', hoje: '2026-12-23' };
	test('parcela do link hoje e restante com o centavo na última, em dia útil', () => {
		const r = calculo.desmembrar({ ...base, valorLink: 200, parcelas: 3, dias: 30, intervalo: 30 });
		expect(r.parcelas.map((p) => [p.documento, p.tipo, p.valor])).toEqual([['DOC/1', 'LINK', 200], ['DOC/2', 'RESTANTE', 33.33], ['DOC/3', 'RESTANTE', 33.33], ['DOC/4', 'RESTANTE', 33.34]]);
		// 22/01 é sexta; 21/02 é domingo e vai para segunda; 23/03 é terça
		expect(r.parcelas.map((p) => p.vencimento)).toEqual(['2026-12-23', '2027-01-22', '2027-02-22', '2027-03-23']);
		expect(r.parcelas[1].competencia).toBe('01/2027');
		expect(r).toMatchObject({ total: 300, valor_link: 200, valor_cobrado: 200, total_novos: 300 });
	});
	test('juros e desconto só no restante, sem perder centavo', () => {
		const r = calculo.desmembrar({ ...base, valorLink: 100, parcelas: 3, juros: 10, desconto: 0.01 });
		const resto = r.parcelas.slice(1);
		const soma = (c) => calculo.reais(resto.reduce((s, p) => s + calculo.cent(p[c]), 0));
		expect(r.parcelas[0]).toMatchObject({ juros: 0, desconto: 0, valor: 100 });
		expect([soma('nominal'), soma('juros'), soma('desconto'), soma('valor')]).toEqual([200, 10, 0.01, 209.99]);
	});
	test('vencimento escolhido na tela é levado ao próximo dia útil; anterior a hoje é recusado', () => {
		expect(calculo.desmembrar({ ...base, valorLink: 100, vencimentos: ['2027-01-02'] }).parcelas[1].vencimento).toBe('2027-01-04');
		expect(() => calculo.desmembrar({ ...base, valorLink: 100, vencimentos: ['2026-12-01'] })).toThrow(/anterior a hoje/);
		expect(() => calculo.desmembrar({ ...base, valorLink: 100, vencimentos: ['2027-02-30'] })).toThrow(/inválido/);
	});
	test('recusas: acima do total, juros sem restante, parcela sem valor, quantidade inválida', () => {
		expect(() => calculo.desmembrar({ ...base, valorLink: 300.01 })).toThrow(/maior que o total/);
		expect(() => calculo.desmembrar({ ...base, valorLink: 300, juros: 1 })).toThrow(/Sem valor restante/);
		expect(() => calculo.desmembrar({ ...base, valorLink: 299, desconto: 1 })).toThrow(/ficou sem valor/);
		expect(() => calculo.desmembrar({ ...base, valorLink: 100, parcelas: 0 })).toThrow(/parcelas/);
		expect(() => calculo.desmembrar({ ...base, valorLink: 100, parcelas: 1.5 })).toThrow(/parcelas/);
	});
	test('documento longo é cortado para caber com a parcela', () => {
		const r = calculo.desmembrar({ ...base, documento: 'X'.repeat(50), valorLink: 100, parcelas: 1 });
		expect(r.parcelas[1].documento).toBe(`${'X'.repeat(44)}/2`);
	});
});

describe('baixa direta', () => {
	const titulos = [{ valor: 100 }, { valor: 50 }];
	test('juros e desconto sugeridos pela diferença', () => {
		expect(calculo.baixaDireta({ titulos, valorCobrado: 160 })).toMatchObject({ valor_link: 150, valor_cobrado: 160, juros: 10, desconto: 0, confere: true, parcelas: [] });
		expect(calculo.baixaDireta({ titulos })).toMatchObject({ valor_cobrado: 150, confere: true });
	});
	test('valores informados que não batem pedem confirmação', () => {
		expect(calculo.baixaDireta({ titulos, valorCobrado: 160, juros: 5 })).toMatchObject({ confere: false, valor_esperado: 155 });
	});
});

describe('corpo do MaestriaTech Pagamentos', () => {
	const dados = { documento: 'NF 1', valor: 10.5, cliente: { nome: 'A', documento: '1', email: 'e', celular: 'c', nascimento: '1990-01-01', pessoa_fisica: true }, endereco: {}, metodos: ['PIX', 'BOLETO', 'DEBITO', 'CREDITO'], parcelas: 3, validade: 2, unidade: 'DIA' };
	test('igual ao desktop: preço e frete com o valor, formas e validade em dias', () => {
		const c = gateway.montarCorpo(dados);
		expect(c.products).toEqual([{ name: 'NF 1', id: '1', sku: '1', price: 10.5, image: '', quantity: 1 }]);
		expect(c.options).toMatchObject({ is_unique: 1, methods: ['pix', 'billet', 'debitcard', 'creditcard'], installments: 3, has_delivery: 1, expires_days: 2, expires_minutes: 0, freight_label: 'MaestriaTech PAGAMENTOS', freight_value: 10.5 });
		expect(c.address).toEqual({});
		expect(c.customer).not.toHaveProperty('social');
	});
	test('pessoa jurídica leva a razão social; validade em minutos', () => {
		const c = gateway.montarCorpo({ ...dados, unidade: 'MINUTO', cliente: { ...dados.cliente, pessoa_fisica: false }, endereco: { logradouro: 'Rua A', estado: 'SC' } });
		expect(c.customer.social).toBe('A');
		expect(c.options).toMatchObject({ expires_days: 0, expires_minutes: 2 });
		expect(c.address).toMatchObject({ street: 'Rua A', uf: 'SC', state: 'SC' });
	});
	test('mensagem de erro do serviço, inclusive com "memsagem"', () => {
		expect(gateway.motivoDoErro({ codigo: 12, memsagem: 'CPF inválido' })).toBe(': CPF inválido (código 12)');
		expect(gateway.motivoDoErro(null, '<h1>Bad   Gateway</h1>')).toBe(': Bad Gateway');
	});
});

describe('integração por empresa', () => {
	test('empresa sem configuração não usa a de outra', async () => {
		await gateway.parametros(2);
		const [sql, repl] = b.consultar.mock.calls[b.consultar.mock.calls.length - 1];
		expect(sql).toMatch(/WHERE EMPRESA_ID = :empresa/);
		expect(repl).toEqual({ empresa: 2 });
		expect(await gateway.parametros(2)).toBeNull();
	});
});

describe('gerar no MaestriaTech Pagamentos', () => {
	test('título avulso: manda o token, grava o link com os valores e solta a trava', async () => {
		const r = await gerar.gerar(TITULO, { forma: 'gateway', juros: 10, metodos: ['CREDITO'], parcelas_cartao: 3 }, { usuario: 4 });
		const [url, opcoes] = fetch.mock.calls[0];
		expect(url).toBe('https://gw.teste/exec/invoice/create');
		expect(opcoes.headers['api-key']).toBe('TK');
		expect(JSON.parse(opcoes.body).options).toMatchObject({ methods: ['creditcard'], installments: 3, freight_value: 160 });
		const [g] = falso.gravados(/INSERT INTO fin\.ct_receb_linkpagamento /);
		expect(g.repl).toMatchObject({ CT_RECEB_ID: 101, SLUG: 'abc123', STATUS: 'WAITING', ORIGEM: 'RECEBER', ORCAMENTO_ID: null, VALOR_LINK: 150, VALOR_JUROS: 10, VALOR_DESCONTO: 0, VALOR_COBRADO: 160, INSTALLMENTS: 3, METODO_TP_RECE: 'PIX,CREDITO', PARCELAS: 6, USUARIO_ID: 4, CREATED_AT: '2026-12-23 10:00:00' });
		expect(g.repl).not.toHaveProperty('AGRUPAMENTO');
		expect(mockTravas).toEqual(['pegou', 'soltou']);
		expect(r.logs[0]).toBe('LINK DE PAGAMENTO GERADO (CONTAS A RECEBER) - Documento: NF 10/1; Cliente: Ana Souza; Valor: 160,00; Slug: abc123');
	});
	test('orçamento: código negativo até efetivar e só o total', async () => {
		await gerar.gerar({ ...TITULO, origem: 'ORCAMENTO', codigo: 55, documento: 'ORCAMENTO 55' }, { valor: 80, juros: 9 }, {});
		const [g] = falso.gravados(/INSERT INTO fin\.ct_receb_linkpagamento /);
		expect(g.repl).toMatchObject({ CT_RECEB_ID: -55, ORIGEM: 'ORCAMENTO', ORCAMENTO_ID: 55, VALOR_LINK: 80, VALOR_COBRADO: 80, VALOR_JUROS: 0 });
	});
	test('sem data de nascimento pede o dado, sem chamar o serviço; a digitada vale', async () => {
		falso.quando(/FROM pub\.cad_clie/, () => [{ ...CLIENTE, nascimento: '1899-12-30' }]);
		const e = await erroDe(gerar.gerar(TITULO, {}, {}));
		expect(e).toMatchObject({ status: 422, detalhes: { campos: ['nascimento'] } });
		expect(fetch).not.toHaveBeenCalled();
		await gerar.gerar(TITULO, { cliente: { nascimento: '1980-02-01' } }, {});
		expect(JSON.parse(fetch.mock.calls[0][1].body).customer.dob).toBe('1980-02-01');
	});
	test('forma fora do tipo de recebimento, nenhuma forma e parcelas demais são recusadas', async () => {
		expect((await erroDe(gerar.gerar(TITULO, { metodos: ['BOLETO'] }, {}))).message).toMatch(/Boleto: forma não liberada/);
		expect((await erroDe(gerar.gerar(TITULO, { metodos: [] }, {}))).message).toMatch(/ao menos uma forma/);
		expect((await erroDe(gerar.gerar(TITULO, { parcelas_cartao: 7 }, {}))).message).toMatch(/de 1 a 6/);
		expect(fetch).not.toHaveBeenCalled();
	});
	test('título com link aguardando: confere no serviço e, se continua valendo, não gera outro', async () => {
		falso.quando(/L\.CT_RECEB_ID IN \(:lista\)/, () => [{ titulo: 101, id: 3, slug: 'velho', status: 'WAITING', agrupamento: 'N' }]);
		fetch.mockResolvedValue(resposta({ items: [{ slug: 'abc123', status: 'waiting' }] }));
		const e = await erroDe(gerar.gerar(TITULO, {}, {}));
		expect(e.status).toBe(409);
		expect(e.message).toMatch(/já está aguardando a confirmação de outro link de pagamento \(velho\)/);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0][0]).toMatch(/admin\/invoices$/);
	});
	test('link anterior vencido no serviço: cancela o antigo e gera o novo', async () => {
		let preso = true;
		falso.quando(/L\.CT_RECEB_ID IN \(:lista\)/, () => (preso ? [{ titulo: 101, id: 3, slug: 'velho', status: 'WAITING', agrupamento: 'N' }] : []));
		fetch.mockImplementation(async (url) => {
			if (/admin\/invoices/.test(url)) { preso = false; return resposta({ items: [{ slug: 'abc123', status: 'canceled' }] }); }
			return resposta({ slug: 'novo', id: 1, url: 'https://pag.teste/novo', app: 'loja' });
		});
		await gerar.gerar(TITULO, {}, {});
		expect(falso.gravados(/INSERT INTO fin\.ct_receb_linkpagamento /)).toHaveLength(1);
	});
	test('gravação que falha: a mensagem traz o link que ficou criado no serviço', async () => {
		let lidas = 0;
		falso.quando(/FROM fin\.ct_receb WHERE CODIGO IN/, () => { lidas++; return []; });
		const erroConsole = jest.spyOn(console, 'error').mockImplementation(() => {});
		const e = await erroDe(gerar.gerar(TITULO, {}, {}));
		erroConsole.mockRestore();
		expect(lidas).toBe(1);
		expect(e.message).toMatch(/abc123 foi criado no XKEY Pagamentos, mas não foi gravado no SAX: Um dos títulos foi recebido/);
		expect(e.detalhes).toEqual({ slug: 'abc123', url: 'https://pag.teste/abc123' });
		expect(falso.gravados(/INSERT/)).toHaveLength(0);
	});
	test('serviço recusa: 502 com o motivo e nada gravado', async () => {
		fetch.mockResolvedValue(resposta({ codigo: 3, mensagem: 'E-mail inválido' }, 422));
		const e = await erroDe(gerar.gerar(TITULO, {}, {}));
		expect(e).toMatchObject({ status: 502 });
		expect(e.message).toMatch(/E-mail inválido/);
		expect(falso.gravados(/INSERT/)).toHaveLength(0);
	});
	test('título que não aceita link', async () => {
		expect(await erroDe(gerar.gerar({ ...TITULO, impedimento: 'O título já foi recebido.' }, {}, {}))).toMatchObject({ status: 409, message: 'O título já foi recebido.' });
	});
});

describe('vários títulos no mesmo link', () => {
	const linhas = [{ codigo: 101, documento: 'A', parcela: 1, valor: 100, vencimento: '2026-12-01' }, { codigo: 102, documento: 'B', parcela: 1, valor: 50, vencimento: '2026-12-10' }];
	beforeEach(() => falso.quando(/WHERE R\.CLIENTE = :cliente/, (r) => linhas.filter((l) => r.codigos.includes(l.codigo) || r.codigos[0] === 0)));
	test('baixa direta grava os títulos e nenhuma parcela', async () => {
		await gerar.gerar(TITULO, { agrupamento: { modo: 'baixa_direta', titulos: [101, 102], valor_cobrado: 160 } }, {});
		const [g] = falso.gravados(/INSERT INTO fin\.ct_receb_linkpagamento /);
		expect(g.repl).toMatchObject({ AGRUPAMENTO: 'S', STATUS_AGRUPAMENTO: 'PENDENTE', VALOR_LINK: 150, VALOR_COBRADO: 160, VALOR_JUROS: 10, DIAS_PRIMEIRO_VENCIMENTO: 0 });
		expect(falso.gravados(/_titulo /).map((x) => [x.repl.CT_RECEB_ID, x.repl.VALOR_ORIGINAL])).toEqual([[101, 100], [102, 50]]);
		expect(falso.gravados(/_parcela /)).toHaveLength(0);
		expect(JSON.parse(fetch.mock.calls[0][1].body).options.name).toBe('AGRUPAMENTO: A, B');
	});
	test('desmembramento grava a parcela do link e as do restante', async () => {
		await gerar.gerar(TITULO, { agrupamento: { modo: 'desmembrar', titulos: [101, 102], valor_link: 100, parcelas: 2 } }, {});
		expect(falso.gravados(/_parcela /).map((x) => [x.repl.TIPO, x.repl.PARCELA, x.repl.DOCUMENTO, x.repl.VALOR])).toEqual([['LINK', 1, 'A/1', 100], ['RESTANTE', 2, 'A/2', 25], ['RESTANTE', 3, 'A/3', 25]]);
	});
	test('diferença sem confirmar: 409 pedindo a confirmação; confirmada, gera', async () => {
		const agrupamento = { modo: 'baixa_direta', titulos: [101, 102], valor_cobrado: 160, juros: 0, desconto: 0 };
		expect(await erroDe(gerar.gerar(TITULO, { agrupamento }, {}))).toMatchObject({ status: 409, detalhes: { confirmar: 'diferenca' } });
		await gerar.gerar(TITULO, { agrupamento, confirmar_diferenca: true }, {});
		expect(falso.gravados(/INSERT INTO fin\.ct_receb_linkpagamento /)).toHaveLength(1);
	});
	test('título de outro cliente, título principal de fora e título já preso são recusados', async () => {
		expect((await erroDe(gerar.configurar(TITULO, { modo: 'baixa_direta', titulos: [101, 999] }))).message).toMatch(/999 não podem entrar/);
		expect((await erroDe(gerar.configurar(TITULO, { modo: 'baixa_direta', titulos: [102] }))).message).toMatch(/precisa estar entre os escolhidos/);
		falso.quando(/ct_receb_linkpagamento_titulo X/, () => [{ titulo: 102, id: 4, slug: 'outro', status: 'WAITING', agrupamento: 'S' }]);
		expect((await erroDe(gerar.configurar(TITULO, { modo: 'baixa_direta', titulos: [101, 102] }))).message).toMatch(/O título 102 já está aguardando.*outro/);
	});
	test('título que o usuário não vê em Recebimentos não entra', async () => {
		expect((await erroDe(gerar.configurar(TITULO, { modo: 'baixa_direta', titulos: [101, 102] }, { visivel: (t) => t.codigo !== 102 }))).message).toMatch(/102 não podem entrar/);
	});
});

describe('PIX Sicredi', () => {
	beforeEach(() => {
		falso.quando(/PIX_SICREDI_ATIVO = 'S'/, () => [{ codigo: 6, nome: 'PIX', chave: 'chave@pix', recebedor: 'LOJA', cidade: 'JOINVILLE', expiracao: 600 }]);
		jest.spyOn(pix, 'configuracao').mockResolvedValue({ ok: true, homologacao: true, clientId: 'c', clientSecret: 's', cert: 'x', key: 'y' });
		mockCriarPix.mockImplementation(async (txid) => ({ txid, status: 'ATIVA', location: 'pix.teste/v2/1', copiaCola: '00020126COPIA' }));
	});
	afterEach(() => jest.restoreAllMocks());
	test('cria a cobrança com o devedor e grava cobrança e link', async () => {
		await gerar.gerar(TITULO, { forma: 'pix' }, { usuario: 4 });
		const [txid, dados] = mockCriarPix.mock.calls[0];
		expect(txid).toMatch(/^[A-Za-z0-9]{32}$/);
		expect(dados).toMatchObject({ valor: 150, expiracao: 600, chave: 'chave@pix', solicitacao: 'Titulo 101', devedor: { documento: CLIENTE.documento, nome: 'Ana Souza' } });
		const [cob] = falso.gravados(/INSERT INTO fin\.conta_receber_pix/);
		expect(cob.repl).toMatchObject({ CONTA_RECEBER_ID: 101, PIX_ORIGEM: 'RECEBER', PIX_STATUS: 'ATIVA', PIX_VALOR: 150, PIX_TIPO_RECEBIMENTO_ID: 6, EMV: '00020126COPIA', PIX_DEVEDOR_DOCUMENTO: '52998224725' });
		const [link] = falso.gravados(/INSERT INTO fin\.ct_receb_linkpagamento /);
		expect(link.repl).toMatchObject({ APP: 'SICREDI', TIPO: 'SICREDI', METODO: 'PIX', PIX_ID: 1000, SLUG: 'PIX0000001000', TEXTO_QRCODE: '00020126COPIA', VALOR_COBRADO: 150 });
		expect(fetch).not.toHaveBeenCalled();
	});
	test('não exige e-mail, celular nem nascimento', async () => {
		falso.quando(/FROM pub\.cad_clie/, () => [{ ...CLIENTE, email: '', celular: '', nascimento: null }]);
		await gerar.gerar(TITULO, { forma: 'pix' }, {});
		expect(mockCriarPix).toHaveBeenCalled();
	});
	test('cobrança ativa ou paga e não baixada impede outra', async () => {
		falso.quando(/FROM fin\.conta_receber_pix WHERE PIX_TIPO/, () => [{ id: 3, status: 'ATIVA', titulo: 101 }]);
		expect((await erroDe(gerar.gerar(TITULO, { forma: 'pix' }, {}))).message).toMatch(/já possui um PIX ativo/);
		falso.quando(/FROM fin\.conta_receber_pix WHERE PIX_TIPO/, () => [{ id: 3, status: 'CONCLUIDA', titulo: 101 }]);
		expect((await erroDe(gerar.gerar(TITULO, { forma: 'pix' }, {}))).message).toMatch(/PIX pago/);
		expect(mockCriarPix).not.toHaveBeenCalled();
	});
	test('sem certificado, a janela explica o motivo', async () => {
		pix.configuracao.mockResolvedValue({ ok: false, motivo: 'O certificado não está no servidor.' });
		const c = await gerar.contexto(TITULO);
		expect(c.pix).toMatchObject({ ativo: true, disponivel: false, motivo: 'O certificado não está no servidor.' });
		expect(c.gateway).toMatchObject({ disponivel: true, parcelas: 6, metodos: [{ codigo: 'PIX', nome: 'PIX' }, { codigo: 'CREDITO', nome: 'Cartão de crédito' }] });
	});
	test('devedor só com documento completo', () => {
		expect(bancos.devedorValido({ documento: '529.982.247-25', nome: 'Ana' })).toEqual({ cpf: '52998224725', nome: 'Ana' });
		expect(bancos.devedorValido({ documento: '11.222.333/0001-81', nome: 'Loja' })).toEqual({ cnpj: '11222333000181', nome: 'Loja' });
		expect(bancos.devedorValido({ documento: '123', nome: 'Ana' })).toBeNull();
	});
});

describe('PAGAMENTO_JSON', () => {
	const link = { id: 1, slug: 's', app: 'a', empresa_id: 1, status: 'WAITING', metodo: 'NENHUM' };
	const pago = { items: [{ slug: 's', status: 'success', payments: [{ status: 'success', method: 'pix', details: {} }] }] };
	test.each([[0, false], [1, true]])('base com a coluna = %s', async (q, grava) => {
		falso.quando(/information_schema/, () => [{ q }]);
		fetch.mockResolvedValue(resposta(pago));
		expect(await gateway.consultar(link)).toMatchObject({ status: 'SUCCESS', mudou: true });
		expect(/PAGAMENTO_JSON/.test(falso.gravados(/UPDATE/)[0].sql)).toBe(grava);
	});
});

test('conferência de coluna: o nome do banco vai sem as crases', async () => {
	mockFin = '`demo_financeiro`';
	try {
		falso.quando(/information_schema/, (r) => [{ q: r.banco === 'demo_financeiro' ? 1 : 0 }]);
		expect(await comum.temColuna('conta_receber_pix', 'PIX_TIPO')).toBe(true);
	} finally { mockFin = 'fin'; }
});

test('QR Code sai como imagem PNG', async () => {
	expect(await gerar.qrCode('https://pag.teste/abc')).toMatch(/^data:image\/png;base64,iVBOR/);
	expect(await gerar.qrCode('')).toBe('');
});

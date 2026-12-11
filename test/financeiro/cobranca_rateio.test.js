/*
 * Rateio de crédito no banco (chamado 52427): services/financeiro/cobranca_bancaria/rateio.js, o rateioCreditos da API
 * v3 do Sicoob (bancos/sicoob.js) e o segmento Y-50 do CNAB 240 (bancos/sicoob_cnab240.js). Só dados fictícios; o
 * acesso ao banco de dados é simulado (jest.mock do serviço de baixa).
 * Rodar: npx jest test/financeiro/cobranca_rateio
 */
const mockConsultas = [];
const mockGravacoes = [];
let mockRespostas = [];
jest.mock('../../services/financeiro/baixa/banco', () => ({
	FIN: () => 'x_financeiro', PUB: () => 'x_publico', PRI: () => 'x_principal',
	consultar: jest.fn(async (sql, params) => { mockConsultas.push({ sql, params }); const r = mockRespostas.shift(); return typeof r === 'function' ? r(sql, params) : (r || []); }),
	executar: jest.fn(async (sql, params) => { mockGravacoes.push({ sql, params }); return 1; }),
	inserir: jest.fn(async (sql, params) => { mockGravacoes.push({ sql, params }); return mockGravacoes.length; }),
	comTravaCodBaixa: (fn) => fn(),
	moeda: (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
	r2: (v) => Math.round(Number(v) * 100) / 100,
}));

const rateio = require('../../services/financeiro/cobranca_bancaria/rateio');
const sicoob = require('../../services/financeiro/cobranca_bancaria/bancos/sicoob');
const cnab = require('../../services/financeiro/cobranca_bancaria/bancos/sicoob_cnab240');

const pos = (l, ini, fim) => l.slice(ini - 1, fim);
const linhasDe = (conteudo) => conteudo.split('\r\n').slice(0, -1);

const FORNECEDOR = (x = {}) => ({
	CODIGO: 12, RAZAO_SOCIAL: 'Representações Fictícias Ltda', NOME_FANTASIA: 'Repres Fictícia', CNPJ: '04.252.011/0001-10', BANCO: '341-7',
	AGENCIA: '3344', CONTA: '38.356-1', NOME_TITULAR_CONTA: '', ATIVO: 'S', PLANO: 45, CENTRO: 3, TIPO_PAGAMENTO: 7, PROJETO_DO_TITULO: 'N', PROJETO: 0, ATIVIDADE: 0,
	...x,
});
const CONV = {
	id: 1, tipo: 20, filial: 1, banco: '756', rateio: 'S', numero_cliente: '19836', modalidade: 1, conta_corrente: '18376',
	conta: { codigo: 9, agencia: '4340', numero: '000001837-6' }, layout_arquivo: '081', layout_lote: '040', arquivo_teste: 'N',
};
const EMPRESA = { nome: 'Empresa Fictícia de Testes Ltda', cnpj: '11222333000181' };

beforeEach(() => { mockConsultas.length = 0; mockGravacoes.length = 0; mockRespostas = []; });

describe('Rateio: dados bancários do cadastro', () => {
	test('agência com e sem DV; conta com ponto, traço e DV X; só dígitos', () => {
		expect(rateio.agencia('0718')).toEqual({ numero: '0718', dv: '' });
		expect(rateio.agencia('3512-2')).toEqual({ numero: '3512', dv: '2' });
		expect(rateio.conta('20.623-7')).toEqual({ numero: '20623', dv: '7' });
		expect(rateio.conta('832139359-x')).toEqual({ numero: '832139359', dv: 'X' });
		expect(rateio.conta('950001')).toEqual({ numero: '95000', dv: '1' });
	});
});

describe('Rateio: configuração do tipo de recebimento', () => {
	const perfil = sicoob;
	test('desligado não confere nada', async () => {
		expect(await rateio.conferir(null, { perfil, ativo: 'N', lista: [] })).toEqual([]);
	});

	test('banco sem rateio, lista vazia, mais de 5, repetido, percentual fora e soma de 100%', async () => {
		const cresol = { nome: 'Cresol', capacidades: {} };
		expect((await rateio.conferir(null, { perfil: cresol, ativo: 'S', lista: [] })).join(' ')).toMatch(/Cresol não tem rateio.*ao menos um fornecedor/);
		const seis = [1, 2, 3, 4, 5, 6].map((f) => ({ fornecedor: f, percentual: 1 }));
		expect((await rateio.conferir(null, { perfil, ativo: 'S', lista: seis })).join(' ')).toMatch(/até 5 fornecedores/);
		const erros = await rateio.conferir(null, { perfil, ativo: 'S', lista: [{ fornecedor: 1, percentual: 60 }, { fornecedor: 1, percentual: 40 }, { fornecedor: 2, percentual: 0 }] });
		expect(erros.join(' ')).toMatch(/repetido/);
		expect(erros.join(' ')).toMatch(/fornecedor 2 deve ser maior que 0/);
		expect(erros.join(' ')).toMatch(/soma dos fornecedores \(100%\) precisa ficar abaixo de 100%/);
	});

	test('fornecedor sem conta, inativo ou sem plano do split: lista o que falta', async () => {
		mockRespostas = [[FORNECEDOR({ CONTA: '', ATIVO: 'N', PLANO: 0, CNPJ: '' })]];
		const erros = await rateio.conferir(null, { perfil, ativo: 'S', lista: [{ fornecedor: 12, percentual: 10 }] });
		expect(erros).toEqual([
			'O fornecedor 12 - Repres Fictícia está inativo.',
			'Fornecedor 12 - Repres Fictícia: informe conta com o dígito, CPF/CNPJ, plano financeiro do split no cadastro do fornecedor (Dados bancários e Split).',
		]);
	});

	test('configuração válida e gravação só das linhas com fornecedor', async () => {
		mockRespostas = [[FORNECEDOR()]];
		expect(await rateio.conferir(null, { perfil, ativo: 'S', lista: [{ fornecedor: 12, percentual: 12.5 }] })).toEqual([]);
		await rateio.gravar(null, 20, [{ fornecedor: 12, percentual: 12.5 }, { fornecedor: 0, percentual: 3 }], 99);
		expect(mockGravacoes).toHaveLength(2);
		expect(mockGravacoes[0].sql).toMatch(/DELETE FROM x_financeiro.tipo_recebimento_rateio/);
		expect(mockGravacoes[1].params).toMatchObject({ tipo: 20, f: 12, p: 12.5, o: 1, u: 99 });
	});

	test('percentual com vírgula vindo da tela', () => {
		expect(rateio.doCorpo({ destinatarios: [{ fornecedor: '12', percentual: '12,345' }, { fornecedor: 3 }] })).toEqual([{ fornecedor: 12, percentual: 12.345 }, { fornecedor: 3, percentual: 0 }]);
	});
});

describe('Rateio: boleto', () => {
	const config = () => [[{ fornecedor: 12, percentual: 10 }, { fornecedor: 13, percentual: 2.5 }], [FORNECEDOR(), FORNECEDOR({ CODIGO: 13, BANCO: '756-0', AGENCIA: '4340', CONTA: '230963-7', NOME_TITULAR_CONTA: 'Fulano Ficticio' })]];

	test('sem rateio no convênio: nada', async () => {
		expect(await rateio.paraBoleto(null, { ...CONV, rateio: 'N' }, EMPRESA)).toBeNull();
	});

	test('empresa com o restante (87,5%) e os fornecedores com os dados do cadastro', async () => {
		mockRespostas = config();
		const r = await rateio.paraBoleto(null, CONV, EMPRESA);
		expect(r.principal).toMatchObject({ principal: true, percentual: 87.5, banco: '756', agencia: '4340', conta: '000001837', contaDv: '6', documento: '11222333000181' });
		expect(r.destinatarios).toEqual([
			{ principal: false, fornecedor: 12, percentual: 10, banco: '341', agencia: '3344', agenciaDv: '', conta: '38356', contaDv: '1', titular: 'Representacoes Ficticias Ltda', documento: '04252011000110' },
			{ principal: false, fornecedor: 13, percentual: 2.5, banco: '756', agencia: '4340', agenciaDv: '', conta: '230963', contaDv: '7', titular: 'Fulano Ficticio', documento: '04252011000110' },
		]);
	});

	test('fornecedor que perdeu a conta: o boleto não vai (422 sem nova tentativa)', async () => {
		mockRespostas = [[{ fornecedor: 12, percentual: 10 }], [FORNECEDOR({ CONTA: '' })]];
		await expect(rateio.paraBoleto(null, CONV, EMPRESA)).rejects.toMatchObject({ status: 422, transitorio: false, message: expect.stringMatching(/fornecedor 12 - Repres Fictícia do rateio está sem conta com o dígito/) });
	});

	test('rateioCreditos da API v3: principal + fornecedores, percentual, valor cobrado, conta corrente, float 0', async () => {
		mockRespostas = config();
		const r = await rateio.paraBoleto(null, CONV, EMPRESA);
		const corpo = sicoob.montarInclusao({ numeroCliente: '19836', modalidade: 1, contaCorrente: '18376' }, {
			seuNumero: '1', identificacao: '1', valor: 100, vencimento: '2026-12-20', emissao: '2026-12-11', parcela: 1, especie: 'DM',
			pagador: { documento: '12345678909', nome: 'Pagador', endereco: 'Rua', bairro: 'Centro', cidade: 'Maringá', cep: '87000000', uf: 'PR' }, rateio: r,
		});
		expect(corpo.rateioCreditos).toEqual([
			{ numeroBanco: 756, numeroAgencia: 4340, numeroContaCorrente: '18376', contaPrincipal: true, codigoTipoValorRateio: 1, valorRateio: '87.5', codigoTipoCalculoRateio: 1, numeroCpfCnpjTitular: '11222333000181', nomeTitular: 'Empresa Ficticia de Testes Ltda', codigoTipoContaDestinoTed: 'CC', quantidadeDiasFloat: 0 },
			{ numeroBanco: 341, numeroAgencia: 3344, numeroContaCorrente: '383561', contaPrincipal: false, codigoTipoValorRateio: 1, valorRateio: '10', codigoTipoCalculoRateio: 1, numeroCpfCnpjTitular: '04252011000110', nomeTitular: 'Representacoes Ficticias Ltda', codigoTipoContaDestinoTed: 'CC', quantidadeDiasFloat: 0 },
			{ numeroBanco: 756, numeroAgencia: 4340, numeroContaCorrente: '2309637', contaPrincipal: false, codigoTipoValorRateio: 1, valorRateio: '2.5', codigoTipoCalculoRateio: 1, numeroCpfCnpjTitular: '04252011000110', nomeTitular: 'Fulano Ficticio', codigoTipoContaDestinoTed: 'CC', quantidadeDiasFloat: 0 },
		]);
		expect(sicoob.capacidades.rateio).toBe(true);
	});

	test('rateio enviado fica guardado com o boleto (empresa na parcela 1)', async () => {
		mockRespostas = config();
		const r = await rateio.paraBoleto(null, CONV, EMPRESA);
		await rateio.gravarDoBoleto(null, 77, r);
		expect(mockGravacoes[0].sql).toMatch(/DELETE FROM x_financeiro.cobranca_titulo_rateio WHERE COBRANCA_TITULO_ID = :id AND CONTA_PAGAR_ID = 0/);
		expect(mockGravacoes.slice(1).map((g) => [g.params.p, g.params.pr, g.params.f, g.params.pc])).toEqual([[1, 'S', 0, 87.5], [2, 'N', 12, 10], [3, 'N', 13, 2.5]]);
	});
});

describe('Rateio: CNAB 240 (segmento Y-50)', () => {
	const destinatarios = [
		{ principal: false, fornecedor: 12, percentual: 10, banco: '341', agencia: '3344', agenciaDv: '', conta: '38356', contaDv: '1', titular: 'Representacoes Ficticias Ltda', documento: '04252011000110' },
		{ principal: false, fornecedor: 13, percentual: 2.5, banco: '001', agencia: '3512', agenciaDv: '2', conta: '20623', contaDv: 'X', titular: 'Fulano Ficticio', documento: '12345678909' },
	];
	const boleto = {
		titulo: 10, seuNumero: 'NF 1', identificacao: '10', nossoNumero: 63296, valor: 150.5, vencimento: '2026-12-20', emissao: '2026-12-11', parcela: 1, especie: 'DM',
		pagador: { documento: '12345678909', nome: 'Pagador', endereco: 'Rua', bairro: 'Centro', cidade: 'Maringá', cep: '87000000', uf: 'PR' },
		rateio: { principal: { principal: true, percentual: 87.5 }, destinatarios },
	};
	const r = cnab.gerarRemessa({ convenio: CONV, empresa: EMPRESA, nsa: 5, data: new Date(2026, 11, 11, 10, 0, 0), itens: [{ movimento: 'ENTRADA', boleto }, { movimento: 'BAIXA', boleto }] });
	const ls = linhasDe(r.conteudo);

	test('P, Q, R, S e um Y-50 por fornecedor na entrada; na baixa, só o P', () => {
		expect(ls.map((l) => pos(l, 14, 14)).slice(2, -2)).toEqual(['P', 'Q', 'R', 'S', 'Y', 'Y', 'P']);
		expect(ls.filter((l) => pos(l, 14, 14) === 'Y').map((l) => pos(l, 18, 19))).toEqual(['50', '50']);
		ls.forEach((l) => expect(l).toHaveLength(240));
	});

	test('posições do Y-50 (planilha do Sicoob)', () => {
		const [y1, y2] = ls.filter((l) => pos(l, 14, 14) === 'Y');
		expect(pos(y1, 1, 17)).toBe('7560001300005Y 01'); // lote 0001, registro 3, sequência 5 (depois de P, Q, R, S), entrada
		expect(pos(y1, 20, 39)).toBe('04340000000000183760');
		expect(pos(y1, 40, 59)).toBe(pos(ls[2], 38, 57)); // nosso número igual ao do P
		expect(pos(y1, 60, 61)).toBe('11');
		expect(pos(y1, 62, 76)).toBe('000000000010000');
		expect(pos(y1, 77, 99)).toBe('34103344000000003835610');
		expect(pos(y1, 100, 139).trim()).toMatch(/^REPRESENTACOES FICTICIAS LTDA$/i);
		expect(pos(y1, 140, 156)).toBe('000001' + '000' + '00000000');
		expect(pos(y1, 157, 240).trim()).toBe('');
		expect(pos(y2, 62, 76)).toBe('000000000002500');
		expect(pos(y2, 77, 99)).toBe('001035122000000020623X0');
		expect(pos(y2, 140, 145)).toBe('000002');
	});

	test('trailer conta os Y-50', () => {
		const tl = ls[ls.length - 2];
		expect(pos(tl, 18, 23)).toBe(String(ls.length - 2).padStart(6, '0')); // header de lote + detalhes + trailer
	});
});

describe('Rateio: retorno CNAB 240', () => {
	const montar = (partes) => {
		const a = ' '.repeat(240).split('');
		for (const [ini, t] of partes) for (let i = 0; i < t.length; i++) a[ini - 1 + i] = t[i];
		return a.join('');
	};
	const v15 = (x) => String(Math.round(x * 100)).padStart(15, '0');
	const t = (oc) => montar([[1, '75600013'], [9, '00001'], [14, 'T'], [16, oc], [18, '0434000000000018376'], [38, '000063296602014'], [58, '1'], [59, 'NF 1'], [74, '20122026'], [82, v15(150.5)], [106, '10'], [133, '1'], [134, '000012345678909'], [149, 'PAGADOR FICTICIO']]);
	const u = (oc) => montar([[1, '75600013'], [9, '00002'], [14, 'U'], [16, oc], [138, '11122026']]);
	const y = (oc, motivos) => montar([[1, '75600013'], [9, '00003'], [14, 'Y'], [16, oc], [18, '50'], [77, '34103344 000000038356'], [98, '10'], [100, 'REPRESENTACOES FICTICIAS'], [140, '000001'], [157, motivos]]);
	const arquivo = (linhas) => [
		montar([[1, '75600000'], [18, '211222333000181'], [53, '043400'], [59, '0000000018376'], [143, '2'], [144, '11122026'], [158, '000007']]),
		montar([[1, '75600011T01  044 ']]),
		...linhas,
		montar([[1, '75600015']]), montar([[1, '75699999']]),
	].join('\r\n');

	test('Y-50 com rejeição vira evento RATEIO (aviso) com o destinatário e os motivos', () => {
		const r = cnab.lerRetorno(arquivo([t('02'), u('02'), y('02', '0708')]));
		expect(r.ocorrencias).toHaveLength(2);
		expect(r.ocorrencias[0]).toMatchObject({ tipo: 'ENTRADA', nossoNumero: 63296 });
		expect(r.ocorrencias[1]).toMatchObject({ tipo: 'RATEIO', nossoNumero: 63296, motivos: ['07', '08'], chave: 'RET:Y50:63296:02:000001:07-08' });
		expect(r.ocorrencias[1].descricao).toMatch(/Rateio de crédito recusado para REPRESENTACOES FICTICIAS \(banco 341, agência 3344, conta 38356-1\), motivos 07, 08/);
	});

	test('Y-50 sem rejeição não gera evento; 33 e 34 viram RATEIO', () => {
		expect(cnab.lerRetorno(arquivo([t('02'), u('02'), y('02', '')])).ocorrencias).toHaveLength(1);
		const r = cnab.lerRetorno(arquivo([t('33'), u('33'), t('34'), u('34')]));
		expect(r.ocorrencias.map((e) => e.tipo)).toEqual(['RATEIO', 'RATEIO']);
	});
});

describe('Rateio: liquidação', () => {
	const boleto = { ID: 77, NOSSO_NUMERO: 63296, NOSSO_NUMERO_TEXTO: '0063296-6' };
	const enviado = [
		{ ID: 1, PRINCIPAL: 'S', FORNECEDOR_ID: 0, PERCENTUAL: 87.5, TITULAR: 'Empresa', CONTA_PAGAR_ID: 0 },
		{ ID: 2, PRINCIPAL: 'N', FORNECEDOR_ID: 12, PERCENTUAL: 10, TITULAR: 'Representacoes Ficticias Ltda', CONTA_PAGAR_ID: 0 },
		{ ID: 3, PRINCIPAL: 'N', FORNECEDOR_ID: 13, PERCENTUAL: 2.5, TITULAR: 'Fulano Ficticio', CONTA_PAGAR_ID: 0 },
	];

	test('um título a pagar baixado por fornecedor, sobre o valor pago (com juros), ligado ao título a receber', async () => {
		mockRespostas = [enviado, [{ doc: 'NF 1', filial: 2, parcela: 1, projeto: 5, atividade: 6 }], [FORNECEDOR(), FORNECEDOR({ CODIGO: 13, PROJETO_DO_TITULO: 'S', TIPO_PAGAMENTO: 0 })]];
		const pagos = [];
		const baixa = { gerarPagamentoBaixado: jest.fn(async (t, logs, d) => { pagos.push(d); return 500 + pagos.length; }) };
		const msg = await rateio.lancarPagamentos(null, { conv: CONV, boleto, titulo: 10, valorPago: 153.75, data: '2026-12-21', baixa });
		expect(pagos).toHaveLength(2);
		expect(pagos[0]).toMatchObject({ valor: 15.38, fornecedor: 12, plano: 45, centro: 3, tipoPagamento: 7, conta: 9, filial: 2, data: '2026-12-21', documento: 'RAT NF 1', projeto: 0, atividade: 0, parcela: 1, conciliar: false });
		expect(pagos[1]).toMatchObject({ valor: 3.84, fornecedor: 13, tipoPagamento: 20, projeto: 5, atividade: 6 });
		expect(mockGravacoes.filter((g) => /CONTA_RECEBER_SPLIT_ID/.test(g.sql)).map((g) => g.params)).toEqual([{ r: 10, c: 501 }, { r: 10, c: 502 }]);
		expect(mockGravacoes.filter((g) => /cobranca_titulo_rateio SET CONTA_PAGAR_ID/.test(g.sql)).map((g) => g.params)).toEqual([{ c: 501, id: 2 }, { c: 502, id: 3 }]);
		expect(msg).toMatch(/Rateio no banco: R\$ 15,38 para Representacoes Ficticias Ltda; R\$ 3,84 para Fulano Ficticio/);
	});

	test('boleto sem rateio ou já lançado: nada', async () => {
		mockRespostas = [[]];
		expect(await rateio.lancarPagamentos(null, { conv: CONV, boleto, titulo: 10, valorPago: 100, data: '2026-12-21', baixa: {} })).toBe('');
		mockRespostas = [enviado.map((l) => ({ ...l, CONTA_PAGAR_ID: 9 })), [{ doc: 'NF 1' }], []];
		const baixa = { gerarPagamentoBaixado: jest.fn() };
		expect(await rateio.lancarPagamentos(null, { conv: CONV, boleto, titulo: 10, valorPago: 100, data: '2026-12-21', baixa })).toBe('');
		expect(baixa.gerarPagamentoBaixado).not.toHaveBeenCalled();
	});
});

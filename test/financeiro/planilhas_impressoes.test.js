/*
 * Planilhas, CSV de cheques, layout RGBsys, detalhes da baixa e impressão do cheque, sem banco.
 * Rodar: npx jest test/financeiro/planilhas_impressoes.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return { ...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub', consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir, __falso: falso };
});
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (v) => v === 'S', verificarCodificarPk: (v) => v, verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (x) => x, prefixo: () => 'x' }));
const mockLista = jest.fn();
jest.mock('../../models/financeiro/contas_receber', () => ({ rawAttributes: { codigo: {}, vencimento: {} }, findAll: (...a) => mockLista('R', ...a) }));
jest.mock('../../models/financeiro/contas_pagar', () => ({ rawAttributes: { codigo: {}, vencimento: {} }, findAll: (...a) => mockLista('P', ...a) }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	LOG: { tabela: 'ct_receb', entidade: 'Conta a receber' }, PERMISSAO: { consultar: { codigo: '102.01' } }, avisoPermissao: (a) => `Sem permissão para ${a}`,
	acessoRecebimentos: jest.fn(async () => ({ permitido: true })), montarFiltros: jest.fn(async () => ({ where: {}, aviso: null })), ordemFixa: jest.fn((c, d) => [[c, d]]),
}));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({ montarFiltros: jest.fn(async () => ({ where: {} })) }));
const mockTitulo = jest.fn();
jest.mock('../../controllers/financeiro/contas_pagar_acoes', () => ({ tituloDaRota: (...a) => mockTitulo(...a) }));

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const receber = require('../../controllers/financeiro/contas_receber');
const planilhas = require('../../services/financeiro/titulo_planilhas');
const detalhes = require('../../services/financeiro/baixa/detalhes_pagamento');
const csv = require('../../services/financeiro/cheques_csv');
const rgbsys = require('../../services/financeiro/duplicatas_rgbsys');
const cheque = require('../../services/financeiro/cheque_impressao');
const regras = require('../../services/financeiro/cheque_emitido/regras');
const extenso = require('../../utils/extenso');
const c = require('../../controllers/financeiro/titulos_planilhas');

const falso = b.__falso;
const chamar = async (fn, extra = {}) => {
	const res = { statusCode: 200, corpo: null, enviado: null, cab: {}, headersSent: false, status(s) { this.statusCode = s; return this; }, json(x) { this.corpo = x; this.headersSent = true; return this; }, set(o) { Object.assign(this.cab, o); return this; }, send(x) { this.enviado = x; this.headersSent = true; return this; } };
	await fn({ userId: 5, supervisor: 'N', params: { id: 10 }, body: {}, query: {}, ...extra }, res);
	return res;
};
const semPermissao = (codigo) => helper.verificarPermissao.mockImplementation(async (p) => p !== codigo);
beforeEach(() => {
	jest.clearAllMocks();
	falso.limpar();
	helper.verificarPermissao.mockImplementation(async () => true);
	receber.acessoRecebimentos.mockImplementation(async () => ({ permitido: true }));
	mockLista.mockImplementation(async () => [{ codigo: 2 }, { codigo: 1 }]);
	mockTitulo.mockImplementation(async () => ({ CODIGO: 10 }));
	falso.quando(/FROM fin\.ct_(receb|pagar) x/, [
		{ codigo: 1, filial: 1, documento: 'A 1', vencimento: '2020-01-10', pessoa: 7, nome: 'Um', valor: 100, valor_pago: 0, plano: 3, centro: 4 },
		{ codigo: 2, filial: 1, documento: 'B 2', vencimento: '2020-02-10', pagamento: '2020-02-09', pessoa: 8, nome: 'Dois', valor: 300, valor_pago: 300, plano: 3 },
	]);
});

describe('planilha com rateios', () => {
	test('uma linha por parte, na ordem da tela; título sem rateio em uma linha', async () => {
		falso.quando(/FROM fin\.ct_rateio/, [{ id: 50, titulo: 2, plano: 5, centro: 0, valor: 180, percentual: 60 }, { id: 51, titulo: 2, plano: 6, centro: 9, valor: 120, percentual: 40 }]);
		falso.quando(/plano_financeiro WHERE/, [{ c: 3, nome: 'Vendas' }, { c: 5, nome: 'Aluguel' }, { c: 6, nome: 'Luz' }]);
		const l = await planilhas.porRateio('P', [2, 1]);
		expect(l.map((x) => [x.codigo, x.valor, x.percentual, x.plano_nome, x.rateado])).toEqual([[2, 180, 60, 'Aluguel', true], [2, 120, 40, 'Luz', true], [1, 100, 0, 'Vendas', false]]);
		expect(l.map((x) => x.situacao)).toEqual(['Pago', 'Pago', 'Vencido']);
	});
	test('a conta da parte vem do lançamento ligado ao rateio; sem ligação, a do título', async () => {
		falso.quando(/FROM fin\.ct_rateio/, [{ id: 50, titulo: 2, valor: 180, percentual: 60 }, { id: 51, titulo: 2, valor: 120, percentual: 40 }]);
		falso.quando(/FROM fin\.contas_mvtos v/, [{ chave: 2, conta: 1, nome: 'Banco A' }, { chave: 2, conta: 2, nome: 'Banco B' }]);
		falso.quando(/FROM fin\.mv_conta_rateio/, [{ chave: 50, conta: 2, nome: 'Banco B' }]);
		const l = await planilhas.porRateio('R', [2]);
		expect(l.map((x) => x.conta_nome)).toEqual(['Banco B', 'Banco A, Banco B']);
	});
	test('sem títulos não consulta', async () => {
		expect(await planilhas.porRateio('R', [])).toEqual([]);
		expect(b.consultar).not.toHaveBeenCalled();
	});
	test('controller: ordem da tela, limite e permissão', async () => {
		const r = await chamar(c.receberRateios, { query: { ordem: '[{"campo":"cliente","ordem":"desc"}]' } });
		expect(receber.ordemFixa).toHaveBeenCalledWith('cliente', 'DESC');
		expect(r.corpo).toMatchObject({ total: 2, titulos: 2 });
		semPermissao('102.05');
		expect(await chamar(c.receberRateios)).toMatchObject({ statusCode: 403, corpo: { permissao: '102.05' } });
		semPermissao('115.05');
		expect(await chamar(c.pagarRateios)).toMatchObject({ statusCode: 403, corpo: { permissao: '115.05' } });
		helper.verificarPermissao.mockImplementation(async () => true);
		mockLista.mockImplementation(async () => Array.from({ length: planilhas.LIMITE + 1 }, (_, i) => ({ codigo: i + 1 })));
		expect((await chamar(c.pagarRateios)).statusCode).toBe(422);
	});
});

describe('cheques dos pagamentos', () => {
	test('uma linha por cheque, próprios primeiro, só títulos pagos', async () => {
		falso.quando(/fin\.contas_cheques v/, [{ titulo: 2, origem: 'terceiro', cheque: 9, numero: '900', valor: 100 }, { titulo: 2, origem: 'proprio', cheque: 4, numero: '400', valor: 200 }, { titulo: 1, origem: 'proprio', cheque: 5, numero: '500', valor: 50 }]);
		const l = await planilhas.porCheque([1, 2]);
		expect(l.map((x) => [x.codigo, x.cheque_numero, x.cheque_origem])).toEqual([[2, '400', 'proprio'], [2, '900', 'terceiro']]);
	});
	test('CSV do desktop: campos seguidos de ";" em Windows-1252, sem quebrar com ";" no emitente', async () => {
		falso.quando(/fin\.cheques q/, [{ numero: '123', banco: 1, agencia: '10', conta: '55', valor: 1234.5, juros: 0, vencimento: '2026-12-31', emitente: 'JOÃO; SILVA' }]);
		const r = await csv.doTitulo(10);
		expect(r.conteudo.toString('latin1')).toBe('123;1;10;55;1.234,50;0,00;31/12/2026;JOÃO  SILVA;\r\n');
		expect(r.nome).toMatch(/^CHEQUES_SAX_\d{6}\.csv$/);
	});
	test('controller do CSV: sem cheques 409, sem a 115.20 403', async () => {
		expect((await chamar(c.chequesCsv)).statusCode).toBe(409);
		semPermissao('115.20');
		expect((await chamar(c.chequesCsv)).statusCode).toBe(403);
	});
});

describe('layout RGBsys', () => {
	test('linhas com 227 e 315 posições, no lugar certo', () => {
		const l1 = rgbsys.linhaTitulo({ codigo: 77, documento: 'DUP 1', valor: 1234.56, desconto: 0, lancamento: '2026-12-01', vencimento: '2026-12-31', bloqueto: '99', empresa: 'E', nota_numero: 5, nota_total: 10, nota_chave: 'K', nota_serie: '1' });
		expect(l1).toHaveLength(227);
		expect([l1.slice(1, 6), l1.slice(15, 30), l1.slice(45, 53), l1.slice(53, 61), l1[61]]).toEqual(['DUP 1', '000000000123456', '01122026', '31122026', 'N']);
		const l2 = rgbsys.linhaCliente({ nome: 'X'.repeat(80), cpf: '111.222.333-44', endereco: '', cidade: '', endereco_c: 'RUA C', cidade_c: 'POA', cep_c: '90.000-000', email: 'a@b.c' });
		expect(l2).toHaveLength(315);
		expect([l2.slice(21, 61), l2.slice(61, 72), l2.slice(83, 88), l2.slice(173, 181)]).toEqual(['X'.repeat(40), '11122233344', 'RUA C', '90000000']);
	});
	test('conferir avisa os já exportados e não registra; gerar registra cada título', async () => {
		falso.quando(/LEFT JOIN pri\.cad_nf/, [{ codigo: 1, documento: 'A', valor: 10 }, { codigo: 2, documento: 'B', valor: 20 }]);
		falso.quando(/log_alteracao/, [{ registro: '2', data_hora: '2026-12-20 10:00:00', usuario: 'ANA', alteracoes: JSON.stringify([{ campo: rgbsys.CAMPO_LOG, para: 'DP201226.txt' }]) }]);
		const r = await chamar(c.exportarRgbsys, { body: { codigos: [1, 2], conferir: true } });
		expect(r.corpo).toMatchObject({ quantidade: 2, valor: 30, ja_exportados: [{ codigo: 2, usuario: 'ANA', arquivo: 'DP201226.txt' }] });
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
		const g = await chamar(c.exportarRgbsys, { body: { codigos: [1, 2] } });
		expect(g.cab['X-Quantidade-Titulos']).toBe('2');
		expect(auditoria.registrarLote.mock.calls[0][1]).toHaveLength(2);
	});
	test('título fora da visibilidade 404; seleção vazia ou acima do limite 422; sem a 102.27 403', async () => {
		expect((await chamar(c.exportarRgbsys, { body: { codigos: [1, 2, 3] } }))).toMatchObject({ statusCode: 404, corpo: { message: expect.stringContaining('3') } });
		expect((await chamar(c.exportarRgbsys, { body: { codigos: ['x'] } })).statusCode).toBe(422);
		expect((await chamar(c.exportarRgbsys, { body: { codigos: Array.from({ length: rgbsys.LIMITE + 1 }, (_, i) => i + 1) } })).statusCode).toBe(422);
		semPermissao('102.27');
		expect((await chamar(c.exportarRgbsys, { body: { codigos: [1] } })).statusCode).toBe(403);
	});
});

describe('detalhes da baixa de pagamentos', () => {
	const T = { CODIGO: 10, DOCUMENTO: 'P1', FORNECEDOR: 7, VALOR: 100, VALOR_PAGO: 110, JUROS: 6, VALOR_MULTA: 4, DESCONTO: 0, DATA_PGTO: '2026-12-10' };
	test('títulos pagos juntos, totais e os que o usuário não vê contados à parte', async () => {
		falso.quando(/SELECT COD_BAIXA AS c/, [{ c: 33 }]);
		falso.quando(/SELECT CT_PAGAR_RECEB AS c FROM/, [{ c: 10 }, { c: 11 }, { c: 12 }]);
		falso.quando(/SELECT p\.\*/, [{ ...T, CODIGO: 11, VALOR: 50, VALOR_PAGO: 50, JUROS: 0, VALOR_MULTA: 0 }, { ...T, CODIGO: 12 }]);
		falso.quando(/fin\.che_emit q/, [{ codigo: 1, numero: '400', valor: 90 }]);
		falso.quando(/fin\.cheques q/, [{ codigo: 2, numero: '900', valor: 70, emitente: 'JOSE' }]);
		const d = await detalhes.montar(T, { visivel: async (x) => x.CODIGO !== 12 });
		expect(d.titulos.map((x) => x.codigo)).toEqual([10, 11]);
		expect(d).toMatchObject({ titulos_ocultos: 1, multa: 4, totais: { valor: 150, valor_pago: 160, multa: 4, juros: 6 } });
		expect([d.cheques[0].numero, d.cheques_terceiros[0].emitente]).toEqual(['400', 'JOSE']);
	});
	test('lançamentos de todos os títulos visíveis da baixa; histórico em UTF-8 ou latin1', async () => {
		falso.quando(/SELECT COD_BAIXA AS c/, [{ c: 33 }]);
		falso.quando(/SELECT CT_PAGAR_RECEB AS c FROM/, [{ c: 11 }, { c: 12 }]);
		falso.quando(/SELECT p\.\*/, [{ ...T, CODIGO: 11 }, { ...T, CODIGO: 12 }]);
		const pedidos = [];
		falso.quando(/fin\.contas_mvtos x JOIN fin\.mv_conta/, (r) => { pedidos.push(r.codigos); return []; });
		expect((await detalhes.montar({ ...T, HISTORICO: Buffer.from('Manutenção', 'utf8') }, { visivel: async (x) => x.CODIGO !== 12 })).historico).toBe('Manutenção');
		expect(pedidos).toEqual([[10, 11]]);
		expect((await detalhes.montar({ ...T, HISTORICO: Buffer.from('Manutenção', 'latin1') })).historico).toBe('Manutenção');
	});
	test('pago pelo caixa', async () => {
		falso.quando(/fin\.caixas_mvtos x JOIN fin\.mv_caixa/, [{ codigo: 1, valor: 110, tipo: 'D', sessao: 3, caixa: 'Caixa 1' }]);
		expect(await detalhes.montar(T)).toMatchObject({ caixa: true, lancamentos_caixa: [{ data: '2026-12-10', valor: 110, caixa: 'Caixa 1' }] });
	});
});

describe('impressão do cheque', () => {
	const TEXTO = '                    »A0[015]\n»A1[060]\n»A2[060]\n»A3[040]\n»A4[012]     »A5[02]    de »A6[010]   »A9[04]';
	test('dados na posição; valor e extenso protegidos com # e *', () => {
		const { linhas, avisos } = cheque.montar(TEXTO, { valor: 1234.56, favorecido: 'ACME', cidade: 'Canoas', emissao: '2026-03-05' });
		expect(linhas[0]).toBe(`${' '.repeat(20)}1.234,56#######`);
		expect(linhas[1]).toHaveLength(60);
		expect(`${linhas[1]}${linhas[2]}`).toMatch(/^MIL DUZENTOS E TRINTA E QUATRO REAIS .*\*$/);
		expect(linhas[3]).toBe('ACME'.padEnd(40));
		expect(linhas[4]).toMatch(/^Canoas +05 +de março +2026/);
		expect(avisos).toEqual([]);
	});
	test('avisa extenso que não cabe, favorecido cortado e campo coberto', () => {
		const { avisos } = cheque.montar('»A0[015]\n»A1[020]\n»A3[010]\n»A4[020] »A5[02]', { valor: 1234.56, favorecido: 'FORNECEDOR LONGO', cidade: 'X', emissao: '2026-03-05' });
		expect(avisos.join('|')).toMatch(/não cabe.*favorecido foi cortado.*"Dia" ficou coberto/);
	});
	test('conferir recusa campo sem tamanho, desconhecido e texto sem valor/favorecido', () => {
		expect(cheque.conferir(TEXTO)).toEqual([]);
		expect(cheque.conferir('')).toEqual([]);
		expect(cheque.conferir('»A0 »C9[010]').join('|')).toMatch(/»C9.*tamanho.*favorecido/);
	});
	test('grava e lê o texto como o desktop (aspas e barra trocadas)', async () => {
		await cheque.gravar(4, { configuracao: 'a "b" \\ »A0[015]\nx', espacamento: '6', condensado: true, negrito: false });
		const [g] = falso.gravados(/UPDATE fin\.ct_mvto/);
		expect(g.repl).toMatchObject({ espaco: 'S', condensado: 'S', negrito: 'N' });
		expect(g.repl.texto.toString('latin1')).toBe('a ¤b¤ ¥ »A0[015]\r\nx');
		expect(cheque.doBanco(g.repl.texto)).toBe('a "b" \\ »A0[015]\r\nx');
	});
	test('folha em branco não imprime', () => {
		expect(regras.acoes({ situacao: 'A', valor: 0 }).imprimir.pode).toBe(false);
		expect(regras.acoes({ situacao: 'A', valor: 10 }).imprimir.pode).toBe(true);
	});
});

test('extenso arredonda os centavos pelo total', () => {
	expect(extenso(1.999)).toMatch(/^dois reais$/i);
	expect(extenso(1234.56)).toMatch(/mil duzentos e trinta e quatro reais e cinquenta e seis centavos/i);
});

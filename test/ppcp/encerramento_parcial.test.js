/*
 * PPCP > Ordens de produção — encerramento parcial e o estorno (services/ppcp/encerramento_parcial.js), decisões de
 * 22/12/2026 em docs/ppcp_op/encerramento_parcial.md. Sem banco: as consultas são respondidas por um estado em memória.
 * Dados fictícios. Rodar: npx jest test/ppcp/encerramento_parcial
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockEstado = {};
const mockLinhas = (sql, r) => {
	const e = mockEstado;
	if (/FROM producao\.producoes o/.test(sql)) return e.op ? [{ ...e.op }] : [];
	if (/FROM producao\.apontamento a WHERE/.test(sql)) return e.operacoes;
	if (/FROM producao\.apontamento_detalhe d/.test(sql)) return e.detalhes.map((d) => ({ ...d }));
	if (/FROM producao\.ajuste_empenho/.test(sql)) return [{ total: 1000 }];
	if (/FROM publico\.cad_prod p/.test(sql)) return [{ CODIGO: 900, DESCRICAO: 'Grade fictícia', CONTR_LOTE_SERIE: e.lote ? 'S' : 'N', MARCA: 1, GRUPO: 3, SIGLA: 'UN', ITEM_UNID: 1, FATOR_VAL: 1, FATOR_QTDE: 1 }];
	if (/NOT \(CHAVE_MVTO/.test(sql)) return [{ total: e.lotesDesktop }];
	if (/SELECT m\.CODIGO codigo/.test(sql)) {
		const m = [...e.movimentos].sort((a, b) => b.apontamento - a.apontamento)[0];
		return m ? [{ codigo: m.apontamento * 10, apontamento: m.apontamento, produto: 900, setor: m.setor, quantidade: m.quantidade, fator: 1, setor_nome: 'Expedição', descricao: 'Grade fictícia', marca: 1, grupo: 3 }] : [];
	}
	if (/SELECT LOTE_SERIE id/.test(sql)) return e.lote ? [{ id: 5 }] : [];
	if (/FROM principal\.lote_serie_setor e/.test(sql)) return e.loteNegativo ? [{ lote: 'L1', serie: '' }] : [];
	if (/SELECT CODIGO codigo, TRIM\(NOME\) nome/.test(sql)) return [{ codigo: 6, nome: 'Expedição' }];
	return [];
};
const mockConsulta = jest.fn(async (sql, o = {}) => {
	const texto = sql.replace(/\s+/g, ' ').trim();
	if (o.type === 'SELECT') return mockLinhas(texto, o.replacements || {});
	const v = /SET ENCERRAMENTO_PARCIAL = '(.)'/.exec(texto);
	if (v) mockEstado.detalhes.forEach((d) => { if ([].concat(o.replacements.ids || o.replacements.parcial).includes(d.id)) d.encerrado = v[1]; });
	mockEstado.gravacoes.push(texto);
	return [[], {}];
});
jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/ppcp/ajuste_empenho', () => ({ setoresDoUsuario: jest.fn(async () => mockEstado.setores) }));
jest.mock('../../services/estoque/balanco', () => ({ bloqueio: jest.fn(async () => mockEstado.balanco) }));
jest.mock('../../services/estoque/movimento', () => ({
	movimentar: jest.fn(async (m) => { mockEstado.movimentos.push({ apontamento: m.colunas.ENCERRAMENTO_PARCIAL_ID, setor: m.setor, quantidade: m.quantidade }); mockEstado.saldo += m.quantidade; }),
	saldoParaSaida: jest.fn(async () => ({ permiteNegativo: mockEstado.permiteNegativo })),
	estornar: jest.fn(async (codigo) => {
		const m = mockEstado.movimentos.find((x) => x.apontamento * 10 === codigo);
		mockEstado.movimentos = mockEstado.movimentos.filter((x) => x !== m);
		const saldoAntes = mockEstado.saldo; mockEstado.saldo -= m.quantidade;
		return { diferenca: -m.quantidade, saldoAntes, saldoDepois: mockEstado.saldo };
	}),
}));

const estoque = require('../../services/estoque/movimento');
const auditoria = require('../../utils/auditoria');
const parcial = require('../../services/ppcp/encerramento_parcial');
const REQ = { userId: 7 };
const det = (id, produzido, encerrado = 'N') => ({ id, produzido, perdido: 0, encerrado, data_fim: '2026-12-20', hora_fim: '10:00:00' });

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(mockEstado, {
		op: { CODIGO: 50, PRODUTO: 900, QUANTIDADE: 100, SITUACAO: 'A', FILIAL: 1, SETOR_ACABADO: 6 }, operacoes: [{ cod_barras: '50-2', situacao: 'EM ANDAMENTO' }],
		detalhes: [det(1, 0), det(2, 25), det(3, 15)], setores: [{ codigo: 5 }, { codigo: 6 }], lote: false, lotesDesktop: 0, loteNegativo: false,
		balanco: null, permiteNegativo: false, saldo: 0, movimentos: [], gravacoes: [],
	});
});

describe('encerrarParcial', () => {
	test('uma entrada por apontamento com produção (o zerado não impede nem gera movimento), custo previsto ÷ OP, OP aberta', async () => {
		const r = await parcial.encerrarParcial(50, { req: REQ, apontamentos: [3, 2] });
		expect(r).toMatchObject({ quantidade: 40, movimentos: 2, encerrado_parcial: 40, setor: 6 });
		expect(estoque.movimentar).toHaveBeenCalledTimes(2);
		expect(estoque.movimentar.mock.calls[0][0]).toMatchObject({ chave: 50, item: 50, tipo: 'P', entSai: 'E', quantidade: 25, valor: 10, setor: 6, colunas: { ENCERRAMENTO_PARCIAL_ID: 2 } });
		expect(mockEstado.detalhes.map((d) => d.encerrado)).toEqual(['N', 'S', 'S']);
		expect(mockEstado.gravacoes.some((g) => /producoes|cad_prod/.test(g))).toBe(false);
		expect(auditoria.registrar).toHaveBeenCalledWith(REQ, expect.objectContaining({ antes: { encerrado_parcial: '0' }, depois: { encerrado_parcial: '40' } }));
	});
	test.each([
		['OP encerrada', () => { mockEstado.op.SITUACAO = 'E'; }, /já está encerrada/],
		['sem operações', () => { mockEstado.operacoes = []; }, /não tem operações/],
		['última operação não iniciada', () => { mockEstado.operacoes[0].situacao = 'NAO INICIADA'; }, /não foi iniciada/],
		['nada produzido', () => { mockEstado.detalhes = [det(1, 0)]; }, /ainda não tem quantidade/],
		['tudo já encerrado', () => { mockEstado.detalhes = [det(2, 25, 'S')]; }, /já foi encerrado/],
		['lista da tela desatualizada', () => { mockEstado.detalhes.push(det(4, 5)); }, /mudaram/],
		['balanço aberto', () => { mockEstado.balanco = 'Há um balanço aberto'; }, /balanço/],
	])('409 sem movimentar: %s', async (nome, preparar, mensagem) => {
		preparar();
		await expect(parcial.encerrarParcial(50, { req: REQ, apontamentos: [2, 3] })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(mensagem) });
		expect(estoque.movimentar).not.toHaveBeenCalled();
	});
	test('produzido igual ou maior que a OP: manda para o encerramento normal', async () => {
		mockEstado.detalhes = [det(2, 60, 'S'), det(3, 40)];
		await expect(parcial.encerrarParcial(50, { req: REQ })).rejects.toMatchObject({ status: 409, extra: { encerrar_ordem: true } });
	});
	test('OP sem setor: exige um setor do usuário', async () => {
		mockEstado.op.SETOR_ACABADO = 0;
		await expect(parcial.encerrarParcial(50, { req: REQ, setorAcabado: 99 })).rejects.toMatchObject({ status: 422 });
		expect(await parcial.encerrarParcial(50, { req: REQ, setorAcabado: 5 })).toMatchObject({ setor: 5 });
	});
	test('produto com lote: pede os lotes de cada apontamento e movimenta só a quantidade parcial', async () => {
		mockEstado.lote = true;
		await expect(parcial.encerrarParcial(50, { req: REQ, lotes: [{ apontamento: 2, lotes: [{ lote: 'L1', quantidade: 25 }] }] })).rejects.toMatchObject({ status: 422, extra: { lotes_necessarios: [expect.objectContaining({ item: 3, quantidade: 15 })] } });
		await parcial.encerrarParcial(50, { req: REQ, lotes: [{ apontamento: 2, lotes: [{ lote: 'L1', quantidade: 25 }] }, { apontamento: 3, lotes: [{ lote: 'L1', quantidade: 15 }] }] });
		expect(estoque.movimentar.mock.calls.map(([m]) => [m.quantidade, m.lotes])).toEqual([[25, [{ lote: 'L1', quantidade: 25, producaoId: 50 }]], [15, [{ lote: 'L1', quantidade: 15, producaoId: 50 }]]]);
	});
});

describe('estornarParcial', () => {
	beforeEach(async () => { await parcial.encerrarParcial(50, { req: REQ }); });
	test('um por vez, do último para o primeiro', async () => {
		expect(await parcial.estornarParcial(50, { req: REQ, apontamento: 3 })).toMatchObject({ quantidade: 15, encerrado_parcial: 25 });
		expect(await parcial.estornarParcial(50, { req: REQ })).toMatchObject({ quantidade: 25, encerrado_parcial: 0 });
		await expect(parcial.estornarParcial(50, { req: REQ })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/não tem encerramento parcial/) });
	});
	test('não é mais o último mostrado, OP encerrada ou lote do desktop: 409', async () => {
		await expect(parcial.estornarParcial(50, { req: REQ, apontamento: 2 })).rejects.toMatchObject({ status: 409 });
		mockEstado.lotesDesktop = 1;
		await expect(parcial.estornarParcial(50, { req: REQ })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/SAX desktop/) });
		mockEstado.op.SITUACAO = 'E';
		await expect(parcial.estornarParcial(50, { req: REQ })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Estornar encerramento/) });
	});
	test('estoque negativo: recusa quando a empresa não permite, aceita quando permite', async () => {
		mockEstado.saldo = 10;
		await expect(parcial.estornarParcial(50, { req: REQ })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/tem 10 e o estorno tira 15/) });
	});
	test('empresa permite negativo: estorna; lote que já saiu: recusa mesmo assim', async () => {
		Object.assign(mockEstado, { saldo: 10, permiteNegativo: true });
		expect(await parcial.estornarParcial(50, { req: REQ })).toMatchObject({ quantidade: 15 });
		Object.assign(mockEstado, { lote: true, loteNegativo: true });
		await expect(parcial.estornarParcial(50, { req: REQ })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/L1/) });
	});
});

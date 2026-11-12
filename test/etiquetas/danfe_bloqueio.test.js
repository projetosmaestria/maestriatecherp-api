/*
 * Etiquetas: o DANFE simplificado (modelo pronto do sistema) não sai para nota cancelada nem sem chave de acesso
 * (422 com as notas); nos demais modelos de faturamento isso só vira aviso. Sem banco. Rodar: npx jest test/etiquetas
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn((f) => f({})) }));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../services/etiquetas/dados', () => {
	const real = jest.requireActual('../../services/etiquetas/dados');
	return { ...real, notas: jest.fn(), logoEmpresa: jest.fn(async () => null) };
});

const dados = require('../../services/etiquetas/dados');
const geracao = require('../../services/etiquetas/geracao');
const { MODELOS } = require('../../services/etiquetas/modelos_sistema');

const pronto = (chave) => {
	const m = MODELOS.find((x) => x.chave === chave);
	return { ...m, id: 3, chave_sistema: m.chave, sistema: 'S', ativo: 'S', ajuste_x: 0, ajuste_y: 0, volumes_produto: 'N', filial: null };
};
const nota = (id, { cancelada = false, temChave = true } = {}) => ({
	id, rotulo: `Nota 1-${id}`, filial: 1, volumes: 1, cancelada, autorizada: !cancelada && temChave, temChave,
	valores: { 'nota.numero': String(id), 'nota.chave': temChave ? '4'.repeat(44) : '' }, itens: [],
});
const req = { userId: 1 };

describe('bloqueioDanfe', () => {
	test('modelo pronto da DANFE: nota cancelada e nota sem chave bloqueiam, com as duas listas na mensagem', () => {
		const r = geracao.bloqueioDanfe(pronto('DANFE_SIMPLIFICADO_ETIQUETA'), [nota(1), nota(2, { cancelada: true }), nota(3, { temChave: false })]);
		expect(r.bloqueadas).toEqual(['Nota 1-2', 'Nota 1-3']);
		expect(r.message).toMatch(/cancelada: Nota 1-2/);
		expect(r.message).toMatch(/sem chave de acesso .*: Nota 1-3/);
	});
	test('modelo pronto da DANFE com todas autorizadas: sem bloqueio', () => {
		expect(geracao.bloqueioDanfe(pronto('DANFE_SIMPLIFICADO_ETIQUETA'), [nota(1), nota(2)])).toBeNull();
	});
	test('outros modelos (Correios) e cópias da DANFE: não bloqueiam', () => {
		expect(geracao.bloqueioDanfe(pronto('CORREIOS_FATURAMENTO'), [nota(2, { cancelada: true })])).toBeNull();
		const copia = { ...pronto('DANFE_SIMPLIFICADO_ETIQUETA'), chave_sistema: null, sistema: 'N' };
		expect(geracao.bloqueioDanfe(copia, [nota(2, { cancelada: true })])).toBeNull();
	});
});

describe('gerar (FATURAMENTO)', () => {
	test('DANFE com nota cancelada: 422 com as notas bloqueadas e nada é gerado', async () => {
		dados.notas.mockResolvedValue([nota(10), nota(11, { cancelada: true })]);
		await expect(geracao.gerar(req, { registros: [{ id: 10 }, { id: 11 }] }, { layoutAvulso: pronto('DANFE_SIMPLIFICADO_ETIQUETA'), registrarEmissao: false }))
			.rejects.toMatchObject({ status: 422, bloqueadas: ['Nota 1-11'] });
	});
	test('Correios com nota cancelada: gera e devolve o aviso', async () => {
		dados.notas.mockResolvedValue([nota(10), nota(11, { cancelada: true })]);
		const r = await geracao.gerar(req, { registros: [{ id: 10 }, { id: 11 }], simular: true }, { layoutAvulso: pronto('CORREIOS_FATURAMENTO'), registrarEmissao: false });
		expect(r.total).toBe(2);
		expect(r.avisos).toContain('Nota 1-11 está cancelada.');
	});
});

/*
 * Modelo de carta inativo (configuracao_carta_cobranca.ATIVO = 'N', script_carta_cobranca_ajustes.sql), sem banco:
 *   - envio manual de cobranças (controllers/financeiro/cobranca_envio.js): o modelo inativo é recusado (422);
 *   - regras de cobrança automática (services/integracao/xkeychat_cobranca.js gravarRegra): regra nova ou troca para
 *     um modelo inativo é recusada; a regra que já usa o modelo inativo continua podendo ser alterada.
 * Rodar: npx jest test/financeiro/modelo_carta_inativo
 */
const mockModelos = {
	1: { ID: 1, FORMATO: 'WHATSAPP_TEXT', DESCRICAO: 'Ativo', ATIVO: 'S', FILIAL: 1 },
	2: { ID: 2, FORMATO: 'WHATSAPP_TEXT', DESCRICAO: 'Antigo', ATIVO: 'N', FILIAL: 1 },
};
const mockRegras = { 10: { carta: 2 } };
const mockGravados = [];

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ').trim();
		const r = opcoes.replacements || {};
		if (/^(INSERT|UPDATE|DELETE)/.test(s)) { mockGravados.push(s); return [Number(r.id) || 99, 1]; }
		if (/FROM t_principal\.xkeychat_configuracao/.test(s)) return [];
		if (/SELECT ID, FORMATO, TRIM\(DESCRICAO\) DESCRICAO, IFNULL\(ATIVO, 'S'\) ATIVO FROM t_principal\.configuracao_carta_cobranca/.test(s)) {
			const m = mockModelos[r.c];
			return m && m.FILIAL === r.e ? [m] : [];
		}
		if (/SELECT CARTA_COBRANCA_ID carta FROM t_principal\.parametros_cobranca_automatica WHERE ID = :id/.test(s)) return mockRegras[r.id] ? [mockRegras[r.id]] : [];
		if (/SELECT p\.ID FROM t_principal\.parametros_cobranca_automatica p JOIN/.test(s)) return mockRegras[r.id] ? [{ ID: r.id }] : [];
		return [];
	}),
}));
jest.mock('../../databases/sq_financeiro', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		if (/information_schema\.COLUMNS/.test(sql)) return [{ q: 1 }];
		const r = opcoes.replacements || {};
		const m = mockModelos[r.id];
		if (/FROM t_principal\.configuracao_carta_cobranca WHERE ID = :id/.test(sql) && m) {
			return [{ id: m.ID, filial: m.FILIAL, formato: m.FORMATO, descricao: m.DESCRICAO, configuracao: Buffer.from('Olá', 'latin1'), ativo: m.ATIVO }];
		}
		return [];
	}),
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	multiEmpresa: () => false, prefixo: () => 't', banco: (s) => `t_${s}`, porEmpresa: (f) => { const o = f(); return () => o; },
}));
// Telas vizinhas carregadas pelo envio (models do Sequelize): não entram neste teste
jest.mock('../../controllers/financeiro/cobranca', () => ({ PERMISSAO: {} }));
jest.mock('../../controllers/financeiro/cobranca_acoes', () => ({ _interno: { nomeTitulo: () => '' } }));
jest.mock('../../services/integracao/xkeychat', () => ({ ...jest.requireActual('../../services/integracao/xkeychat'), ativo: jest.fn(async () => true) }));

const carta = require('../../services/financeiro/cobranca/carta');
const envio = require('../../controllers/financeiro/cobranca_envio');
const cobranca = require('../../services/integracao/xkeychat_cobranca');

const REGRA = { condicao: 'DEPOIS', dias: 3, parametro: 'VENCIMENTO', ativo: 'S', todos_tipos: 'S' };

beforeEach(() => {
	mockGravados.length = 0;
	carta.limparCacheAtivo();
});

describe('envio manual de cobranças', () => {
	test('modelo inativo: recusado dizendo como reativar', async () => {
		const r = await envio._interno.modeloParaEnvio(2, 'whatsapp', [1]);
		expect(r.erro).toContain('está inativo');
		expect(r.erro).toContain('Modelos de carta de cobrança');
	});

	test('modelo ativo: segue para o envio', async () => {
		const r = await envio._interno.modeloParaEnvio(1, 'whatsapp', [1]);
		expect(r.erro).toBeUndefined();
		expect(r).toMatchObject({ id: 1, ativo: true });
	});
});

describe('regras de cobrança automática', () => {
	test('regra nova com modelo inativo: recusada, nada gravado', async () => {
		const r = await cobranca.gravarRegra(1, { ...REGRA, carta: 2 });
		expect(r.erros).toEqual([expect.stringContaining('"Antigo" está inativo')]);
		expect(mockGravados).toEqual([]);
	});

	test('trocar a regra para um modelo inativo: recusada', async () => {
		mockRegras[11] = { carta: 1 };
		const r = await cobranca.gravarRegra(1, { ...REGRA, carta: 2 }, 11);
		expect(r.erros).toEqual([expect.stringContaining('está inativo')]);
		expect(mockGravados).toEqual([]);
	});

	test('a regra que já usa o modelo inativo continua valendo e pode ser alterada', async () => {
		const r = await cobranca.gravarRegra(1, { ...REGRA, carta: 2, dias: 5 }, 10);
		expect(r.erros).toBeUndefined();
		expect(mockGravados.some((s) => /^UPDATE t_principal\.parametros_cobranca_automatica SET/.test(s))).toBe(true);
	});
});

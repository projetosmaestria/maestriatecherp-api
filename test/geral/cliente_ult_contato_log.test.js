/*
 * Cadastro de clientes (controllers/geral/cliente_dados_adicionais.js):
 *  - data do último contato: ver com a 482.07 e alterar com a 482.08 (Gestão Vendas > Contatos efetuados), como
 *    CADCLIENTES.pas; sem a 482.07 o valor não é devolvido nem gravado;
 *  - log de alterações com o nome dos vínculos ("Nome (código)") em vez de só o código.
 * Sem banco. Dados fictícios. Rodar: npx jest test/geral/cliente_ult_contato_log
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockPermissoes = new Set();
let mockRotear = () => [];
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async (sql, op) => mockRotear(String(sql).replace(/\s+/g, ' '), (op && op.replacements) || {})) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));

const adicionais = require('../../controllers/geral/cliente_dados_adicionais');

const req = { userId: 5, supervisor: 'N' };
const atual = { codigo: 10, data_ult_contato: '2026-05-01' };

beforeEach(() => { mockPermissoes.clear(); mockRotear = () => []; });

describe('data do último contato', () => {
	test('sem a 482.07: o campo é descartado (não grava nem bloqueia)', async () => {
		const dados = { data_ult_contato: '' };
		expect(await adicionais.conferir(req, dados, atual)).toBeNull();
		expect(dados.data_ult_contato).toBeUndefined();
	});

	test('com a 482.07 e sem a 482.08: mudar a data responde 403 com o caminho; igual passa', async () => {
		mockPermissoes.add('482.07');
		const negado = await adicionais.conferir(req, { data_ult_contato: '2026-11-20' }, atual);
		expect(negado.status).toBe(403);
		expect(negado.message).toContain('482.08');
		expect(negado.message).toContain('482 - Contatos efetuados');
		expect(await adicionais.conferir(req, { data_ult_contato: '2026-05-01' }, atual)).toBeNull();
	});

	test('com a 482.07 e a 482.08: altera', async () => {
		mockPermissoes.add('482.07'); mockPermissoes.add('482.08');
		const dados = { data_ult_contato: '2026-11-20' };
		expect(await adicionais.conferir(req, dados, atual)).toBeNull();
		expect(dados.data_ult_contato).toBe('2026-11-20');
	});

	test('leitura do formulário: sem a 482.07 a data não vem', async () => {
		mockRotear = (sql) => (sql.includes('DATA_ULT_CONTATO') ? [{ data_ult_contato: '2026-05-01', DATA_ULT_CONTATO: '2026-05-01' }] : []);
		const sem = await adicionais.lerTela(req, 10);
		expect(sem.data_ult_contato).toBe('');
		expect(sem.pode_alterar_ult_contato).toBe(false);
		mockPermissoes.add('482.07');
		const com = await adicionais.lerTela(req, 10);
		expect(com.data_ult_contato).toBe('2026-05-01');
		expect(com.pode_alterar_ult_contato).toBe(false);
	});
});

describe('log com o nome dos vínculos', () => {
	test('troca o código pelo "Nome (código)" e mantém o código do vínculo órfão', async () => {
		mockRotear = (sql, r) => {
			if (sql.includes('FROM cad_forn') && r.v === 3) return [{ n: 'Transportes Exemplo' }];
			if (sql.includes('crm_midias') && r.v === 2) return [{ n: 'Indicação' }];
			return [];
		};
		const dados = await adicionais.nomesNoLog({ transportadora_id: '3', midia_crm_id: '2', representante_id: '99', evento_crm_id: '' });
		expect(dados).toEqual({ transportadora_id: 'Transportes Exemplo (3)', midia_crm_id: 'Indicação (2)', representante_id: '99', evento_crm_id: '' });
	});
});

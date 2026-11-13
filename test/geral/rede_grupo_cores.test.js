// Cadastros > Clientes > Redes/Grupos: cores da marca (#RRGGBB) usadas na planilha de carregamento da Previsão de
// carregamento. Validação, gravação só quando a tela envia as cores e catálogo sem as colunas (script não aplicado).
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), define: jest.fn(() => ({})) }));
jest.mock('../../models/geral/rede_grupo', () => ({ count: jest.fn(async () => 0), create: jest.fn(), findOne: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
const publico = require('../../databases/sq_publico');
const RedeGrupo = require('../../models/geral/rede_grupo');
const auditoria = require('../../utils/auditoria');
const filtros = require('../../controllers/geral/rede_grupo_filtros');
const rede = require('../../controllers/geral/rede_grupo');

function resposta() {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	res.send = jest.fn(() => res);
	return res;
}
// Registro do Sequelize simulado
const registro = (dados) => ({
	...dados,
	get: () => ({ ...dados }),
	getDataValue: (c) => dados[c],
	update: jest.fn(async (novos) => Object.assign(dados, novos)),
});

describe('Redes/grupos: cores da marca', () => {
	beforeEach(() => {
		publico.query.mockReset();
		// SHOW COLUMNS ... LIKE 'COR_TEXTO' (cache de 5 min): as colunas existem
		publico.query.mockImplementation(async (sql) => (String(sql).startsWith('SHOW COLUMNS') ? [{ Field: 'COR_TEXTO' }] : [{ cor_fundo: '#C00000', cor_texto: '#FFFFFF' }]));
		RedeGrupo.create.mockReset();
		RedeGrupo.findOne.mockReset();
		auditoria.registrar.mockClear();
	});

	test('normalizarCor: #RRGGBB em maiúsculas, vazio = null, inválida = undefined', () => {
		expect(filtros.normalizarCor('#c00000')).toBe('#C00000');
		expect(filtros.normalizarCor(' #1f4E79 ')).toBe('#1F4E79');
		expect(filtros.normalizarCor('')).toBeNull();
		expect(filtros.normalizarCor(null)).toBeNull();
		expect(filtros.normalizarCor('#FFF')).toBeUndefined();
		expect(filtros.normalizarCor('C00000')).toBeUndefined();
		expect(filtros.normalizarCor('#GG0000')).toBeUndefined();
		expect(filtros.normalizarCor('red')).toBeUndefined();
	});

	test('cor inválida responde 422 com as duas mensagens e não grava', async () => {
		const res = resposta();
		await rede.create({ body: { nome: 'Rede Exemplo', cor_fundo: 'vermelho', cor_texto: '#12345' } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		const mensagem = res.json.mock.calls[0][0].message;
		expect(mensagem).toContain('Cor de fundo inválida');
		expect(mensagem).toContain('Cor da letra inválida');
		expect(RedeGrupo.create).not.toHaveBeenCalled();
	});

	test('alteração grava as cores e as leva ao histórico', async () => {
		const atual = registro({ codigo: 7, nome: 'Rede Exemplo', email: '', ativo: 'S', centro_custo_id: null });
		RedeGrupo.findOne.mockResolvedValue(atual);
		const res = resposta();
		await rede.update({ params: { id: '7' }, body: { nome: 'Rede Exemplo', cor_fundo: '#c00000', cor_texto: '' } }, res);
		expect(res.status).not.toHaveBeenCalled();
		const gravacao = publico.query.mock.calls.find(([sql]) => String(sql).startsWith('UPDATE redes_grupos SET COR_FUNDO'));
		expect(gravacao[1].replacements).toEqual({ fundo: '#C00000', texto: null, codigo: '7' });
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.rotulos).toMatchObject({ cor_fundo: 'Cor de fundo', cor_texto: 'Cor da letra' });
		expect(log.depois).toMatchObject({ cor_fundo: '#C00000', cor_texto: '#FFFFFF' });
	});

	test('sem as cores no corpo (ex.: outra tela), as cores não são apagadas', async () => {
		const atual = registro({ codigo: 7, nome: 'Rede Exemplo', email: '', ativo: 'S', centro_custo_id: null });
		RedeGrupo.findOne.mockResolvedValue(atual);
		await rede.update({ params: { id: '7' }, body: { nome: 'Rede Exemplo' } }, resposta());
		expect(publico.query.mock.calls.some(([sql]) => String(sql).startsWith('UPDATE redes_grupos'))).toBe(false);
	});

	test('catálogos: cores nas colunas (tipo cor) e no filtro avançado, só com as colunas no banco', () => {
		const colunas = filtros.colunas();
		expect(colunas.cor_fundo).toMatchObject({ tipo: 'cor', dado: 'cor_fundo', cores: true });
		expect(colunas.cor_texto).toMatchObject({ tipo: 'cor', dado: 'cor_texto', cores: true });
		expect(colunas.cor_fundo.padrao).toBeFalsy();
		expect(filtros.campos().cor_fundo.sql).toBe('redes_grupos.COR_FUNDO');
	});
});

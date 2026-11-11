/*
 * Parâmetros da empresa do assunto "Separação e conferência de pedidos" (utils/parametros_catalogo.js) na tela
 * Empresas > Parâmetros da empresa > Regras das telas (controllers/parametro/parametros_sistema.js): carrinho
 * obrigatório (S/N), status disponíveis para separação no celular (empresa_param_status_separacao) e para conferência
 * no SAX Separação (empresa_param_status_conferencia) e modelo de etiqueta
 * da separação (só modelos de pedido por volume). Sem banco. Rodar: npx jest test/geral/parametros_separacao
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', banco: (n) => `x_${n}`, config: () => '', multiEmpresa: () => false }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ listar: jest.fn(async () => []), validar: jest.fn(async () => []) }));
jest.mock('../../services/etiquetas/modelos', () => ({
	listar: jest.fn(async ({ origem }) => ({
		data: origem === 'PEDIDO'
			? [
				{ id: 1, nome: 'Correios - pedido (por volume)', origem: 'PEDIDO', unidade: 'VOLUME', padrao: 'S', filial: null },
				{ id: 6, nome: 'Endereçamento - Pimaco', origem: 'PEDIDO', unidade: 'DOCUMENTO', padrao: 'N', filial: null },
			]
			: [{ id: 3, nome: 'DANFE simplificado', origem: 'FATURAMENTO', unidade: 'VOLUME', padrao: 'S', filial: null }],
	})),
}));

const principal = require('../../databases/sq_principal');
const { todos } = require('../../utils/parametros_catalogo');
const { _teste: t } = require('../../controllers/parametro/parametros_sistema');

const cat = todos('empresa');

describe('catálogo', () => {
	test('os parâmetros da separação e da conferência, por empresa, com rótulo e explicação', () => {
		expect(cat.habilitar_separacao_caixa).toMatchObject({ tipo: 'sn', padrao: 'S', tabela: 'empresa_parametros', rotulo: 'Separação com carrinho obrigatória' });
		expect(cat.status_separacao).toMatchObject({ tipo: 'status_lista', padrao: '', tabela: 'empresa_param_status_separacao', rotulo: 'Status disponíveis para separação (aplicativo de celular)' });
		expect(cat.status_separacao.ajuda).not.toMatch(/F4|580\.04/);
		expect(cat.status_conferencia).toMatchObject({ tipo: 'status_lista', padrao: '', tabela: 'empresa_param_status_conferencia', rotulo: 'Status disponíveis para conferência (SAX Separação)' });
		expect(cat.status_conferencia.ajuda).toMatch(/F4/);
		expect(cat.status_conferencia.ajuda).toMatch(/580\.04/);
		expect(cat.status_conferencia.ajuda).toMatch(/Em branco, todos os pedidos liberados/);
		expect(cat.etiqueta_modelo_separacao).toMatchObject({ tipo: 'etiqueta_modelo', etiqueta: { origem: 'PEDIDO', unidade: 'VOLUME' } });
		expect(cat.habilitar_separacao_caixa.ajuda).toMatch(/Sim: o separador precisa ler o carrinho/);
	});
});

describe('status disponíveis (lista)', () => {
	test('aceita lista ou texto; ordena e tira repetidos; vazio = todos', () => {
		expect(t.validar(cat, { status_separacao: '3, 1' }).valores.status_separacao).toBe('1,3');
		expect(t.validar(cat, { status_separacao: [2, '7'] }).valores.status_separacao).toBe('2,7');
		expect(t.validar(cat, { status_separacao: '' }).valores.status_separacao).toBe('');
		expect(t.validar(cat, { status_separacao: '1,x' }).problemas[0]).toMatch(/escolha os status/);
		expect(t.legivel(cat.status_separacao, '')).toBe('Todos os status');
		expect(t.legivel(cat.status_separacao, '1,3')).toBe('1, 3');
		expect(t.normalizar({ status_separacao: cat.status_separacao }, { status_separacao: '5,2' }).status_separacao).toBe('2,5');
		expect(t.validar(cat, { status_conferencia: '9,4' }).valores.status_conferencia).toBe('4,9');
		expect(t.legivel(cat.status_conferencia, '')).toBe('Todos os status');
	});
	test('valores: cada lista lê a sua tabela (sem as linhas nulas)', async () => {
		principal.query.mockImplementation(async (sql) => {
			if (/SHOW TABLES/.test(sql)) return [{ t: 1 }];
			if (/FROM empresa_param_status_separacao/.test(sql)) return [{ empresa_id: 1, status_id: 1 }, { empresa_id: 1, status_id: 3 }];
			if (/FROM empresa_param_status_conferencia/.test(sql)) return [{ empresa_id: 1, status_id: 7 }];
			return [];
		});
		const v = (await t.valoresWeb({ status_separacao: cat.status_separacao, status_conferencia: cat.status_conferencia }, [1]))(1);
		expect(v).toEqual({ status_separacao: '1,3', status_conferencia: '7' });
		expect(principal.query.mock.calls.filter(([sql]) => /status_id IS NOT NULL/.test(sql))).toHaveLength(2);
		principal.query.mockReset();
		principal.query.mockImplementation(async () => []);
	});
	test('sem a tabela da conferência (script não aplicado), a lista vem vazia (todos)', async () => {
		principal.query.mockImplementation(async (sql) => (/SHOW TABLES LIKE 'empresa_param_status_separacao'/.test(sql) ? [{ t: 1 }] : /FROM empresa_param_status_separacao/.test(sql) ? [{ empresa_id: 2, status_id: 5 }] : []));
		const v = (await t.valoresWeb({ status_separacao: cat.status_separacao, status_conferencia: cat.status_conferencia }, [2]))(2);
		expect(v).toEqual({ status_separacao: '5', status_conferencia: '' });
		principal.query.mockReset();
		principal.query.mockImplementation(async () => []);
	});
	test('opções: status ativos e os gravados mesmo inativos', async () => {
		principal.query.mockResolvedValueOnce([
			{ codigo: 1, descricao: 'Aguardando aprovação', situacao: 'True' },
			{ codigo: 14, descricao: 'Cancelado', situacao: 'False' },
			{ codigo: 15, descricao: 'Devolvido', situacao: 'False' },
		]);
		const [a] = await t.comOpcoesDeStatus([{ empresa: [{ chave: 'status_separacao', tipo: 'status_lista' }] }], { status_separacao: '14' });
		expect(a.empresa[0].opcoes).toEqual({ 1: '1 - Aguardando aprovação', 14: '14 - Cancelado (inativo)' });
	});
});

describe('modelo de etiqueta por origem e unidade', () => {
	test('separação lista só os de pedido por volume; faturamento continua com os de faturamento', async () => {
		const assuntos = [{ empresa: [
			{ chave: 'etiqueta_modelo_separacao', tipo: 'etiqueta_modelo', etiqueta: cat.etiqueta_modelo_separacao.etiqueta },
			{ chave: 'etiqueta_modelo_faturar', tipo: 'etiqueta_modelo' },
		] }];
		const [a] = await t.comOpcoesDeEtiqueta(assuntos, 1, {});
		expect(a.empresa[0].opcoes).toEqual({ 0: 'Modelo padrão de pedido por volume (hoje: Correios - pedido (por volume))', 1: '1 - Correios - pedido (por volume) (todas as empresas)' });
		expect(Object.keys(a.empresa[1].opcoes)).toEqual(['0', '3']);
		expect(t.legivel(cat.etiqueta_modelo_separacao, null)).toBe('Modelo padrão de pedido por volume');
		expect(t.validar(cat, { etiqueta_modelo_separacao: '0' }).valores.etiqueta_modelo_separacao).toBeNull();
	});
});

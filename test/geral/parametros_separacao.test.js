/*
 * Parâmetros da empresa do assunto "Separação e conferência de pedidos" (utils/parametros_catalogo.js) na tela
 * Empresas > Parâmetros da empresa > Regras das telas (controllers/parametro/parametros_sistema.js): carrinho
 * obrigatório (S/N), status disponíveis (lista de status, tabela empresa_param_status_separacao) e modelo de etiqueta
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
	test('os três parâmetros da separação, por empresa, com rótulo e explicação', () => {
		expect(cat.habilitar_separacao_caixa).toMatchObject({ tipo: 'sn', padrao: 'S', tabela: 'empresa_parametros', rotulo: 'Separação com carrinho obrigatória' });
		expect(cat.status_separacao).toMatchObject({ tipo: 'status_lista', tabela: 'empresa_param_status_separacao', rotulo: 'Status disponíveis para separação (aplicativo e SAX Separação)' });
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

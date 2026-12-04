const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Cadastros da Integração Xkey Marketplace (Plug4Market) no SAX desktop (_Shared/integracoes/Plug4Market):
 *   categorias     TFormCategoriasXPlug4Market / TFormCadCategoriasXPlug4Market       principal.categoria_plug4market
 *   subcategorias  TFormSubCategoriasXPlug4Market / TFormCadSubCategoriasXPlug4Market principal.subcategoria_plug4market
 *   canais         TFrmCanaisVendasPlug4Market / TFrmCadCanaisVendasPlug4Market       principal.canais_vendas_plug4market
 *
 * Cada definição descreve a tabela (apelido "x"), os campos (coluna, tipo, obrigatório, tamanho, opções, padrão do
 * desktop), a busca por texto, a ordem padrão, as junções da listagem, onde o registro é usado (conferido na exclusão)
 * e as permissões (as categorias e subcategorias não têm permissão no desktop: vale o login).
 *
 * Tipos de campo: texto, inteiro, data, sn (S/N), opcao (lista fixa), referencia (código de outro cadastro).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const ATIVO = { coluna: 'ATIVO', rotulo: 'Ativo', tipo: 'sn', padrao: 'S' };
const DATA_CADASTRO = { coluna: 'DATA_CADASTRO', rotulo: 'Data de cadastro', tipo: 'data', padrao: 'hoje' };
const XKEY_ID = { coluna: 'PLUG4MARKET_ID', rotulo: 'Id MaestriaTech Marketplace', tipo: 'texto', max: 50, ajuda: 'Código da categoria no MaestriaTech Marketplace.' };

const DEFINICOES = {
	categorias: {
		chave: 'categorias', singular: 'categoria', plural: 'categorias', novo: 'Nova categoria', titulo: 'Categorias MaestriaTech Marketplace',
		entidade: 'Categoria MaestriaTech Marketplace', tabela: () => `${PRI()}.categoria_plug4market`, tabelaLog: 'categoria_plug4market',
		campos: {
			descricao: { coluna: 'DESCRICAO', rotulo: 'Descrição', tipo: 'texto', max: 50, obrigatorio: true },
			ativo: ATIVO,
			xkey_id: XKEY_ID,
			data_cadastro: DATA_CADASTRO,
		},
		busca: { texto: ['x.DESCRICAO'], numero: ['x.ID'] },
		ordem: 'x.DESCRICAO, x.ID',
		usos: () => [
			{ chave: 'subcategorias', rotulo: 'subcategoria(s)', sql: `(SELECT COUNT(*) FROM ${PRI()}.subcategoria_plug4market s WHERE s.CATEGORIA_PLUG4MARKET_ID = x.ID)` },
		],
		permissoes: null,
	},
	subcategorias: {
		chave: 'subcategorias', singular: 'subcategoria', plural: 'subcategorias', novo: 'Nova subcategoria', titulo: 'SubCategorias MaestriaTech Marketplace',
		entidade: 'Subcategoria MaestriaTech Marketplace', tabela: () => `${PRI()}.subcategoria_plug4market`, tabelaLog: 'subcategoria_plug4market',
		campos: {
			categoria: {
				coluna: 'CATEGORIA_PLUG4MARKET_ID', rotulo: 'Categoria', tipo: 'referencia', obrigatorio: true,
				referencia: { tabela: () => `${PRI()}.categoria_plug4market`, codigo: 'ID', nome: 'DESCRICAO', cadastro: 'categorias', extra: 'categoria_nome' },
			},
			descricao: { coluna: 'DESCRICAO', rotulo: 'Descrição', tipo: 'texto', max: 50, obrigatorio: true },
			ativo: ATIVO,
			xkey_id: { ...XKEY_ID, ajuda: 'Código da subcategoria no MaestriaTech Marketplace.' },
			data_cadastro: DATA_CADASTRO,
		},
		busca: { texto: ['x.DESCRICAO', 'c.DESCRICAO'], numero: ['x.ID'] },
		juncoes: () => `LEFT JOIN ${PRI()}.categoria_plug4market c ON c.ID = x.CATEGORIA_PLUG4MARKET_ID`,
		extras: { categoria_nome: 'c.DESCRICAO' },
		ordem: 'x.DESCRICAO, x.ID',
		usos: () => [],
		permissoes: null,
	},
	canais: {
		chave: 'canais', singular: 'canal de venda', plural: 'canais de venda', novo: 'Novo canal de venda', titulo: 'Canais Vendas MaestriaTech Marketplace',
		entidade: 'Canal de Venda MaestriaTech Marketplace', tabela: () => `${PRI()}.canais_vendas_plug4market`, tabelaLog: 'canais_vendas_plug4market',
		campos: {
			codigo_marketplace: {
				coluna: 'CANAL_VENDA_ID', rotulo: 'Código MaestriaTech Marketplace', tipo: 'inteiro', obrigatorio: true,
				ajuda: 'Código do canal no MaestriaTech Marketplace (o mesmo código pode ter mais de um cadastro, como o Mercado Livre clássico e premium).',
			},
			descricao: { coluna: 'DESCRICAO', rotulo: 'Descrição', tipo: 'texto', max: 255, obrigatorio: true },
			ativo: ATIVO,
			tipo_listagem: {
				coluna: 'TIPO_LISTAGEM', rotulo: 'Tipo de listagem (Mercado Livre)', tipo: 'opcao', padrao: 'NENHUM',
				opcoes: { NENHUM: 'Nenhum', CLASSICO: 'Clássico', PREMIUM: 'Premium' },
			},
			tabela_preco: {
				coluna: 'TABELA_PRECO_ID', rotulo: 'Tabela de preço do produto', tipo: 'referencia',
				referencia: { tabela: () => `${PUB()}.tab_precos`, codigo: 'CODIGO', nome: 'DESCRICAO', cadastro: 'tabelas_preco', extra: 'tabela_preco_nome' },
			},
			importar_frete: { coluna: 'IMPORTAR_VALOR_FRETE_PEDIDOS', rotulo: 'Importar valor do frete nos pedidos', tipo: 'sn', padrao: 'S' },
		},
		busca: { texto: ['x.DESCRICAO'], numero: ['x.CANAL_VENDA_ID'] },
		juncoes: () => `LEFT JOIN ${PUB()}.tab_precos tp ON tp.CODIGO = x.TABELA_PRECO_ID`,
		extras: { tabela_preco_nome: 'tp.DESCRICAO' },
		ordem: 'x.CANAL_VENDA_ID, x.ID',
		// Os vínculos guardam o ID do cadastro (os pedidos guardam o código do marketplace e não entram aqui)
		usos: () => [
			{ chave: 'integracoes', rotulo: 'parâmetro(s) da integração', tabela: 'integracao_plug4market_canais', banco: 'principal', sql: `(SELECT COUNT(*) FROM ${PRI()}.integracao_plug4market_canais u WHERE u.CANAL_VENDA_ID = x.ID)` },
			{ chave: 'faturamentos', rotulo: 'faturamento(s) de pedido', tabela: 'faturamento_pedido_plug4market', banco: 'principal', sql: `(SELECT COUNT(*) FROM ${PRI()}.faturamento_pedido_plug4market u WHERE u.CANAL_VENDA_ID = x.ID)` },
			{ chave: 'produtos', rotulo: 'produto(s)', tabela: 'produto_plug4market_canais', banco: 'publico', sql: `(SELECT COUNT(*) FROM ${PUB()}.produto_plug4market_canais u WHERE u.CANAL_VENDA_ID = x.ID)` },
			{ chave: 'grades', rotulo: 'grade(s)', tabela: 'grade_plug4market_canais', banco: 'publico', sql: `(SELECT COUNT(*) FROM ${PUB()}.grade_plug4market_canais u WHERE u.CANAL_VENDA_ID = x.ID)` },
			{ chave: 'padronizados', rotulo: 'padronizado(s)', tabela: 'padronizado_plug4market_canais', banco: 'publico', sql: `(SELECT COUNT(*) FROM ${PUB()}.padronizado_plug4market_canais u WHERE u.CANAL_VENDA_ID = x.ID)` },
		],
		permissoes: { acessar: '489.01', novo: '489.02', alterar: '489.03', excluir: '489.04' },
	},
};

/** Definição de um cadastro, ou null. */
const definicao = (chave) => DEFINICOES[chave] || null;

module.exports = { DEFINICOES, definicao, PRI, PUB };

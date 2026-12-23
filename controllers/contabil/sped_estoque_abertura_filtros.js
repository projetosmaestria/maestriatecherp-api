const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { TIPOS } = require('../../utils/produto_tipos');
const competenciaFiltros = require('./competencia_filtros');
const { DESCRICOES, MOTIVOS } = require('../../services/sped_contribuicoes/estoque_abertura/regras');

/*
 * Filtro avançado e colunas da grid do Estoque de abertura da CBS. A listagem (services/sped_contribuicoes/estoque_abertura/
 * consulta.js) usa principal.sped_contrib_estoque_item com o apelido "i", a empresa ("e"), o produto ("p") e quem conferiu
 * ("u"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const SITUACOES = { CONFERIR: 'Para conferir', SUGERIDO: 'Sugerido', CONFERIDO: 'Conferido' };
const ORIGENS = { MERCADO_INTERNO: 'Mercado interno', IMPORTACAO: 'Importação' };
const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	CREDITO: '(i.VALOR_PIS + i.VALOR_COFINS)',
	JUNCOES: () => `LEFT JOIN ${bancoEmpresa.banco('principal')}.empresas e ON e.FILIAL = i.FILIAL
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend u ON u.CODIGO = i.ID_USUARIO`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
		codigo_produto: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', sql: 'i.PRODUTO' },
		ncm: { rotulo: 'NCM (só números)', grupo: 'Produto', tipo: 'texto', sql: 'i.NCM' },
		tipo_produto: { rotulo: 'Tipo do produto', grupo: 'Produto', tipo: 'lista', sql: 'i.TIPO_PRODUTO' },
		filial: { rotulo: 'Empresa', grupo: 'Produto', tipo: 'lista', sql: 'i.FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Conferência', tipo: 'lista', valorTexto: true, sql: 'i.SITUACAO' },
		descricao_estoque: { rotulo: 'Descrição do estoque', grupo: 'Conferência', tipo: 'lista', valorTexto: true, sql: "COALESCE(i.DESCRICAO_ESTOQUE, 'FORA')" },
		motivo: { rotulo: 'Motivo sem direito', grupo: 'Conferência', tipo: 'lista', valorTexto: true, sql: "COALESCE(i.MOTIVO, '')" },
		com_direito: { rotulo: 'Tem direito ao crédito', grupo: 'Conferência', tipo: 'sn', sql: "IF(i.VALOR_BASE > 0, 'S', 'N')" },
		observacao: { rotulo: 'Observação', grupo: 'Conferência', tipo: 'texto', sql: "COALESCE(i.OBSERVACAO, '')" },
		conferido_por: { rotulo: 'Conferido por', grupo: 'Conferência', tipo: 'texto', sql: "COALESCE(u.NOME, '')" },
		origem_compra: { rotulo: 'Origem da compra', grupo: 'Compra', tipo: 'lista', valorTexto: true, sql: 'i.ORIGEM_COMPRA' },
		tem_compra: { rotulo: 'Tem nota de compra', grupo: 'Compra', tipo: 'sn', sql: "IF(i.COMPRAS IS NULL OR i.COMPRAS = '[]', 'N', 'S')" },
		quantidade: { rotulo: 'Quantidade', grupo: 'Valores', tipo: 'numero', sql: 'i.QUANTIDADE' },
		custo: { rotulo: 'Custo do inventário', grupo: 'Valores', tipo: 'numero', sql: 'i.CUSTO' },
		valor_inventario: { rotulo: 'Valor no inventário', grupo: 'Valores', tipo: 'numero', sql: 'i.VALOR_INVENTARIO' },
		valor_estoque: { rotulo: 'Valor do estoque', grupo: 'Valores', tipo: 'numero', sql: 'i.VALOR_ESTOQUE' },
		valor_sem_direito: { rotulo: 'Valor sem direito', grupo: 'Valores', tipo: 'numero', sql: 'i.VALOR_SEM_DIREITO' },
		valor_devolvido: { rotulo: 'Valor devolvido', grupo: 'Valores', tipo: 'numero', sql: 'i.VALOR_DEVOLVIDO' },
		valor_base: { rotulo: 'Base do crédito', grupo: 'Valores', tipo: 'numero', sql: 'i.VALOR_BASE' },
		credito: { rotulo: 'Crédito', grupo: 'Valores', tipo: 'numero', sql: SQL.CREDITO },
	};
}

/* Colunas da grid. Tipos próprios (desenhados no front): produto, direito (descrição do estoque e motivo) e situacao_item. */
function colunas() {
	return {
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'produto_nome', ordem: 'produto' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Valores', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		valor_estoque: { rotulo: 'Valor do estoque', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_estoque', ordem: 'valor_estoque' },
		valor_base: { rotulo: 'Base do crédito', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_base', ordem: 'valor_base' },
		descricao_estoque: { rotulo: 'Descrição do estoque', grupo: 'Conferência', tipo: 'direito', padrao: true, dado: 'descricao_nome', ordem: 'descricao_estoque' },
		situacao: { rotulo: 'Situação', grupo: 'Conferência', tipo: 'situacao_item', padrao: true, dado: 'situacao_nome', ordem: 'situacao' },
		credito: { rotulo: 'Crédito', grupo: 'Valores', tipo: 'moeda', dado: 'credito', ordem: 'credito' },
		empresa: { rotulo: 'Empresa', grupo: 'Produto', tipo: 'texto', dado: 'empresa', ordem: 'empresa' },
		ncm: { rotulo: 'NCM', grupo: 'Produto', tipo: 'texto', dado: 'ncm', ordem: 'ncm' },
		tipo_produto: { rotulo: 'Tipo do produto', grupo: 'Produto', tipo: 'texto', dado: 'tipo_nome', ordem: 'tipo_produto' },
		custo: { rotulo: 'Custo do inventário', grupo: 'Valores', tipo: 'moeda', dado: 'custo', ordem: 'custo' },
		custo_insumos: { rotulo: 'Custo de matéria-prima e embalagem', grupo: 'Valores', tipo: 'moeda', dado: 'custo_insumos', ordem: 'custo_insumos' },
		valor_inventario: { rotulo: 'Valor no inventário', grupo: 'Valores', tipo: 'moeda', dado: 'valor_inventario', ordem: 'valor_inventario' },
		valor_sem_direito: { rotulo: 'Valor sem direito', grupo: 'Valores', tipo: 'moeda', dado: 'valor_sem_direito', ordem: 'valor_sem_direito' },
		valor_devolvido: { rotulo: 'Valor devolvido', grupo: 'Valores', tipo: 'moeda', dado: 'valor_devolvido', ordem: 'valor_devolvido' },
		motivo: { rotulo: 'Motivo sem direito', grupo: 'Conferência', tipo: 'texto', dado: 'motivo_nome', ordem: 'motivo' },
		origem_compra: { rotulo: 'Origem da compra', grupo: 'Compra', tipo: 'texto', dado: 'origem_nome', ordem: 'origem_compra' },
		notas: { rotulo: 'Notas de compra', grupo: 'Compra', tipo: 'texto', dado: 'notas' },
		observacao: { rotulo: 'Observação', grupo: 'Conferência', tipo: 'texto', dado: 'observacao', ordem: 'observacao' },
		conferido_por: { rotulo: 'Conferido por', grupo: 'Conferência', tipo: 'texto', dado: 'conferido_por', ordem: 'conferido_por' },
	};
}

const condicao = (campo, operador, valor) => ({ op: 'E', itens: [{ campo, operador, ...(valor === undefined ? {} : { valor }) }] });
const ATALHOS = [
	{ nome: 'Compra sem prova da tributação', definicao: condicao('motivo', 'em', ['SEM_PROVA_TRIBUTACAO']) },
	{ nome: 'Sem compra registrada', definicao: condicao('motivo', 'em', ['SEM_COMPRA']) },
	{ nome: 'Produto acabado sem o custo dos insumos', definicao: condicao('motivo', 'em', ['INFORMAR_INSUMOS']) },
	{ nome: 'ST e monofásicos', definicao: condicao('descricao_estoque', 'em', ['MEDICAMENTOS', 'VEICULOS_AUTOPECAS_PNEUS', 'MOTOCICLETAS', 'CIGARROS']) },
	{ nome: 'Importados', definicao: condicao('origem_compra', 'em', ['IMPORTACAO']) },
];

async function permitido() {
	return () => true;
}

const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const nomesDescricoes = () => Object.fromEntries(Object.entries(DESCRICOES).map(([k, d]) => [k, `${d.codigo} - ${d.nome}`]));

/** GET /contabil_sped_estoque_abertura/filtros. */
async function catalogo(req) {
	const opcoes = { filial: await competenciaFiltros.empresas(req), situacao: lista(SITUACOES), motivo: lista(MOTIVOS), origem_compra: lista(ORIGENS), tipo_produto: lista(TIPOS), descricao_estoque: [...lista(nomesDescricoes()), { valor: 'FORA', texto: 'Fora do arquivo' }] };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, SITUACOES, ORIGENS, campos, colunas, permitido, catalogo, ATALHOS, lista, nomesDescricoes };

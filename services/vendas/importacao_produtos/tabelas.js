/*
 * Valores fixos da Importação de Produtos (SAX desktop: _Shared/uFrmImportarProdutos.pas, TFrmImportarProdutos) e o
 * leiaute da planilha modelo da wiki (PlanilhaModeloWiki.xls, aba "produtos2").
 */

/**
 * Permissões. O desktop não pedia nenhuma; a web exige a de incluir produto (009.02) e, só quando a planilha cria o
 * cadastro, as de incluir grupo, subgrupo e marca.
 */
const PERMISSOES = { acessar: '009.02', grupo: '011.02', subgrupo: '012.02', marca: '010.02' };
const NOMES_PERMISSOES = {
	'009.02': 'Produtos - Cadastro > Novo', '011.02': 'Produtos - Grupos > Novo', '012.02': 'Produtos - Subgrupos > Novo', '010.02': 'Produtos - Marcas > Novo',
};

/** Colunas da planilha (A..O), na ordem do modelo. */
const COLUNAS = [
	{ campo: 'descricao', titulo: 'DESCRICAO DO PRODUTO' },
	{ campo: 'descricao_reduzida', titulo: 'DESCRICAO RES' },
	{ campo: 'identificacao1', titulo: 'IDENT 1' },
	{ campo: 'identificacao2', titulo: 'IDENTIFICACAO 2' },
	{ campo: 'codigo_barras', titulo: 'COD. BARRA' },
	{ campo: 'unidade', titulo: 'UNIDADE' },
	{ campo: 'unidade_descricao', titulo: 'UNIDADE DESCRIÇÃO' },
	{ campo: 'grupo', titulo: 'GRUPO' },
	{ campo: 'subgrupo', titulo: 'SUBGRUPO' },
	{ campo: 'marca', titulo: 'MARCA' },
	{ campo: 'tipo', titulo: 'TIPO DE PRODUTO' },
	{ campo: 'ncm', titulo: 'COD.NCM' },
	{ campo: 'quantidade', titulo: 'QUANTIDADE' },
	{ campo: 'custo', titulo: 'CUSTO MEDIO' },
	{ campo: 'preco', titulo: 'P.VENDA' },
];

/** Tipos de produto (cad_prod.TIPO), coluna K da planilha (a lista do desktop e da wiki). */
const TIPOS = {
	0: 'Consumível', 1: 'Matéria-prima', 2: 'Material de consumo', 3: 'Material de montagem', 4: 'Material p/ constr./refor.',
	5: 'Material p/ escritório', 6: 'Patrimônio', 7: 'Produto acabado', 8: 'Produto para revenda', 9: 'Produto para locação',
	10: 'Mão de Obra', 11: 'Maquina/Ferramenta',
};

/** Tamanhos das colunas de destino (cortes do desktop). */
const TAMANHOS = { descricao: 150, descricao_reduzida: 60, identificacao: 80, outro_codigo: 150, codigo_barras: 80, sigla: 10, nome: 50 };

/** Linhas por importação. */
const LIMITE_LINHAS = 5000;

module.exports = { PERMISSOES, NOMES_PERMISSOES, COLUNAS, TIPOS, TAMANHOS, LIMITE_LINHAS };

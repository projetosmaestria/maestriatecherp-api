const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid de Padronizados. A listagem é SQL direto sobre publico.cad_padr
 * (apelido "p"), de um tipo por vez: produtos (PROD_SERV = 'P') ou serviços ('S'). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');

const QTD_ITENS = () => `(SELECT COUNT(*) FROM ${PUB()}.ite_padr i WHERE i.PADRONIZADO = p.CODIGO)`;
const QTD_FOTOS = () => `(SELECT COUNT(*) FROM ${PUB()}.fotos_padronizados f WHERE f.PADRONIZADO = p.CODIGO)`;
// Uso em vendas: os de produtos nos itens de orçamento/pedido e de nota; os de serviços nos serviços do orçamento
const EM_VENDAS = (tipo = 'P') => (tipo === 'S'
	? `IF(EXISTS (SELECT 1 FROM ${PRI()}.ser_orca o WHERE o.PADRONIZADO = p.CODIGO), 'S', 'N')`
	: `IF(EXISTS (SELECT 1 FROM ${PRI()}.pro_orca o WHERE o.PADRONIZADO = p.CODIGO) OR EXISTS (SELECT 1 FROM ${PRI()}.mvto_produtos m WHERE m.PADRONIZADO = p.CODIGO), 'S', 'N')`);
const ECOMMERCE = "IF(TRIM(IFNULL(p.DESCRICAO_ECOMMERCE, '')) <> '' OR LENGTH(IFNULL(p.INFORMACAO_HTML, '')) > 0, 'S', 'N')";
const ANUNCIO_PLUG4MARKET = () => `IF(EXISTS (SELECT 1 FROM ${PUB()}.padronizado_plug4market_anuncio a WHERE a.PADRONIZADO_ID = p.CODIGO AND a.INTEGRAR_PLUG4MARKET = 'S'), 'S', 'N')`;
const MARCA = 'TRIM(ma.DESCRICAO)';
const GRUPO = 'TRIM(gr.NOME)';
const SUBGRUPO = 'TRIM(sg.DESCRICAO)';
const HTML = 'CONVERT(CONVERT(p.INFORMACAO_HTML USING latin1) USING utf8)';

const FROM = () => `FROM ${PUB()}.cad_padr p
	LEFT JOIN ${PUB()}.cad_pmar ma ON ma.CODIGO = p.MARCA_ID AND p.MARCA_ID > 0
	LEFT JOIN ${PUB()}.cad_pgru gr ON gr.CODIGO = p.GRUPO_ID AND p.GRUPO_ID > 0
	LEFT JOIN ${PUB()}.subgrupos sg ON sg.COD_GRUPO = p.GRUPO_ID AND sg.CODIGO = p.SUBGRUPO_ID AND p.SUBGRUPO_ID > 0`;

/** "Contém o produto" / "Contém o serviço" do filtro avançado. */
const itemContido = (tipo) => (tipo === 'S'
	? { servico: { rotulo: 'Contém o serviço', grupo: 'Itens', tipo: 'lista', sql: 'p.CODIGO', busca: { endpoint: '/servico/busca', titulo: 'Selecionar serviço' }, emLista: (valores) => `EXISTS (SELECT 1 FROM ${PUB()}.ite_padr i WHERE i.PADRONIZADO = p.CODIGO AND i.PROD_SERV IN (${valores}))` } }
	: { produto: { rotulo: 'Contém o produto', grupo: 'Itens', tipo: 'lista', sql: 'p.CODIGO', busca: { endpoint: '/produto/', titulo: 'Selecionar produto' }, emLista: (valores) => `EXISTS (SELECT 1 FROM ${PUB()}.ite_padr i WHERE i.PADRONIZADO = p.CODIGO AND i.PROD_SERV IN (${valores}))` } });

/** Campos do filtro avançado do tipo ('P' produtos, 'S' serviços). */
function campos(tipo = 'P') {
	return {
		codigo: { rotulo: 'Código', grupo: 'Padronizado', tipo: 'numero', sql: 'p.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Padronizado', tipo: 'texto', sql: 'p.DESCRICAO' },
		identificacao: { rotulo: 'Identificação', grupo: 'Padronizado', tipo: 'texto', sql: 'p.IDENTIFICACAO' },
		cadastro: { rotulo: 'Data de cadastro', grupo: 'Padronizado', tipo: 'data', sql: "IF(p.DATA_CADASTRO > '1900-01-01', p.DATA_CADASTRO, NULL)" },
		valor_total: { rotulo: 'Valor total', grupo: 'Padronizado', tipo: 'numero', unidade: 'R$', sql: 'p.VALOR_TOTAL' },
		ativo: { rotulo: 'Ativo', grupo: 'Padronizado', tipo: 'sn', sql: "IF(p.ATIVO = 'N', 'N', 'S')" },
		permitir_venda_sax: { rotulo: 'Permite venda no MaestriaTech', grupo: 'Padronizado', tipo: 'sn', sql: "IF(p.PERMITIR_VENDA_SAX = 'N', 'N', 'S')" },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Padronizado', tipo: 'texto', sql: 'p.NUM_FABRICANTE' },
		numero_original: { rotulo: 'Nº original', grupo: 'Padronizado', tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
		outro_codigo: { rotulo: 'Outro código', grupo: 'Padronizado', tipo: 'texto', sql: 'p.OUTRO_COD' },
		em_vendas: { rotulo: tipo === 'S' ? 'Usado em orçamentos' : 'Usado em orçamentos ou notas', grupo: 'Padronizado', tipo: 'sn', sql: EM_VENDAS(tipo), ajuda: tipo === 'S' ? 'Lançado em algum orçamento.' : 'Lançado em algum orçamento/pedido ou nota fiscal.' },

		qtd_itens: { rotulo: 'Quantidade de itens', grupo: 'Itens', tipo: 'numero', sql: QTD_ITENS() },
		...itemContido(tipo),

		marca: { rotulo: 'Marca', grupo: 'Classificação', tipo: 'lista', sql: 'p.MARCA_ID', busca: { endpoint: '/marca/', titulo: 'Selecionar marca' } },
		grupo_produto: { rotulo: 'Grupo', grupo: 'Classificação', tipo: 'lista', sql: 'p.GRUPO_ID', busca: { endpoint: '/grupo/', titulo: 'Selecionar grupo' } },
		classificacao_fiscal: { rotulo: 'Classificação fiscal (código)', grupo: 'Classificação', tipo: 'numero', sql: 'p.CLASSIFICACAO_FISCAL_ID' },
		peso: { rotulo: 'Peso (kg)', grupo: 'Classificação', tipo: 'numero', sql: 'IFNULL(p.PESO, 0)' },
		garantia: { rotulo: 'Garantia (meses)', grupo: 'Classificação', tipo: 'numero', sql: 'p.GARANTIA' },

		qtd_fotos: { rotulo: 'Quantidade de fotos', grupo: 'E-commerce', tipo: 'numero', sql: QTD_FOTOS() },
		ecommerce: { rotulo: 'Com descrição ou informação para o e-commerce', grupo: 'E-commerce', tipo: 'sn', sql: ECOMMERCE },
		destacar: { rotulo: 'Destacar no site', grupo: 'E-commerce', tipo: 'sn', sql: "IF(p.DESTACAR = 'S', 'S', 'N')" },
		integrar_wapstore: { rotulo: 'Integrar com a Wapstore', grupo: 'E-commerce', tipo: 'sn', sql: "IF(p.INTEGRAR_WAPSTORE = 'S', 'S', 'N')" },
		plug4market: { rotulo: 'Anunciado na MaestriaTech Marketplace (Plug4Market)', grupo: 'E-commerce', tipo: 'sn', sql: ANUNCIO_PLUG4MARKET() },
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, descrição, identificação, cadastro, valor) mais a
 * situação e os itens. Tipos próprios: padronizado (descrição + identificação) e ativo.
 */
function colunas(tipo = 'P') {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Padronizado', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Padronizado', tipo: 'padronizado', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Padronizado', tipo: 'data', padrao: true, dado: 'cadastro', ordem: 'cadastro' },
		qtd_itens: { rotulo: 'Itens', grupo: 'Itens', tipo: 'numero', padrao: true, dado: 'qtd_itens', ordem: 'qtd_itens' },
		valor_total: { rotulo: 'Valor total', grupo: 'Padronizado', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
		ativo: { rotulo: 'Situação', grupo: 'Padronizado', tipo: 'ativo', padrao: true, dado: 'ativo', ordem: 'ativo' },

		identificacao: { rotulo: 'Identificação', grupo: 'Padronizado', tipo: 'texto', dado: 'identificacao', ordem: 'identificacao' },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Padronizado', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_FABRICANTE), '')" },
		numero_original: { rotulo: 'Nº original', grupo: 'Padronizado', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_ORIGINAL), '')" },
		outro_codigo: { rotulo: 'Outro código', grupo: 'Padronizado', tipo: 'texto', sql: "NULLIF(TRIM(p.OUTRO_COD), '')" },
		marca: { rotulo: 'Marca', grupo: 'Classificação', tipo: 'texto', sql: MARCA },
		grupo_produto: { rotulo: 'Grupo', grupo: 'Classificação', tipo: 'texto', sql: GRUPO },
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Classificação', tipo: 'texto', sql: SUBGRUPO },
		peso: { rotulo: 'Peso (kg)', grupo: 'Classificação', tipo: 'numero', sql: 'IFNULL(p.PESO, 0)' },
		qtd_fotos: { rotulo: 'Fotos', grupo: 'E-commerce', tipo: 'numero', sql: QTD_FOTOS() },
		permitir_venda_sax: { rotulo: 'Venda no MaestriaTech', grupo: 'Padronizado', tipo: 'sn', sql: "IF(p.PERMITIR_VENDA_SAX = 'N', 'N', 'S')" },
		destacar: { rotulo: 'Destacar', grupo: 'E-commerce', tipo: 'sn', sql: "IF(p.DESTACAR = 'S', 'S', 'N')" },
		plug4market: { rotulo: 'MaestriaTech Marketplace', grupo: 'E-commerce', tipo: 'sn', sql: ANUNCIO_PLUG4MARKET() },
		em_vendas: { rotulo: 'Usado em vendas', grupo: 'Padronizado', tipo: 'sn', sql: EM_VENDAS(tipo) },
	};
}

const ORDENACOES = () => ({
	codigo: 'p.CODIGO', descricao: 'p.DESCRICAO', identificacao: 'p.IDENTIFICACAO', cadastro: 'p.DATA_CADASTRO', valor_total: 'p.VALOR_TOTAL',
	ativo: 'p.ATIVO', qtd_itens: QTD_ITENS(),
});

const ATALHOS = [
	{ nome: 'Sem foto', definicao: { op: 'E', itens: [{ campo: 'qtd_fotos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com descrição para o e-commerce', definicao: { op: 'E', itens: [{ campo: 'ecommerce', operador: 'sim' }] } },
	{ nome: 'Anunciados na MaestriaTech Marketplace', definicao: { op: 'E', itens: [{ campo: 'plug4market', operador: 'sim' }] } },
	{ nome: 'Não liberados para venda no MaestriaTech', definicao: { op: 'E', itens: [{ campo: 'permitir_venda_sax', operador: 'nao' }] } },
	{ nome: 'Nunca usados em vendas', definicao: { op: 'E', itens: [{ campo: 'em_vendas', operador: 'nao' }] } },
];

module.exports = { PUB, PRI, FROM, HTML, QTD_ITENS, QTD_FOTOS, EM_VENDAS, MARCA, GRUPO, SUBGRUPO, campos, colunas, ORDENACOES, ATALHOS };

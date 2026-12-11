const { catalogoPublico } = require('../../utils/filtro_avancado');
const { TIPOS: TIPOS_PRODUTO, sqlNomeTipo } = require('../../utils/produto_tipos');
const competenciaFiltros = require('./competencia_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > Inventário > Correção inventário SPED
 * (controllers/contabil/correcao_inventario.js). A listagem usa mvto_produtos com o apelido "m" (só TIPO 'I': as
 * diferenças do bloco K280 gravadas em Inventários e os lançamentos manuais desta tela), o inventário em
 * principal.inventarios ("i", pelo número: CHAVE_MVTO = CODIGO; mvto_produtos não tem a empresa e os inventários
 * antigos repetem o código em cada empresa, então vale o de menor ID), a empresa em principal.empresas ("e") e o
 * produto em publico.cad_prod ("p"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const { dataSql } = competenciaFiltros;
const ENT_SAI = { E: 'Entrada', S: 'Saída' };
const STATUS = { A: 'Aberto', K: 'Usado no bloco K' };
const SITUACOES_INVENTARIO = { A: 'Aberto', E: 'Encerrado', X: 'Com erro' };

const SQL = {
	EMPRESA: competenciaFiltros.SQL.EMPRESA,
	// Quantidade do produto no inventário (itens_inventario, da empresa do inventário)
	QTDE_INVENTARIO: `(SELECT it.QUANTIDADE FROM itens_inventario it WHERE it.FILIAL = i.FILIAL AND it.INVENTARIO = m.CHAVE_MVTO
		AND it.PRODUTO = m.PRODUTO LIMIT 1)`,
	ENT_SAI_NOME: `CASE m.ENT_SAI ${Object.entries(ENT_SAI).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE '' END`,
	STATUS: "IF(m.STATUS = 'K', 'K', 'A')",
	SITUACAO_INVENTARIO_NOME: `CASE i.SITUACAO ${Object.entries(SITUACOES_INVENTARIO).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE 'Não encontrado' END`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do lançamento', grupo: 'Lançamento', tipo: 'numero', sql: 'm.CODIGO' },
		ent_sai: { rotulo: 'Entrada/Saída', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'm.ENT_SAI' },
		data_mvto: { rotulo: 'Data da correção', grupo: 'Lançamento', tipo: 'data', sql: 'm.DATA_MVTO' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Lançamento', tipo: 'numero', sql: 'm.QUANTIDADE' },
		unidade: { rotulo: 'Unidade', grupo: 'Lançamento', tipo: 'texto', sql: 'm.UNIDADE' },
		fator_val: { rotulo: 'Fator de valor', grupo: 'Lançamento', tipo: 'numero', sql: 'm.FATOR_VAL' },
		fator_qtde: { rotulo: 'Fator de quantidade', grupo: 'Lançamento', tipo: 'numero', sql: 'm.FATOR_QTDE' },
		status: { rotulo: 'Situação do lançamento', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: SQL.STATUS },
		inventario: { rotulo: 'Número do inventário', grupo: 'Inventário', tipo: 'numero', sql: 'm.CHAVE_MVTO' },
		filial: { rotulo: 'Empresa', grupo: 'Inventário', tipo: 'lista', sql: 'i.FILIAL' },
		situacao_inventario: { rotulo: 'Situação do inventário', grupo: 'Inventário', tipo: 'lista', valorTexto: true, sql: "COALESCE(i.SITUACAO, '')" },
		inventario_encontrado: { rotulo: 'Inventário encontrado', grupo: 'Inventário', tipo: 'sn', sql: "IF(i.ID IS NULL, 'N', 'S')" },
		data_inicial: { rotulo: 'Data inicial do inventário', grupo: 'Inventário', tipo: 'data', sql: 'i.DATA_INICIAL' },
		data_final: { rotulo: 'Data final do inventário', grupo: 'Inventário', tipo: 'data', sql: 'i.DATA_FINAL' },
		qtde_inventario: { rotulo: 'Quantidade no inventário', grupo: 'Inventário', tipo: 'numero', sql: SQL.QTDE_INVENTARIO },
		produto: {
			rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: 'm.PRODUTO',
			busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
		},
		descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
		referencia: { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.REFERENCIA' },
		tipo_produto: { rotulo: 'Tipo do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.TIPO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): produto (descrição em destaque com o código e a
 * referência), inventario (número com a empresa), ent_sai (selo), periodo (data inicial a data final do inventário) e
 * status (selo). Os demais usam o desenho padrão do tipo.
 */
function colunas() {
	return {
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		inventario: { rotulo: 'Inventário', grupo: 'Inventário', tipo: 'inventario', padrao: true, dado: 'inventario', ordem: 'inventario' },
		data_mvto: { rotulo: 'Data da correção', grupo: 'Lançamento', tipo: 'data', padrao: true, dado: 'data_mvto', ordem: 'data_mvto' },
		ent_sai: { rotulo: 'Entrada/Saída', grupo: 'Lançamento', tipo: 'ent_sai', padrao: true, dado: 'ent_sai', ordem: 'ent_sai' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Lançamento', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		unidade: { rotulo: 'Unidade', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'unidade', ordem: 'unidade' },
		periodo: { rotulo: 'Período do inventário', grupo: 'Inventário', tipo: 'periodo', padrao: true, dado: 'data_final', ordem: 'data_final' },
		status: { rotulo: 'Situação', grupo: 'Lançamento', tipo: 'status', padrao: true, dado: 'status', ordem: 'status' },
		codigo: { rotulo: 'Lançamento', grupo: 'Lançamento', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		empresa: { rotulo: 'Empresa', grupo: 'Inventário', tipo: 'texto', dado: 'empresa_texto', ordem: 'empresa' },
		fator_val: { rotulo: 'Fator de valor', grupo: 'Lançamento', tipo: 'quantidade', dado: 'fator_val', ordem: 'fator_val' },
		fator_qtde: { rotulo: 'Fator de quantidade', grupo: 'Lançamento', tipo: 'quantidade', dado: 'fator_qtde', ordem: 'fator_qtde' },
		item: { rotulo: 'Item', grupo: 'Lançamento', tipo: 'numero', dado: 'item', ordem: 'item' },
		data_inicial: { rotulo: 'Início do inventário', grupo: 'Inventário', tipo: 'data', dado: 'data_inicial', ordem: 'data_inicial' },
		data_final: { rotulo: 'Final do inventário', grupo: 'Inventário', tipo: 'data', dado: 'data_final', ordem: 'data_final' },
		situacao_inventario: { rotulo: 'Situação do inventário', grupo: 'Inventário', tipo: 'texto', sql: SQL.SITUACAO_INVENTARIO_NOME },
		qtde_inventario: { rotulo: 'Quantidade no inventário', grupo: 'Inventário', tipo: 'quantidade', sql: SQL.QTDE_INVENTARIO },
		referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', sql: 'TRIM(p.REFERENCIA)' },
		tipo_produto: { rotulo: 'Tipo do produto', grupo: 'Produto', tipo: 'texto', sql: sqlNomeTipo('p.TIPO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Entradas', definicao: { op: 'E', itens: [{ campo: 'ent_sai', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Saídas', definicao: { op: 'E', itens: [{ campo: 'ent_sai', operador: 'em', valor: ['S'] }] } },
	{ nome: 'Produto com quantidade negativa no inventário', definicao: { op: 'E', itens: [{ campo: 'qtde_inventario', operador: 'menor', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_correcao_inventario/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			filial: await competenciaFiltros.empresas(req),
			ent_sai: Object.entries(ENT_SAI).map(([valor, texto]) => ({ valor, texto })),
			status: Object.entries(STATUS).map(([valor, texto]) => ({ valor, texto })),
			situacao_inventario: Object.entries(SITUACOES_INVENTARIO).map(([valor, texto]) => ({ valor, texto })),
			tipo_produto: Object.entries(TIPOS_PRODUTO).map(([valor, texto]) => ({ valor: Number(valor), texto: `${valor} - ${texto}` })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da correção do inventário SPED:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { ENT_SAI, STATUS, SITUACOES_INVENTARIO, SQL, campos, colunas, permitido, catalogo, empresas: competenciaFiltros.empresas, dataSql };

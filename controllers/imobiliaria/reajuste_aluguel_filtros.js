const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Reajuste anual de aluguel (controllers/imobiliaria/reajuste_aluguel.js).
 * A listagem é SQL sobre principal.reajuste_aluguel com o apelido "R"; os totais da lista (locações, imóveis, valores)
 * saem de mvto_reajustes. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const publico = locacaoFiltros.publico;
const financeiro = locacaoFiltros.financeiro;
const dataSql = locacaoFiltros.dataSql;
const dataValida = locacaoFiltros.dataValida;

// Expressões (apelido R = reajuste)
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = R.LIG_ID_FILIAL)",
	indice: () => `(SELECT TRIM(i.DESCRICAO) FROM ${financeiro()}.indice_financeiro i WHERE i.ID = R.LIG_ID_INDICE_FINANCEIRO)`,
	locacoes: () => '(SELECT COUNT(DISTINCT m.LIG_ID_LOCACAO) FROM mvto_reajustes m WHERE m.LIG_ID_REAJUSTE = R.ID_REAJUSTE)',
	imoveis: () => '(SELECT COUNT(*) FROM mvto_reajustes m WHERE m.LIG_ID_REAJUSTE = R.ID_REAJUSTE)',
	totalAnterior: () => '(SELECT COALESCE(SUM(m.VALOR_ANTERIOR), 0) FROM mvto_reajustes m WHERE m.LIG_ID_REAJUSTE = R.ID_REAJUSTE)',
	totalReajustado: () => '(SELECT COALESCE(SUM(m.VALOR_REAJUSTADO), 0) FROM mvto_reajustes m WHERE m.LIG_ID_REAJUSTE = R.ID_REAJUSTE)',
	comFiltro: () => "IF(EXISTS (SELECT 1 FROM reajuste_aluguel_filtro f WHERE f.LIG_ID_REAJUSTE = R.ID_REAJUSTE), 'S', 'N')",
	// Ano/mês como número para ordenar e comparar (ex.: 202611)
	referencia: () => '(R.ANO_REAJUSTE * 100 + R.MES_REAJUSTE)',
};

const FROM = () => 'reajuste_aluguel R';

const SITUACOES = { A: 'Em aberto', P: 'Prévia', F: 'Definitivo', C: 'Cancelado' };
const MESES = { 1: 'Janeiro', 2: 'Fevereiro', 3: 'Março', 4: 'Abril', 5: 'Maio', 6: 'Junho', 7: 'Julho', 8: 'Agosto', 9: 'Setembro', 10: 'Outubro', 11: 'Novembro', 12: 'Dezembro' };

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do reajuste', grupo: 'Reajuste', tipo: 'numero', sql: 'R.ID_REAJUSTE' },
		ano: { rotulo: 'Ano do reajuste', grupo: 'Reajuste', tipo: 'numero', sql: 'R.ANO_REAJUSTE' },
		mes: { rotulo: 'Mês do reajuste', grupo: 'Reajuste', tipo: 'lista', sql: 'R.MES_REAJUSTE' },
		situacao: { rotulo: 'Situação', grupo: 'Reajuste', tipo: 'lista', valorTexto: true, sql: "COALESCE(R.SITUACAO, 'A')" },
		filial: { rotulo: 'Empresa', grupo: 'Reajuste', tipo: 'lista', sql: 'R.LIG_ID_FILIAL' },
		indice: { rotulo: 'Índice financeiro', grupo: 'Índice', tipo: 'lista', sql: 'R.LIG_ID_INDICE_FINANCEIRO' },
		valor_indice: { rotulo: 'Variação do índice (%)', grupo: 'Índice', tipo: 'numero', sql: 'R.VALOR_INDICE' },
		indice_zero: { rotulo: 'Variação zerada', grupo: 'Índice', tipo: 'sn', sql: "IF(R.VALOR_INDICE = 0, 'S', 'N')" },
		variacao_inicial: { rotulo: 'Início do período da variação', grupo: 'Índice', tipo: 'data', sql: 'R.DATA_VARIACAO_INICIAL' },
		variacao_final: { rotulo: 'Fim do período da variação', grupo: 'Índice', tipo: 'data', sql: 'R.DATA_VARIACAO_FINAL' },
		periodo_inicial: { rotulo: 'Início do período aplicado', grupo: 'Período aplicado', tipo: 'data', sql: 'R.DATA_REAJUSTE_INICIAL' },
		periodo_final: { rotulo: 'Fim do período aplicado', grupo: 'Período aplicado', tipo: 'data', sql: 'R.DATA_REAJUSTE_FINAL' },
		locacoes: { rotulo: 'Quantidade de locações na lista', grupo: 'Lista do reajuste', tipo: 'numero', sql: SQL.locacoes() },
		imoveis: { rotulo: 'Quantidade de imóveis na lista', grupo: 'Lista do reajuste', tipo: 'numero', sql: SQL.imoveis() },
		total_anterior: { rotulo: 'Total dos valores atuais', grupo: 'Lista do reajuste', tipo: 'numero', sql: SQL.totalAnterior() },
		total_reajustado: { rotulo: 'Total dos valores reajustados', grupo: 'Lista do reajuste', tipo: 'numero', sql: SQL.totalReajustado() },
		com_filtro: { rotulo: 'Só para locações escolhidas', grupo: 'Lista do reajuste', tipo: 'sn', sql: SQL.comFiltro() },
		observacao: { rotulo: 'Observação', grupo: 'Reajuste', tipo: 'texto', sql: "COALESCE(R.OBSERVACAO, '')" },
		data_faturamento: { rotulo: 'Data da prévia ou do definitivo', grupo: 'Datas', tipo: 'data', sql: 'R.DATA_FATURAMENTO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'R.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'R.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): referencia (mês/ano por extenso + número),
 * situacao_reajuste (selo), indice (nome + variação), periodo (início a fim), empresa.
 */
function colunas() {
	return {
		referencia: { rotulo: 'Referência', grupo: 'Reajuste', tipo: 'referencia', fixa: true, padrao: true, dado: 'mes', ordem: 'referencia' },
		empresa: { rotulo: 'Empresa', grupo: 'Reajuste', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		indice: { rotulo: 'Índice', grupo: 'Índice', tipo: 'indice', fixa: true, padrao: true, dado: 'indice_nome', ordem: 'valor_indice' },
		periodo: { rotulo: 'Período aplicado', grupo: 'Período aplicado', tipo: 'periodo', padrao: true, dado: 'data_reajuste_inicial', ordem: 'periodo' },
		locacoes: { rotulo: 'Locações', grupo: 'Lista do reajuste', tipo: 'numero', padrao: true, dado: 'locacoes', ordem: 'locacoes' },
		total_anterior: { rotulo: 'Total atual', grupo: 'Lista do reajuste', tipo: 'moeda', padrao: true, dado: 'total_anterior', ordem: 'total_anterior' },
		total_reajustado: { rotulo: 'Total reajustado', grupo: 'Lista do reajuste', tipo: 'moeda', padrao: true, dado: 'total_reajustado', ordem: 'total_reajustado' },
		situacao: { rotulo: 'Situação', grupo: 'Reajuste', tipo: 'situacao_reajuste', fixa: true, padrao: true, dado: 'situacao', ordem: 'situacao' },
		imoveis: { rotulo: 'Imóveis', grupo: 'Lista do reajuste', tipo: 'numero', dado: 'imoveis', ordem: 'imoveis' },
		data_faturamento: { rotulo: 'Prévia / definitivo em', grupo: 'Datas', tipo: 'data', dado: 'data_faturamento', ordem: 'data_faturamento' },
		observacao: { rotulo: 'Observação', grupo: 'Reajuste', tipo: 'texto', dado: 'observacao', ordem: 'observacao' },
		codigo: { rotulo: 'Reajuste nº', grupo: 'Reajuste', tipo: 'codigo', dado: 'numero', ordem: 'codigo' },
		variacao: { rotulo: 'Período da variação', grupo: 'Índice', tipo: 'texto',
			sql: `CONCAT(DATE_FORMAT(${dataSql('R.DATA_VARIACAO_INICIAL')}, '%d/%m/%Y'), ' a ', DATE_FORMAT(${dataSql('R.DATA_VARIACAO_FINAL')}, '%d/%m/%Y'))` },
		com_filtro: { rotulo: 'Só locações escolhidas', grupo: 'Lista do reajuste', tipo: 'sn', sql: SQL.comFiltro() },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('R.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('R.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Ainda não aplicados (em aberto ou prévia)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A', 'P'] }] } },
	{ nome: 'Com a variação do índice zerada', definicao: { op: 'E', itens: [{ campo: 'indice_zero', operador: 'sim' }] } },
	{ nome: 'Com a lista vazia', definicao: { op: 'E', itens: [{ campo: 'imoveis', operador: 'igual', valor: 0 }] } },
	{ nome: 'Só para locações escolhidas', definicao: { op: 'E', itens: [{ campo: 'com_filtro', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 454.01). */
async function permitido() {
	return () => true;
}

/** Índices financeiros (todos: um reajuste antigo pode usar um índice hoje inativo). */
async function indices() {
	const { QueryTypes } = require('sequelize');
	const principal = require('../../databases/sq_principal');
	const linhas = await principal.query(`SELECT ID id, TRIM(DESCRICAO) nome, ATIVO ativo FROM ${financeiro()}.indice_financeiro ORDER BY DESCRICAO`,
		{ type: QueryTypes.SELECT }).catch(() => []);
	return linhas.map((l) => ({ codigo: Number(l.id), nome: l.nome || `Índice ${l.id}`, ativo: Number(l.ativo) !== 0 ? 'S' : 'N' }));
}

/** GET /reajuste_aluguel/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [empresas, listaIndices] = await Promise.all([locacaoFiltros.empresasLiberadas(req), indices()]);
		const lista = (objeto) => Object.entries(objeto).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			situacao: lista(SITUACOES),
			mes: lista(MESES),
			indice: listaIndices.map((i) => ({ valor: i.codigo, texto: i.nome })),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do reajuste de aluguel:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, indices, SQL, FROM, SITUACOES, MESES, publico, financeiro, dataSql, dataValida,
	empresasLiberadas: locacaoFiltros.empresasLiberadas,
};

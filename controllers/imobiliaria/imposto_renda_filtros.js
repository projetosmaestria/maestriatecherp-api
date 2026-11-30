const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Imposto de renda > Consulta imposto de renda
 * (services/imobiliaria/imposto_renda.js; desktop: IMOBILIARIA/forms_consulta/u_consultaOrdensIrpf.pas).
 * Uma linha por ordem IRPF (principal.ordens_irpf, apelido "O": empresa + ano-calendário + exercício), com a empresa
 * (empresas "E") e os totais do movimento do ano da empresa (mvto_irpf_dimob somado por ano + empresa, apelido "M").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const publico = locacaoFiltros.publico;
const dataSql = locacaoFiltros.dataSql;

// Totais do movimento por ano + empresa (uma leitura do índice IDX_MVTO_IRPF_DIMOB_ANO para a página inteira)
const FROM = () => `ordens_irpf O
	LEFT JOIN empresas E ON E.FILIAL = O.LIG_ID_FILIAL
	LEFT JOIN (SELECT D.EXERCICIO ano, D.LIG_ID_FILIAL filial, COUNT(*) qtd_linhas, COUNT(DISTINCT D.LIG_ID_PROPRIETARIO) qtd_proprietarios,
			COUNT(DISTINCT D.LIG_ID_LOCACAO) qtd_locacoes, COUNT(DISTINCT D.LIG_ID_LOCATARIO) qtd_locatarios,
			SUM(D.VALOR_ALUGUEL_DIMOB) aluguel_dimob, SUM(D.VALOR_TAXA_DIMOB) taxa_dimob, SUM(D.VALOR_IR_DIMOB) ir_dimob,
			SUM(D.BASE_CALCULO) base_informe, SUM(D.VALOR_IR) ir_informe, SUM(D.VALOR_TAXA) taxa_informe,
			SUM(D.EMPRESA_ASSUME = 'S') empresa_assume, MAX(D.DATA_CADASTRO) ultima_geracao
		FROM mvto_irpf_dimob D GROUP BY D.EXERCICIO, D.LIG_ID_FILIAL) M ON M.ano = O.EXERCICIO AND M.filial = O.LIG_ID_FILIAL`;

// Expressões (funções: nada que monte SQL com o banco da empresa no topo do arquivo)
const SQL = {
	empresa: () => "COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), NULLIF(TRIM(E.NOME_REDUZ), ''), TRIM(E.RAZAO_SOCIAL))",
	qtdLinhas: () => 'COALESCE(M.qtd_linhas, 0)',
	qtdProprietarios: () => 'COALESCE(M.qtd_proprietarios, 0)',
	qtdLocacoes: () => 'COALESCE(M.qtd_locacoes, 0)',
	qtdLocatarios: () => 'COALESCE(M.qtd_locatarios, 0)',
	qtdPares: () => '(SELECT COUNT(*) FROM mvto_irpf_cnpj C WHERE C.EXERCICIO = O.EXERCICIO AND C.LIG_ID_FILIAL = O.LIG_ID_FILIAL)',
	aluguelDimob: () => 'COALESCE(M.aluguel_dimob, 0)',
	taxaDimob: () => 'COALESCE(M.taxa_dimob, 0)',
	irDimob: () => 'COALESCE(M.ir_dimob, 0)',
	baseInforme: () => 'COALESCE(M.base_informe, 0)',
	irInforme: () => 'COALESCE(M.ir_informe, 0)',
	taxaInforme: () => 'COALESCE(M.taxa_informe, 0)',
	empresaAssume: () => 'COALESCE(M.empresa_assume, 0)',
	ultimaGeracao: () => "IF(M.ultima_geracao > '1900-01-01', M.ultima_geracao, NULL)",
	temMovimento: () => "IF(COALESCE(M.qtd_linhas, 0) > 0, 'S', 'N')",
	// Como o desktop pinta de cinza: ano-calendário anterior ao ano passado
	anoAntigo: () => "IF(O.EXERCICIO < YEAR(CURDATE()) - 1, 'S', 'N')",
	// Movimento do ano com o proprietário / locatário (lista de códigos já parametrizada)
	noMovimento: (coluna, lista) => `EXISTS (SELECT 1 FROM mvto_irpf_dimob D2 WHERE D2.EXERCICIO = O.EXERCICIO AND D2.LIG_ID_FILIAL = O.LIG_ID_FILIAL AND D2.${coluna} IN (${lista}))`,
	semMovimento: () => '(NOT EXISTS (SELECT 1 FROM mvto_irpf_dimob D2 WHERE D2.EXERCICIO = O.EXERCICIO AND D2.LIG_ID_FILIAL = O.LIG_ID_FILIAL))',
};

/** Campos do filtro avançado. */
function campos() {
	return {
		filial: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'lista', sql: 'O.LIG_ID_FILIAL' },
		empresa_nome: { rotulo: 'Empresa (nome)', grupo: 'Ordem', tipo: 'texto', sql: `COALESCE(${SQL.empresa()}, '')` },
		ano: { rotulo: 'Ano-calendário', grupo: 'Ordem', tipo: 'numero', sql: 'O.EXERCICIO' },
		exercicio_ir: { rotulo: 'Exercício (declaração)', grupo: 'Ordem', tipo: 'numero', sql: 'O.EXERCICIO_IR' },
		ano_antigo: { rotulo: 'Ano-calendário anterior ao ano passado', grupo: 'Ordem', tipo: 'sn', sql: SQL.anoAntigo() },
		definitivo: { rotulo: 'Definitivo', grupo: 'Ordem', tipo: 'sn', sql: "COALESCE(O.DEFINITIVO, 'N')" },
		data_cadastro: { rotulo: 'Data de cadastro da ordem', grupo: 'Ordem', tipo: 'data', sql: 'O.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração da ordem', grupo: 'Ordem', tipo: 'data', sql: 'O.DATA_ALTERACAO' },
		tem_movimento: { rotulo: 'Movimento gerado', grupo: 'Movimento do ano', tipo: 'sn', sql: SQL.temMovimento() },
		ultima_geracao: { rotulo: 'Data da última geração', grupo: 'Movimento do ano', tipo: 'data', sql: SQL.ultimaGeracao() },
		proprietario: {
			rotulo: 'Proprietário no movimento', grupo: 'Movimento do ano', tipo: 'lista', sql: 'O.ID_ORDEM',
			emLista: (lista) => SQL.noMovimento('LIG_ID_PROPRIETARIO', lista), semValor: SQL.semMovimento(),
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar proprietário' },
		},
		locatario: {
			rotulo: 'Locatário no movimento', grupo: 'Movimento do ano', tipo: 'lista', sql: 'O.ID_ORDEM',
			emLista: (lista) => SQL.noMovimento('LIG_ID_LOCATARIO', lista), semValor: SQL.semMovimento(),
			busca: { endpoint: '/cliente/', titulo: 'Selecionar locatário' },
		},
		qtd_linhas: { rotulo: 'Linhas do movimento (meses)', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.qtdLinhas() },
		qtd_proprietarios: { rotulo: 'Quantidade de proprietários', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.qtdProprietarios() },
		qtd_locacoes: { rotulo: 'Quantidade de locações', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.qtdLocacoes() },
		qtd_locatarios: { rotulo: 'Quantidade de locatários', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.qtdLocatarios() },
		qtd_empresa_assume: { rotulo: 'Meses em que a empresa assume o IR', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.empresaAssume() },
		total_aluguel_dimob: { rotulo: 'Aluguel (Dimob)', grupo: 'Totais Dimob', tipo: 'numero', sql: SQL.aluguelDimob() },
		total_taxa_dimob: { rotulo: 'Taxa de administração (Dimob)', grupo: 'Totais Dimob', tipo: 'numero', sql: SQL.taxaDimob() },
		total_ir_dimob: { rotulo: 'I.R. (Dimob)', grupo: 'Totais Dimob', tipo: 'numero', sql: SQL.irDimob() },
		total_base_informe: { rotulo: 'Rendimento bruto (informe)', grupo: 'Totais do informe', tipo: 'numero', sql: SQL.baseInforme() },
		total_taxa_informe: { rotulo: 'Taxa de administração (informe)', grupo: 'Totais do informe', tipo: 'numero', sql: SQL.taxaInforme() },
		total_ir_informe: { rotulo: 'I.R. retido (informe)', grupo: 'Totais do informe', tipo: 'numero', sql: SQL.irInforme() },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): ordem (número + exercício), empresa (nome + código),
 * ano (ano-calendário em destaque, como o desktop, com o exercício) e geracao (data da última geração e situação).
 */
function colunas() {
	return {
		ordem: { rotulo: 'Ordem', grupo: 'Ordem', tipo: 'ordem', fixa: true, padrao: true, dado: 'id', ordem: 'id' },
		ano: { rotulo: 'Ano-calendário', grupo: 'Ordem', tipo: 'ano', padrao: true, dado: 'ano', ordem: 'ano' },
		empresa: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		qtd_proprietarios: { rotulo: 'Proprietários', grupo: 'Movimento do ano', tipo: 'numero', padrao: true, dado: 'qtd_proprietarios', ordem: 'qtd_proprietarios' },
		qtd_linhas: { rotulo: 'Linhas', grupo: 'Movimento do ano', tipo: 'numero', padrao: true, dado: 'qtd_linhas', ordem: 'qtd_linhas' },
		total_aluguel_dimob: { rotulo: 'Aluguel (Dimob)', grupo: 'Totais Dimob', tipo: 'moeda', padrao: true, dado: 'total_aluguel_dimob', ordem: 'total_aluguel_dimob' },
		total_base_informe: { rotulo: 'Rendimento (informe)', grupo: 'Totais do informe', tipo: 'moeda', padrao: true, dado: 'total_base_informe', ordem: 'total_base_informe' },
		total_ir_informe: { rotulo: 'I.R. retido', grupo: 'Totais do informe', tipo: 'moeda', padrao: true, dado: 'total_ir_informe', ordem: 'total_ir_informe' },
		geracao: { rotulo: 'Última geração', grupo: 'Movimento do ano', tipo: 'geracao', padrao: true, dado: 'ultima_geracao', ordem: 'ultima_geracao' },
		exercicio_ir: { rotulo: 'Exercício', grupo: 'Ordem', tipo: 'numero', dado: 'exercicio_ir', ordem: 'exercicio_ir' },
		definitivo: { rotulo: 'Definitivo', grupo: 'Ordem', tipo: 'sn', dado: 'definitivo', ordem: false },
		data_cadastro: { rotulo: 'Cadastro da ordem', grupo: 'Ordem', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração da ordem', grupo: 'Ordem', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
		qtd_locacoes: { rotulo: 'Locações', grupo: 'Movimento do ano', tipo: 'numero', dado: 'qtd_locacoes', ordem: 'qtd_locacoes' },
		qtd_locatarios: { rotulo: 'Locatários', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.qtdLocatarios() },
		qtd_pares: { rotulo: 'Pares proprietário × locatário', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.qtdPares() },
		qtd_empresa_assume: { rotulo: 'Meses "empresa assume"', grupo: 'Movimento do ano', tipo: 'numero', dado: 'qtd_empresa_assume', ordem: false },
		total_taxa_dimob: { rotulo: 'Taxa (Dimob)', grupo: 'Totais Dimob', tipo: 'moeda', dado: 'total_taxa_dimob', ordem: false },
		total_ir_dimob: { rotulo: 'I.R. (Dimob)', grupo: 'Totais Dimob', tipo: 'moeda', dado: 'total_ir_dimob', ordem: false },
		total_taxa_informe: { rotulo: 'Taxa (informe)', grupo: 'Totais do informe', tipo: 'moeda', dado: 'total_taxa_informe', ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem movimento gerado', definicao: { op: 'E', itens: [{ campo: 'tem_movimento', operador: 'nao' }] } },
	{ nome: 'Com meses "empresa assume"', definicao: { op: 'E', itens: [{ campo: 'qtd_empresa_assume', operador: 'maior', valor: 0 }] } },
	{ nome: 'Anos anteriores ao ano passado', definicao: { op: 'E', itens: [{ campo: 'ano_antigo', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 458.01). */
async function permitido() {
	return () => true;
}

/** GET /imposto_renda/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const opcoes = { filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })) };
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do imposto de renda:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, SQL, FROM, publico, dataSql,
	financeiro: locacaoFiltros.financeiro, empresasLiberadas: locacaoFiltros.empresasLiberadas,
};

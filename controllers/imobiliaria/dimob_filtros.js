const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Imposto de renda > Consulta Dimob (services/imobiliaria/dimob.js;
 * desktop: IMOBILIARIA/forms_consulta/u_consultaDimob.pas). Uma linha por par proprietário × locatário de uma locação no
 * ano (principal.mvto_irpf_cnpj, apelido "CN"), com o imóvel (boxes "B"), o locatário (publico.cad_clie "C"), o
 * proprietário (publico.cad_forn "F"), a empresa ("E") e os totais do ano das linhas do movimento do par ("T", de
 * mvto_irpf_dimob, com a regra do desktop: as linhas do locatário do par e as de outro locatário sem par próprio).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const publico = locacaoFiltros.publico;
const dataSql = locacaoFiltros.dataSql;

/** Totais do ano por par (T.cid = CN.ID_CONTROLE). `ano`: o ano do filtro (número já validado) ou null para todos. */
const TOTAIS = (ano) => `(SELECT C2.ID_CONTROLE cid, COUNT(*) meses, SUM(D.VALOR_ALUGUEL_DIMOB) aluguel_dimob, SUM(D.VALOR_TAXA_DIMOB) taxa_dimob,
		SUM(D.VALOR_IR_DIMOB) ir_dimob, SUM(D.BASE_CALCULO) base_informe, SUM(D.VALOR_TAXA) taxa_informe, SUM(D.VALOR_IR) ir_informe,
		SUM(D.EMPRESA_ASSUME = 'S') empresa_assume, SUM(D.LIG_ID_LOCATARIO <> C2.LIG_ID_LOCATARIO) outro_locatario
	FROM mvto_irpf_cnpj C2
	JOIN mvto_irpf_dimob D ON D.EXERCICIO = C2.EXERCICIO AND D.LIG_ID_FILIAL = C2.LIG_ID_FILIAL
		AND D.LIG_ID_PROPRIETARIO = C2.LIG_ID_PROPRIETARIO AND D.LIG_ID_LOCACAO = C2.LIG_ID_LOCACAO
		AND (D.LIG_ID_LOCATARIO = C2.LIG_ID_LOCATARIO OR NOT EXISTS (SELECT 1 FROM mvto_irpf_cnpj C3 WHERE C3.EXERCICIO = D.EXERCICIO
			AND C3.LIG_ID_FILIAL = D.LIG_ID_FILIAL AND C3.LIG_ID_PROPRIETARIO = D.LIG_ID_PROPRIETARIO AND C3.LIG_ID_LOCACAO = D.LIG_ID_LOCACAO
			AND C3.LIG_ID_LOCATARIO = D.LIG_ID_LOCATARIO))
	${ano ? `WHERE C2.EXERCICIO = ${Number(ano)}` : ''}
	GROUP BY C2.ID_CONTROLE)`;

const FROM = (ano) => `mvto_irpf_cnpj CN
	LEFT JOIN boxes B ON B.ID_BOX = CN.LIG_ID_IMOVEL
	LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = CN.LIG_ID_LOCATARIO
	LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = CN.LIG_ID_PROPRIETARIO
	LEFT JOIN empresas E ON E.FILIAL = CN.LIG_ID_FILIAL
	LEFT JOIN ${TOTAIS(ano)} T ON T.cid = CN.ID_CONTROLE`;

// Expressões (funções: nada que monte SQL com o banco da empresa no topo do arquivo)
const SQL = {
	empresa: () => "COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), NULLIF(TRIM(E.NOME_REDUZ), ''), TRIM(E.RAZAO_SOCIAL))",
	meses: () => 'COALESCE(T.meses, 0)',
	aluguelDimob: () => 'COALESCE(T.aluguel_dimob, 0)',
	taxaDimob: () => 'COALESCE(T.taxa_dimob, 0)',
	irDimob: () => 'COALESCE(T.ir_dimob, 0)',
	baseInforme: () => 'COALESCE(T.base_informe, 0)',
	taxaInforme: () => 'COALESCE(T.taxa_informe, 0)',
	irInforme: () => 'COALESCE(T.ir_informe, 0)',
	empresaAssume: () => 'COALESCE(T.empresa_assume, 0)',
	outroLocatario: () => 'COALESCE(T.outro_locatario, 0)',
	proprietarioNome: () => "CONCAT_WS(' ', COALESCE(F.RAZAO_SOCIAL, ''), COALESCE(F.NOME_FANTASIA, ''))",
	locatarioNome: () => "CONCAT_WS(' ', COALESCE(C.NOME, ''), COALESCE(C.APELIDO, ''))",
	// Proprietário pessoa física (CPF com 14 caracteres) ou jurídica
	tipoProprietario: () => "IF(LENGTH(TRIM(COALESCE(F.CNPJ, ''))) = 14, 'F', 'J')",
};

/** Campos do filtro avançado. */
function campos() {
	return {
		filial: { rotulo: 'Empresa', grupo: 'Par', tipo: 'lista', sql: 'CN.LIG_ID_FILIAL' },
		ano: { rotulo: 'Ano-calendário', grupo: 'Par', tipo: 'numero', sql: 'CN.EXERCICIO' },
		exercicio_ir: { rotulo: 'Exercício (declaração)', grupo: 'Par', tipo: 'numero', sql: 'CN.EXERCICIO_IR' },
		proprietario: {
			rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'lista', sql: 'CN.LIG_ID_PROPRIETARIO',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar proprietário' },
		},
		proprietario_nome: { rotulo: 'Proprietário (razão social ou fantasia)', grupo: 'Proprietário', tipo: 'texto', sql: SQL.proprietarioNome() },
		proprietario_documento: { rotulo: 'CPF/CNPJ do proprietário', grupo: 'Proprietário', tipo: 'texto', sql: "COALESCE(F.CNPJ, '')", normalizar: 'documento' },
		proprietario_pf: { rotulo: 'Proprietário pessoa física', grupo: 'Proprietário', tipo: 'sn', sql: `IF(${SQL.tipoProprietario()} = 'F', 'S', 'N')` },
		locatario: {
			rotulo: 'Locatário', grupo: 'Locatário', tipo: 'lista', sql: 'CN.LIG_ID_LOCATARIO',
			busca: { endpoint: '/cliente/', titulo: 'Selecionar locatário' },
		},
		locatario_nome: { rotulo: 'Locatário (nome ou apelido)', grupo: 'Locatário', tipo: 'texto', sql: SQL.locatarioNome() },
		locatario_documento: { rotulo: 'CPF/CNPJ do locatário', grupo: 'Locatário', tipo: 'texto', sql: "COALESCE(C.CPF, '')", normalizar: 'documento' },
		locacao: { rotulo: 'Número da locação', grupo: 'Locação', tipo: 'numero', sql: 'CN.LIG_ID_LOCACAO' },
		imovel_nome: { rotulo: 'Imóvel', grupo: 'Locação', tipo: 'texto', sql: "COALESCE(B.NUMERO, '')" },
		meses: { rotulo: 'Meses no movimento', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.meses() },
		empresa_assume: { rotulo: 'Meses em que a empresa assume o I.R.', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.empresaAssume() },
		outro_locatario: { rotulo: 'Meses de outro locatário', grupo: 'Movimento do ano', tipo: 'numero', sql: SQL.outroLocatario() },
		total_aluguel_dimob: { rotulo: 'Aluguel (Dimob)', grupo: 'Totais Dimob', tipo: 'numero', sql: SQL.aluguelDimob() },
		total_taxa_dimob: { rotulo: 'Taxa de administração (Dimob)', grupo: 'Totais Dimob', tipo: 'numero', sql: SQL.taxaDimob() },
		total_ir_dimob: { rotulo: 'I.R. (Dimob)', grupo: 'Totais Dimob', tipo: 'numero', sql: SQL.irDimob() },
		total_base_informe: { rotulo: 'Rendimento bruto (informe)', grupo: 'Totais do informe', tipo: 'numero', sql: SQL.baseInforme() },
		total_taxa_informe: { rotulo: 'Taxa de administração (informe)', grupo: 'Totais do informe', tipo: 'numero', sql: SQL.taxaInforme() },
		total_ir_informe: { rotulo: 'I.R. retido (informe)', grupo: 'Totais do informe', tipo: 'numero', sql: SQL.irInforme() },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): pessoa (nome + código e CPF/CNPJ), imovel (imóvel +
 * locação), empresa (nome + código) e ano (ano-calendário + exercício).
 */
function colunas() {
	return {
		proprietario: { rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'pessoa', fixa: true, padrao: true, dado: 'proprietario_nome', ordem: 'proprietario' },
		locatario: { rotulo: 'Locatário', grupo: 'Locatário', tipo: 'pessoa', padrao: true, dado: 'locatario_nome', ordem: 'locatario' },
		imovel: { rotulo: 'Imóvel / locação', grupo: 'Locação', tipo: 'imovel', padrao: true, dado: 'imovel_nome', ordem: 'imovel' },
		ano: { rotulo: 'Ano-calendário', grupo: 'Par', tipo: 'ano', padrao: true, dado: 'ano', ordem: 'ano' },
		total_aluguel_dimob: { rotulo: 'Aluguel (Dimob)', grupo: 'Totais Dimob', tipo: 'moeda', padrao: true, dado: 'total_aluguel_dimob', ordem: 'total_aluguel_dimob' },
		total_base_informe: { rotulo: 'Rendimento (informe)', grupo: 'Totais do informe', tipo: 'moeda', padrao: true, dado: 'total_base_informe', ordem: 'total_base_informe' },
		total_ir_informe: { rotulo: 'I.R. retido', grupo: 'Totais do informe', tipo: 'moeda', padrao: true, dado: 'total_ir_informe', ordem: 'total_ir_informe' },
		empresa: { rotulo: 'Empresa', grupo: 'Par', tipo: 'empresa', dado: 'empresa_nome', ordem: 'filial' },
		meses: { rotulo: 'Meses', grupo: 'Movimento do ano', tipo: 'numero', dado: 'meses', ordem: 'meses' },
		total_taxa_dimob: { rotulo: 'Taxa (Dimob)', grupo: 'Totais Dimob', tipo: 'moeda', dado: 'total_taxa_dimob', ordem: 'total_taxa_dimob' },
		total_ir_dimob: { rotulo: 'I.R. (Dimob)', grupo: 'Totais Dimob', tipo: 'moeda', dado: 'total_ir_dimob', ordem: 'total_ir_dimob' },
		total_taxa_informe: { rotulo: 'Taxa (informe)', grupo: 'Totais do informe', tipo: 'moeda', dado: 'total_taxa_informe', ordem: 'total_taxa_informe' },
		empresa_assume: { rotulo: 'Meses "empresa assume"', grupo: 'Movimento do ano', tipo: 'numero', dado: 'empresa_assume', ordem: false },
		outro_locatario: { rotulo: 'Meses de outro locatário', grupo: 'Movimento do ano', tipo: 'numero', dado: 'outro_locatario', ordem: false },
		exercicio_ir: { rotulo: 'Exercício', grupo: 'Par', tipo: 'numero', dado: 'exercicio_ir', ordem: false },
		data_cadastro: { rotulo: 'Gerado em', grupo: 'Par', tipo: 'data', sql: dataSql('CN.DATA_CADASTRO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com I.R. retido', definicao: { op: 'E', itens: [{ campo: 'total_ir_informe', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com meses "empresa assume"', definicao: { op: 'E', itens: [{ campo: 'empresa_assume', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com meses de outro locatário', definicao: { op: 'E', itens: [{ campo: 'outro_locatario', operador: 'maior', valor: 0 }] } },
	{ nome: 'Proprietários pessoa física', definicao: { op: 'E', itens: [{ campo: 'proprietario_pf', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 461.01). */
async function permitido() {
	return () => true;
}

/** GET /dimob/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const opcoes = { filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })) };
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da Consulta Dimob:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, FROM, publico, dataSql, financeiro: locacaoFiltros.financeiro, empresasLiberadas: locacaoFiltros.empresasLiberadas };

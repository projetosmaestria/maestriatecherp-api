const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Relatórios gerenciais > Repasse personalizado
 * (services/imobiliaria/repasse_personalizado.js; desktop: IMOBILIARIA/forms_consulta/u_consultaRepassePersonalizado.pas).
 * Uma linha por relatório apurado (principal.ordem_repasse_personalizado, apelido "R"), com o proprietário
 * (publico.cad_forn "F", 0 = todos), o locatário (publico.cad_clie "C", 0 = todos), o colaborador que apurou
 * (publico.cad_vend "V") e a ordem de repasse do filtro (ordens_contrato_adm "O", 0 = por período de pagamento).
 * Os totais vêm dos itens apurados (principal.repasse_personalizado "RI"), sempre das empresas liberadas ao usuário:
 * as expressões recebem a condição de empresa dos itens (`cf`, ex.: " AND RI.FILIAL IN (1,2)").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const publico = locacaoFiltros.publico;
const dataSql = locacaoFiltros.dataSql;
const dataValida = locacaoFiltros.dataValida;

const FROM = () => `ordem_repasse_personalizado R
	LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = R.ID_PROPRIETARIO AND R.ID_PROPRIETARIO > 0
	LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = R.ID_LOCATARIO AND R.ID_LOCATARIO > 0
	LEFT JOIN ${publico()}.cad_vend V ON V.CODIGO = R.ID_USUARIO
	LEFT JOIN ordens_contrato_adm O ON O.ID_ORDEM = R.ID_ORDEM_ADM AND R.ID_ORDEM_ADM > 0`;

// Soma dos itens do relatório (das empresas liberadas: `cf`)
const somaItens = (expr, cf = '') => `(SELECT COALESCE(SUM(${expr}), 0) FROM repasse_personalizado RI WHERE RI.ID_ORDEM = R.ID_ORDEM${cf})`;

// Expressões (funções: nada que monte SQL com o banco da empresa no topo do arquivo)
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = R.FILIAL)",
	qtdItens: (cf) => `(SELECT COUNT(*) FROM repasse_personalizado RI WHERE RI.ID_ORDEM = R.ID_ORDEM${cf || ''})`,
	qtdProprietarios: (cf) => `(SELECT COUNT(DISTINCT RI.ID_PROPRIETARIO) FROM repasse_personalizado RI WHERE RI.ID_ORDEM = R.ID_ORDEM${cf || ''})`,
	aluguelBruto: (cf) => somaItens('RI.VALOR_ALUGUEL', cf),
	desconto: (cf) => somaItens('RI.VALOR_DESCONTO', cf),
	aluguel: (cf) => somaItens('RI.VALOR_REPASSE', cf),
	ir: (cf) => somaItens('RI.VALOR_IR', cf),
	taxa: (cf) => somaItens('RI.VALOR_TAXA', cf),
	outros: (cf) => somaItens('RI.VALOR_OUTROS', cf),
	// "Valor repasse" do relatório do desktop: aluguel - desconto - I.R. - taxa de administração
	repasse: (cf) => somaItens('RI.VALOR_ALUGUEL - RI.VALOR_DESCONTO - RI.VALOR_IR - RI.VALOR_TAXA', cf),
	temOutros: (cf) => `IF(EXISTS (SELECT 1 FROM repasse_personalizado RI WHERE RI.ID_ORDEM = R.ID_ORDEM AND RI.VALOR_OUTROS <> 0${cf || ''}), 'S', 'N')`,
	comOrdem: () => "IF(R.ID_ORDEM_ADM > 0, 'S', 'N')",
	todasEmpresas: () => "IF(R.FILIAL = 0, 'S', 'N')",
	proprietarioNome: () => "IF(R.ID_PROPRIETARIO > 0, CONCAT_WS(' ', COALESCE(F.RAZAO_SOCIAL, ''), COALESCE(F.NOME_FANTASIA, '')), '')",
	locatarioNome: () => "IF(R.ID_LOCATARIO > 0, CONCAT_WS(' ', COALESCE(C.NOME, ''), COALESCE(C.APELIDO, '')), '')",
};

/** Campos do filtro avançado. `cf`: condição de empresa dos itens (os totais seguem as empresas liberadas). */
function campos(cf = '') {
	return {
		proprietario: {
			rotulo: 'Proprietário do filtro', grupo: 'Filtros do relatório', tipo: 'lista', sql: 'R.ID_PROPRIETARIO',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar proprietário' },
		},
		proprietario_nome: { rotulo: 'Proprietário do filtro (razão social ou fantasia)', grupo: 'Filtros do relatório', tipo: 'texto', sql: SQL.proprietarioNome() },
		todos_proprietarios: { rotulo: 'Todos os proprietários', grupo: 'Filtros do relatório', tipo: 'sn', sql: "IF(R.ID_PROPRIETARIO = 0, 'S', 'N')" },
		locatario: {
			rotulo: 'Locatário do filtro', grupo: 'Filtros do relatório', tipo: 'lista', sql: 'R.ID_LOCATARIO',
			busca: { endpoint: '/cliente/', titulo: 'Selecionar locatário' },
		},
		locatario_nome: { rotulo: 'Locatário do filtro (nome ou apelido)', grupo: 'Filtros do relatório', tipo: 'texto', sql: SQL.locatarioNome() },
		todos_locatarios: { rotulo: 'Todos os locatários', grupo: 'Filtros do relatório', tipo: 'sn', sql: "IF(R.ID_LOCATARIO = 0, 'S', 'N')" },
		filial: { rotulo: 'Empresa', grupo: 'Filtros do relatório', tipo: 'lista', sql: 'R.FILIAL' },
		todas_empresas: { rotulo: 'Todas as empresas', grupo: 'Filtros do relatório', tipo: 'sn', sql: SQL.todasEmpresas() },
		com_ordem: { rotulo: 'Apurado por ordem de repasse', grupo: 'Período', tipo: 'sn', sql: SQL.comOrdem() },
		ordem_repasse: { rotulo: 'Número da ordem de repasse', grupo: 'Período', tipo: 'numero', sql: 'R.ID_ORDEM_ADM' },
		ordem_descricao: { rotulo: 'Descrição da ordem de repasse', grupo: 'Período', tipo: 'texto', sql: "COALESCE(O.DESCRICAO, '')" },
		data_pag_inicial: { rotulo: 'Pagamento de (início do período)', grupo: 'Período', tipo: 'data', sql: 'R.DATA_PAG_INICIAL' },
		data_pag_final: { rotulo: 'Pagamento até (fim do período)', grupo: 'Período', tipo: 'data', sql: 'R.DATA_PAG_FINAL' },
		data_cadastro: { rotulo: 'Data da apuração', grupo: 'Apuração', tipo: 'data', sql: 'R.DATA_CADASTRO' },
		usuario: { rotulo: 'Apurado por (nome)', grupo: 'Apuração', tipo: 'texto', sql: "COALESCE(V.NOME, '')" },
		exibir_extras: { rotulo: 'Exibe os detalhes dos extras', grupo: 'Apuração', tipo: 'sn', sql: "COALESCE(R.EXIBIR_EXTRAS, 'S')" },
		qtd_itens: { rotulo: 'Quantidade de itens apurados', grupo: 'Totais', tipo: 'numero', sql: SQL.qtdItens(cf) },
		qtd_proprietarios: { rotulo: 'Quantidade de proprietários', grupo: 'Totais', tipo: 'numero', sql: SQL.qtdProprietarios(cf) },
		total_repasse: { rotulo: 'Valor do repasse', grupo: 'Totais', tipo: 'numero', sql: SQL.repasse(cf) },
		total_aluguel_bruto: { rotulo: 'Aluguel bruto', grupo: 'Totais', tipo: 'numero', sql: SQL.aluguelBruto(cf) },
		total_desconto: { rotulo: 'Desconto', grupo: 'Totais', tipo: 'numero', sql: SQL.desconto(cf) },
		total_ir: { rotulo: 'I.R.', grupo: 'Totais', tipo: 'numero', sql: SQL.ir(cf) },
		total_taxa: { rotulo: 'Taxa de administração', grupo: 'Totais', tipo: 'numero', sql: SQL.taxa(cf) },
		total_outros: { rotulo: 'Outros (extras)', grupo: 'Totais', tipo: 'numero', sql: SQL.outros(cf) },
		tem_outros: { rotulo: 'Tem outros (extras)', grupo: 'Totais', tipo: 'sn', sql: SQL.temOutros(cf) },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): relatorio (número + data da apuração), empresa
 * ("Todas" no 0), pessoa_filtro (proprietário/locatário ou "Todos"), periodo (ordem de repasse ou período de pagamento)
 * e apuracao (usuário + data).
 */
function colunas(cf = '') {
	return {
		relatorio: { rotulo: 'Relatório', grupo: 'Apuração', tipo: 'relatorio', fixa: true, padrao: true, dado: 'id', ordem: 'id' },
		empresa: { rotulo: 'Empresa', grupo: 'Filtros do relatório', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		proprietario: { rotulo: 'Proprietário', grupo: 'Filtros do relatório', tipo: 'pessoa_filtro', padrao: true, dado: 'proprietario_nome', ordem: 'proprietario' },
		locatario: { rotulo: 'Locatário', grupo: 'Filtros do relatório', tipo: 'pessoa_filtro', padrao: true, dado: 'locatario_nome', ordem: 'locatario' },
		periodo: { rotulo: 'Período / ordem', grupo: 'Período', tipo: 'periodo', padrao: true, dado: 'data_pag_inicial', ordem: 'data_pag_inicial' },
		qtd_itens: { rotulo: 'Itens', grupo: 'Totais', tipo: 'numero', padrao: true, dado: 'qtd_itens', ordem: 'qtd_itens' },
		total_repasse: { rotulo: 'Valor repasse', grupo: 'Totais', tipo: 'moeda', padrao: true, dado: 'total_repasse', ordem: 'total_repasse' },
		apuracao: { rotulo: 'Apurado por', grupo: 'Apuração', tipo: 'apuracao', padrao: true, dado: 'usuario_nome', ordem: 'data_cadastro' },
		data_cadastro: { rotulo: 'Data da apuração', grupo: 'Apuração', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		exibir_extras: { rotulo: 'Detalhes dos extras', grupo: 'Apuração', tipo: 'sn', dado: 'exibir_extras', ordem: false },
		ordem_repasse: { rotulo: 'Ordem de repasse', grupo: 'Período', tipo: 'numero', dado: 'ordem_repasse', ordem: 'ordem_repasse' },
		ordem_descricao: { rotulo: 'Descrição da ordem', grupo: 'Período', tipo: 'texto', dado: 'ordem_descricao', ordem: false },
		data_pag_inicial: { rotulo: 'Pagamento de', grupo: 'Período', tipo: 'data', dado: 'data_pag_inicial', ordem: 'data_pag_inicial' },
		data_pag_final: { rotulo: 'Pagamento até', grupo: 'Período', tipo: 'data', dado: 'data_pag_final', ordem: 'data_pag_final' },
		qtd_proprietarios: { rotulo: 'Proprietários', grupo: 'Totais', tipo: 'numero', sql: SQL.qtdProprietarios(cf) },
		total_aluguel_bruto: { rotulo: 'Aluguel bruto', grupo: 'Totais', tipo: 'moeda', sql: SQL.aluguelBruto(cf) },
		total_desconto: { rotulo: 'Desconto', grupo: 'Totais', tipo: 'moeda', sql: SQL.desconto(cf) },
		total_aluguel: { rotulo: 'Aluguel (bruto - desconto)', grupo: 'Totais', tipo: 'moeda', sql: SQL.aluguel(cf) },
		total_ir: { rotulo: 'I.R.', grupo: 'Totais', tipo: 'moeda', sql: SQL.ir(cf) },
		total_taxa: { rotulo: 'Taxa de administração', grupo: 'Totais', tipo: 'moeda', sql: SQL.taxa(cf) },
		total_outros: { rotulo: 'Outros (extras)', grupo: 'Totais', tipo: 'moeda', sql: SQL.outros(cf) },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Apurados por ordem de repasse', definicao: { op: 'E', itens: [{ campo: 'com_ordem', operador: 'sim' }] } },
	{ nome: 'De todos os proprietários', definicao: { op: 'E', itens: [{ campo: 'todos_proprietarios', operador: 'sim' }] } },
	{ nome: 'Com outros (extras)', definicao: { op: 'E', itens: [{ campo: 'tem_outros', operador: 'sim' }] } },
	{ nome: 'De todas as empresas', definicao: { op: 'E', itens: [{ campo: 'todas_empresas', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 457.01). */
async function permitido() {
	return () => true;
}

/** GET /repasse_personalizado/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const opcoes = { filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })) };
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do repasse personalizado:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, SQL, FROM, publico, dataSql, dataValida,
	financeiro: locacaoFiltros.financeiro, empresasLiberadas: locacaoFiltros.empresasLiberadas,
};

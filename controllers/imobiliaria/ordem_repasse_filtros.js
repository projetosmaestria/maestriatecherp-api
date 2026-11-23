const { QueryTypes } = require('sequelize');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');
const ordemLocacaoFiltros = require('./ordem_locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Ordens de Faturamento > Repasse (controllers/imobiliaria/ordem_repasse.js).
 * A listagem é SQL sobre principal.ordens_contrato_adm com o apelido "O". Empresa, plano financeiro, tipo de recebimento,
 * centro de custo e proprietários entram por subconsulta (nada de JOIN que multiplique linhas).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const publico = locacaoFiltros.publico;
const financeiro = locacaoFiltros.financeiro;
const dataSql = locacaoFiltros.dataSql;
const dataValida = locacaoFiltros.dataValida;

const FROM = () => 'ordens_contrato_adm O';

const SITUACOES = { A: 'Em aberto', P: 'Prévia', F: 'Faturada', C: 'Cancelada' };

// Expressões (apelido da ordem: O)
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = O.LIG_ID_FILIAL)",
	plano: () => '(SELECT TRIM(p.NOME) FROM plano_financeiro p WHERE p.CODIGO = O.LIG_ID_PLANO_FINANCEIRO)',
	tipoRecebimento: () => `(SELECT TRIM(t.NOME) FROM ${financeiro()}.tip_rece t WHERE t.CODIGO = O.LIG_ID_TIPO_RECEBIMENTO)`,
	centroCusto: () => '(SELECT TRIM(c.NOME) FROM centro_custo c WHERE c.CODIGO = O.LIG_ID_CENTROCUSTO)',
	ordemLocacao: () => '(SELECT TRIM(l.DESCRICAO) FROM ordens_locacao_parcelas l WHERE l.ID_ORDEM = O.FILTRO_ORDEM_LOCACAO)',
	qtdProprietarios: () => '(SELECT COUNT(*) FROM ordens_contrato_adm_filtro f WHERE f.LIG_ID_ORDEM = O.ID_ORDEM)',
	mesReferencia: () => `IF(${dataValida('O.DATA_REFER_FATUR')}, DATE_FORMAT(O.DATA_REFER_FATUR, '%m/%Y'), '')`,
	// Proprietários da ordem: os do filtro e os do movimento gerado (ordem sem filtro de proprietários)
	temProprietario: (lista) => `(EXISTS (SELECT 1 FROM ordens_contrato_adm_filtro f WHERE f.LIG_ID_ORDEM = O.ID_ORDEM AND f.LIG_ID_PROPRIETARIO IN (${lista}))
		OR EXISTS (SELECT 1 FROM mvto_contrato_adm m WHERE m.LIG_ID_ORDEM_ADM = O.ID_ORDEM AND m.LIG_ID_PROPRIETARIO IN (${lista})))`,
	proprietarios: () => `CONCAT_WS(' ',
		(SELECT GROUP_CONCAT(CONCAT_WS(' ', fo.RAZAO_SOCIAL, fo.NOME_FANTASIA) SEPARATOR ' ') FROM ordens_contrato_adm_filtro f
			JOIN ${publico()}.cad_forn fo ON fo.CODIGO = f.LIG_ID_PROPRIETARIO WHERE f.LIG_ID_ORDEM = O.ID_ORDEM),
		(SELECT GROUP_CONCAT(DISTINCT CONCAT_WS(' ', fo.RAZAO_SOCIAL, fo.NOME_FANTASIA) SEPARATOR ' ') FROM mvto_contrato_adm m
			JOIN ${publico()}.cad_forn fo ON fo.CODIGO = m.LIG_ID_PROPRIETARIO WHERE m.LIG_ID_ORDEM_ADM = O.ID_ORDEM))`,
};

const sn = (coluna) => `IF(O.${coluna} = 'S', 'S', 'N')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número da ordem', grupo: 'Ordem', tipo: 'numero', sql: 'O.ID_ORDEM' },
		descricao: { rotulo: 'Descrição', grupo: 'Ordem', tipo: 'texto', sql: "COALESCE(O.DESCRICAO, '')" },
		filial: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'lista', sql: 'O.LIG_ID_FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'lista', valorTexto: true, sql: "COALESCE(O.SITUACAO, 'A')" },
		total_valor: { rotulo: 'Valor total', grupo: 'Ordem', tipo: 'numero', sql: 'COALESCE(O.TOTAL_VALOR, 0)' },
		qtd_proprietarios: { rotulo: 'Quantidade de proprietários no filtro', grupo: 'Ordem', tipo: 'numero', sql: SQL.qtdProprietarios() },
		data_refer_fatur: { rotulo: 'Mês de referência (último dia)', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_REFER_FATUR' },
		data_pgto_inicial: { rotulo: 'Pagamentos de (início do filtro)', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_PGTO_INICIAL' },
		data_pgto_final: { rotulo: 'Pagamentos até (fim do filtro)', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_PGTO_FINAL' },
		data_lancamento: { rotulo: 'Data de lançamento dos títulos', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_LANCAMENTO' },
		data_vencimento: { rotulo: 'Vencimento dos títulos', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_VENCIMENTO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_ALTERACAO' },
		data_faturamento: { rotulo: 'Data da prévia / faturamento', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_FATURAMENTO' },
		considerar_titulos: { rotulo: 'Repassa os títulos recebidos', grupo: 'O que considera', tipo: 'sn', sql: sn('CONSIDERAR_TITULOS') },
		considerar_aluguel_garantido: { rotulo: 'Repassa aluguel garantido', grupo: 'O que considera', tipo: 'sn', sql: sn('CONSIDERAR_ALUGUEL_GARANTIDO') },
		decimo_terceiro: { rotulo: 'Repassa 13º', grupo: 'O que considera', tipo: 'sn', sql: sn('DECIMO_TERCEIRO') },
		decimo_todos: { rotulo: 'Repassa 13º de todos', grupo: 'O que considera', tipo: 'sn', sql: sn('DECIMO_TODOS') },
		considerar_extras: { rotulo: 'Considera extras do proprietário', grupo: 'O que considera', tipo: 'sn', sql: sn('CONSIDERAR_EXTRAS') },
		repassar_extras: { rotulo: 'Repassa extras da locação', grupo: 'O que considera', tipo: 'sn', sql: sn('REPASSAR_EXTRAS') },
		repassar_faturloja: { rotulo: 'Repassa faturamento de loja', grupo: 'O que considera', tipo: 'sn', sql: sn('REPASSAR_FATURLOJA') },
		repassar_luvas: { rotulo: 'Repassa Res Sperata', grupo: 'O que considera', tipo: 'sn', sql: sn('REPASSAR_LUVAS') },
		repassar_cancelados: { rotulo: 'Repassa parcelas canceladas', grupo: 'O que considera', tipo: 'sn', sql: sn('REPASSAR_CANCELADOS') },
		considerar_contratos_inativos: { rotulo: 'Considera contratos inativos', grupo: 'O que considera', tipo: 'sn', sql: sn('CONSIDERAR_CONTRATOS_INATIVOS') },
		plano_financeiro: { rotulo: 'Código do plano financeiro', grupo: 'Títulos', tipo: 'numero', sql: 'COALESCE(O.LIG_ID_PLANO_FINANCEIRO, 0)' },
		plano_nome: { rotulo: 'Plano financeiro (nome)', grupo: 'Títulos', tipo: 'texto', sql: `COALESCE(${SQL.plano()}, '')` },
		tipo_recebimento: { rotulo: 'Tipo de pagamento dos títulos', grupo: 'Títulos', tipo: 'lista', sql: 'COALESCE(O.LIG_ID_TIPO_RECEBIMENTO, 0)', semValor: '(O.LIG_ID_TIPO_RECEBIMENTO = 0 OR O.LIG_ID_TIPO_RECEBIMENTO IS NULL)' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Títulos', tipo: 'lista', sql: 'COALESCE(O.LIG_ID_CENTROCUSTO, 0)', semValor: '(O.LIG_ID_CENTROCUSTO = 0 OR O.LIG_ID_CENTROCUSTO IS NULL)' },
		ordem_locacao: { rotulo: 'Filtro pela ordem de aluguel', grupo: 'Filtro', tipo: 'numero', sql: 'COALESCE(O.FILTRO_ORDEM_LOCACAO, 0)' },
		// Qualquer proprietário da ordem (filtro ou movimento gerado), escolhido pela busca de fornecedores
		proprietario: {
			rotulo: 'Contém o proprietário', grupo: 'Proprietários', tipo: 'lista', sql: 'O.ID_ORDEM',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar proprietário' },
			emLista: (valores) => SQL.temProprietario(valores),
			semValor: '(NOT EXISTS (SELECT 1 FROM ordens_contrato_adm_filtro f WHERE f.LIG_ID_ORDEM = O.ID_ORDEM))',
		},
		proprietario_nome: { rotulo: 'Proprietário (razão social ou fantasia)', grupo: 'Proprietários', tipo: 'texto', sql: `COALESCE(${SQL.proprietarios()}, '')` },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, ordem_descricao (descrição + mês de referência),
 * empresa, situacao_ordem (selo), periodo (pagamentos de/até) e considera (selos do que a ordem repassa).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Ordem', grupo: 'Ordem', tipo: 'codigo', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição / mês de referência', grupo: 'Ordem', tipo: 'ordem_descricao', padrao: true, dado: 'descricao', ordem: 'data_refer_fatur' },
		empresa: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'situacao_ordem', padrao: true, dado: 'situacao', ordem: 'situacao' },
		periodo: { rotulo: 'Pagamentos de / até', grupo: 'Datas', tipo: 'periodo', padrao: true, dado: 'data_pgto_inicial', ordem: 'data_pgto_inicial' },
		considera: { rotulo: 'Repassa', grupo: 'O que considera', tipo: 'considera', padrao: true, dado: 'considerar_titulos', ordem: false },
		total_valor: { rotulo: 'Total', grupo: 'Ordem', tipo: 'moeda', padrao: true, dado: 'total_valor', ordem: 'total_valor' },
		data_faturamento: { rotulo: 'Prévia / faturamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_faturamento', ordem: 'data_faturamento' },
		mes_referencia: { rotulo: 'Mês de referência', grupo: 'Datas', tipo: 'texto', dado: 'mes_referencia', ordem: 'data_refer_fatur' },
		data_lancamento: { rotulo: 'Lançamento dos títulos', grupo: 'Datas', tipo: 'data', dado: 'data_lancamento', ordem: 'data_lancamento' },
		data_vencimento: { rotulo: 'Vencimento dos títulos', grupo: 'Datas', tipo: 'data', dado: 'data_vencimento', ordem: 'data_vencimento' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Títulos', tipo: 'texto', dado: 'plano_nome', ordem: 'plano_financeiro' },
		tipo_recebimento: { rotulo: 'Tipo de pagamento', grupo: 'Títulos', tipo: 'texto', dado: 'tipo_recebimento_nome', ordem: 'tipo_recebimento' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Títulos', tipo: 'texto', dado: 'centro_custo_nome', ordem: 'centro_custo' },
		qtd_proprietarios: { rotulo: 'Proprietários no filtro', grupo: 'Ordem', tipo: 'numero', dado: 'qtd_proprietarios', ordem: 'qtd_proprietarios' },
		ordem_locacao: { rotulo: 'Filtro ordem de aluguel', grupo: 'Filtro', tipo: 'numero', dado: 'ordem_locacao', ordem: 'ordem_locacao' },
		qtd_recebidos: { rotulo: 'Títulos na ordem', grupo: 'Itens', tipo: 'numero', sql: '(SELECT COUNT(DISTINCT x.LIG_CODIGO_CT_RECEB) FROM locacao_ct_receb x WHERE x.LIG_ID_ORDEM_CONTRATO_ADM = O.ID_ORDEM)' },
		qtd_extras: { rotulo: 'Extras do proprietário na ordem', grupo: 'Itens', tipo: 'numero', sql: '(SELECT COUNT(*) FROM contrato_adm_extras x WHERE x.LIG_ID_ORDEM_ADM = O.ID_ORDEM)' },
		qtd_movimentos: { rotulo: 'Lançamentos da locação na ordem', grupo: 'Itens', tipo: 'numero', sql: '(SELECT COUNT(*) FROM mvto_locacoes x WHERE x.LIG_ID_ORDEM_ADM = O.ID_ORDEM)' },
		qtd_prenotas: { rotulo: 'Pré-notas', grupo: 'Faturamento', tipo: 'numero', sql: '(SELECT COUNT(*) FROM prenota_servico x WHERE x.LIG_ID_ORDEM_ADM = O.ID_ORDEM)' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em aberto', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Em prévia', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['P'] }] } },
	{ nome: 'Faturadas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['F'] }, { campo: 'data_faturamento', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Com aluguel garantido', definicao: { op: 'E', itens: [{ campo: 'considerar_aluguel_garantido', operador: 'sim' }] } },
	{ nome: 'Com 13º', definicao: { op: 'OU', itens: [{ campo: 'decimo_terceiro', operador: 'sim' }, { campo: 'decimo_todos', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 456.01). */
async function permitido() {
	return () => true;
}

/** Centros de custo ativos. */
async function centrosCusto() {
	const principal = require('../../databases/sq_principal');
	const linhas = await principal.query("SELECT CODIGO codigo, TRIM(NOME) nome FROM centro_custo WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY NOME",
		{ type: QueryTypes.SELECT });
	return linhas.map((c) => ({ codigo: Number(c.codigo), nome: c.nome || '' }));
}

/** GET /ordem_repasse/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [empresas, tipos, centros] = await Promise.all([
			locacaoFiltros.empresasLiberadas(req), ordemLocacaoFiltros.tiposRecebimento(), centrosCusto(),
		]);
		const lista = (objeto) => Object.entries(objeto).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			situacao: lista(SITUACOES),
			tipo_recebimento: tipos.map((t) => ({ valor: t.codigo, texto: t.texto })),
			centro_custo: centros.map((c) => ({ valor: c.codigo, texto: `${c.codigo} - ${c.nome}` })),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das ordens de repasse:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, centrosCusto, SQL, FROM, SITUACOES, publico, financeiro, dataSql, dataValida,
	tiposRecebimento: ordemLocacaoFiltros.tiposRecebimento,
	empresasLiberadas: locacaoFiltros.empresasLiberadas,
};

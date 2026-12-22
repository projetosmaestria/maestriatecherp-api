const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Shopping > Ordens de chamada de capital (controllers/imobiliaria/shp_chamada_capital.js).
 * A listagem é SQL sobre principal.shp_ordens_chamadacap com o apelido "O", ligada ao tipo de recebimento "TR", ao plano
 * financeiro "PF" e ao centro de custo "CC". Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const { dataSql } = locacaoFiltros;
const FIN = () => bancoEmpresa.banco('financeiro');

const nomeEmpresa = "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL))";

const SITUACOES = { A: 'Sem prévia', P: 'Com prévia', F: 'Definitiva' };

const SQL = {
	empresa: () => `(SELECT ${nomeEmpresa} FROM empresas e WHERE e.FILIAL = O.FILIAL)`,
	// F (definitiva), P (tem prévia) ou A (só o cadastro)
	situacao: () => "IF(O.DEFINITIVO = 'S', 'F', IF(EXISTS (SELECT 1 FROM shp_chamadacap_previa pv WHERE pv.ID_ORDEM = O.CODIGO), 'P', 'A'))",
	boxes: () => '(SELECT COUNT(DISTINCT pv.ID_BOX) FROM shp_chamadacap_previa pv WHERE pv.ID_ORDEM = O.CODIGO)',
	proprietarios: () => '(SELECT COUNT(DISTINCT pv.ID_PROPRIETARIO) FROM shp_chamadacap_previa pv WHERE pv.ID_ORDEM = O.CODIGO)',
	titulos: () => '(SELECT COUNT(DISTINCT v.ID_CT_RECEB) FROM shp_chamadacap_box v WHERE v.ID_ORDEM = O.CODIGO AND v.ID_CT_RECEB > 0)',
};

const FROM = () => `shp_ordens_chamadacap O LEFT JOIN ${FIN()}.tip_rece TR ON TR.CODIGO = O.ID_TIPRECE AND O.ID_TIPRECE > 0
	LEFT JOIN plano_financeiro PF ON PF.CODIGO = O.ID_PLANO AND O.ID_PLANO > 0 LEFT JOIN centro_custo CC ON CC.CODIGO = O.ID_CENTROCUSTO AND O.ID_CENTROCUSTO > 0`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número da ordem', grupo: 'Ordem', tipo: 'numero', sql: 'O.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Ordem', tipo: 'texto', sql: "COALESCE(O.DESCRICAO, '')" },
		filial: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'lista', sql: 'O.FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'lista', valorTexto: true, sql: SQL.situacao() },
		observacao: { rotulo: 'Observação', grupo: 'Ordem', tipo: 'texto', sql: "COALESCE(O.OBSERVACAO, '')" },
		data_fatur: { rotulo: 'Data do faturamento', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_FATUR' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', sql: 'O.VENCIMENTO' },
		valor: { rotulo: 'Valor da ordem', grupo: 'Valores', tipo: 'numero', sql: 'O.VALOR' },
		total_calculado: { rotulo: 'Total calculado', grupo: 'Valores', tipo: 'numero', sql: 'O.TOTAL_CALCULADO' },
		tipo_recebimento: { rotulo: 'Tipo de recebimento', grupo: 'Título', tipo: 'texto', sql: "COALESCE(TR.NOME, '')" },
		plano: { rotulo: 'Plano financeiro', grupo: 'Título', tipo: 'texto', sql: "COALESCE(PF.NOME, '')" },
		plano_codigo: { rotulo: 'Código do plano financeiro', grupo: 'Título', tipo: 'numero', sql: 'O.ID_PLANO' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Título', tipo: 'texto', sql: "COALESCE(CC.NOME, '')" },
		titulos: { rotulo: 'Quantidade de títulos', grupo: 'Título', tipo: 'numero', sql: SQL.titulos() },
		boxes: { rotulo: 'Quantidade de boxes', grupo: 'Ordem', tipo: 'numero', sql: SQL.boxes() },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): ordem, situacao_ordem e empresa. */
function colunas() {
	return {
		descricao: { rotulo: 'Ordem', grupo: 'Ordem', tipo: 'ordem', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		empresa: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		data_fatur: { rotulo: 'Faturamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_fatur', ordem: 'data_fatur' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		valor: { rotulo: 'Valor da ordem', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		total_calculado: { rotulo: 'Total calculado', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_calculado', ordem: 'total_calculado' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'situacao_ordem', padrao: true, dado: 'situacao', ordem: 'situacao' },
		codigo: { rotulo: 'Número', grupo: 'Ordem', tipo: 'numero', dado: 'numero', ordem: 'codigo' },
		tipo_recebimento: { rotulo: 'Tipo de recebimento', grupo: 'Título', tipo: 'texto', sql: 'TRIM(TR.NOME)' },
		plano: { rotulo: 'Plano financeiro', grupo: 'Título', tipo: 'texto', sql: 'TRIM(PF.NOME)' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Título', tipo: 'texto', sql: 'TRIM(CC.NOME)' },
		titulos: { rotulo: 'Títulos', grupo: 'Título', tipo: 'numero', sql: SQL.titulos() },
		boxes: { rotulo: 'Boxes', grupo: 'Ordem', tipo: 'numero', sql: SQL.boxes() },
		proprietarios: { rotulo: 'Proprietários', grupo: 'Ordem', tipo: 'numero', sql: SQL.proprietarios() },
		observacao: { rotulo: 'Observação', grupo: 'Ordem', tipo: 'texto', sql: 'TRIM(O.OBSERVACAO)' },
	};
}

// Filtros prontos
const daSituacao = (s) => ({ op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: [s], rotulos: { [s]: SITUACOES[s] } }] });
const ATALHOS = [
	{ nome: 'Com prévia, a gerar', definicao: daSituacao('P') },
	{ nome: 'Sem prévia', definicao: daSituacao('A') },
	{ nome: 'Definitivas', definicao: daSituacao('F') },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 719.01). */
async function permitido() {
	return () => true;
}

/** GET /shp_chamada_capital/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das ordens de chamada de capital:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, FROM, SITUACOES, dataSql, empresasLiberadas: locacaoFiltros.empresasLiberadas };

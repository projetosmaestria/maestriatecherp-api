const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Shopping > Ordens de faturamento (controllers/imobiliaria/shp_ordem_fatur.js). A
 * listagem é SQL sobre principal.shp_ordens_fatur com o apelido "O", ligada à transação "T", à série "S" e ao plano
 * financeiro "PF". Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const { publico, dataSql } = locacaoFiltros;

const nomeEmpresa = "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL))";

const TIPOS = { C: 'Condomínio', P: 'Publicidade' };
const SITUACOES = { A: 'Sem prévia', P: 'Com prévia', F: 'Faturada' };

const TEM_PREVIA = 'EXISTS (SELECT 1 FROM shp_previa_fatur pv WHERE pv.ID_ORDEM = O.CODIGO)';
const NOTAS = '(SELECT COUNT(DISTINCT fo.ID_FATUR) FROM shp_fatur_ordem fo JOIN cad_nf nf ON nf.CODIGO = fo.ID_FATUR WHERE fo.ID_ORDEM = O.CODIGO)';

const SQL = {
	empresa: () => `(SELECT ${nomeEmpresa} FROM empresas e WHERE e.FILIAL = O.FILIAL)`,
	// F (definitivo), P (tem prévia) ou A (só o cadastro)
	situacao: () => `IF(O.DEFINITIVO = 'S', 'F', IF(${TEM_PREVIA}, 'P', 'A'))`,
	total: () => '(O.TOTAL_CALCULADO + O.TOTAL_EXTRAS)',
	notas: () => NOTAS,
	boxes: () => '(SELECT COUNT(DISTINCT pv.ID_CODIGO_IMOVEL) FROM shp_previa_fatur pv WHERE pv.ID_ORDEM = O.CODIGO)',
	extras: () => '(SELECT COUNT(*) FROM shp_extras x WHERE x.ID_ORDEMFATUR = O.CODIGO)',
};

const FROM = () => `shp_ordens_fatur O LEFT JOIN transacoes T ON T.CODIGO = O.TRANSACAO AND T.FILIAL = O.FILIAL
	LEFT JOIN series S ON S.CODIGO = O.SERIE
	LEFT JOIN plano_financeiro PF ON PF.CODIGO = O.CONTA`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número da ordem', grupo: 'Ordem', tipo: 'numero', sql: 'O.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Ordem', tipo: 'texto', sql: "COALESCE(O.DESCRICAO, '')" },
		filial: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'lista', sql: 'O.FILIAL' },
		servico: { rotulo: 'Tipo de cobrança', grupo: 'Ordem', tipo: 'lista', valorTexto: true, sql: 'O.SERVICO' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'lista', valorTexto: true, sql: SQL.situacao() },
		data_fatur: { rotulo: 'Data do faturamento', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_FATUR' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', sql: 'O.VENCIMENTO' },
		valor: { rotulo: 'Valor da ordem', grupo: 'Valores', tipo: 'numero', sql: 'O.VALOR' },
		total_calculado: { rotulo: 'Total calculado', grupo: 'Valores', tipo: 'numero', sql: 'O.TOTAL_CALCULADO' },
		total_extras: { rotulo: 'Total de extras', grupo: 'Valores', tipo: 'numero', sql: 'O.TOTAL_EXTRAS' },
		total: { rotulo: 'Total cobrado', grupo: 'Valores', tipo: 'numero', sql: SQL.total() },
		transacao: { rotulo: 'Transação', grupo: 'Nota', tipo: 'texto', sql: "COALESCE(T.NOME, '')" },
		transacao_codigo: { rotulo: 'Código da transação', grupo: 'Nota', tipo: 'numero', sql: 'O.TRANSACAO' },
		serie: { rotulo: 'Série', grupo: 'Nota', tipo: 'texto', sql: "COALESCE(S.NOME, '')" },
		plano: { rotulo: 'Plano financeiro', grupo: 'Nota', tipo: 'texto', sql: "COALESCE(PF.NOME, '')" },
		plano_codigo: { rotulo: 'Código do plano financeiro', grupo: 'Nota', tipo: 'numero', sql: 'O.CONTA' },
		notas: { rotulo: 'Quantidade de notas', grupo: 'Nota', tipo: 'numero', sql: SQL.notas() },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): ordem, tipo_ordem, situacao_ordem, vencimento e empresa. */
function colunas() {
	return {
		descricao: { rotulo: 'Ordem', grupo: 'Ordem', tipo: 'ordem', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		servico: { rotulo: 'Tipo', grupo: 'Ordem', tipo: 'tipo_ordem', padrao: true, dado: 'servico', ordem: 'servico' },
		empresa: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		data_fatur: { rotulo: 'Faturamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_fatur', ordem: 'data_fatur' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		valor: { rotulo: 'Valor da ordem', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		total_extras: { rotulo: 'Extras', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_extras', ordem: 'total_extras' },
		total: { rotulo: 'Total cobrado', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'situacao_ordem', padrao: true, dado: 'situacao', ordem: 'situacao' },
		codigo: { rotulo: 'Número', grupo: 'Ordem', tipo: 'numero', dado: 'numero', ordem: 'codigo' },
		total_calculado: { rotulo: 'Total calculado', grupo: 'Valores', tipo: 'moeda', dado: 'total_calculado', ordem: 'total_calculado' },
		transacao: { rotulo: 'Transação', grupo: 'Nota', tipo: 'texto', sql: 'TRIM(T.NOME)' },
		serie: { rotulo: 'Série', grupo: 'Nota', tipo: 'texto', sql: 'TRIM(S.NOME)' },
		plano: { rotulo: 'Plano financeiro', grupo: 'Nota', tipo: 'texto', sql: 'TRIM(PF.NOME)' },
		notas: { rotulo: 'Notas', grupo: 'Nota', tipo: 'numero', sql: SQL.notas() },
		boxes: { rotulo: 'Boxes', grupo: 'Ordem', tipo: 'numero', sql: SQL.boxes() },
		extras: { rotulo: 'Qtde. de extras', grupo: 'Ordem', tipo: 'numero', sql: SQL.extras() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com prévia, a faturar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['P'], rotulos: { P: SITUACOES.P } }] } },
	{ nome: 'Sem prévia', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'], rotulos: { A: SITUACOES.A } }] } },
	{ nome: 'Com extras cobrados', definicao: { op: 'E', itens: [{ campo: 'total_extras', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 707.01). */
async function permitido() {
	return () => true;
}

/** GET /shp_ordem_fatur/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const daLista = (itens) => Object.entries(itens).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			servico: daLista(TIPOS),
			situacao: daLista(SITUACOES),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das ordens de faturamento do Shopping:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, FROM, TIPOS, SITUACOES, publico, dataSql, empresasLiberadas: locacaoFiltros.empresasLiberadas };

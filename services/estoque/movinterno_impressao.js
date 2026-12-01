const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const movinterno = require('./movinterno');

/*
 * Impressão automática da requisição de transferência entre setores (principal.movinterno, TIPO_MOV 'T'), pelo programa
 * imprimir_requisicao.exe que roda no Windows do cliente (pasta imprimir_requisicao do repositório do serviço). A API
 * NÃO gera o PDF: entrega os dados e o programa monta o PDF, marca a requisição e manda para a impressora padrão.
 *
 *   await pendentes({ max, filial })   dados das requisições ainda não impressas (mais antigas primeiro)
 *   await dados(codigo, { filial })    dados de uma requisição de transferência (ou null)
 *   await marcar(codigo)               marca DATA_IMPRESSAO (só a 1ª impressão: não sobrescreve); true se marcou
 *   await desmarcar(codigo)            desfaz a marca feita há pouco (quando a impressão falhou); true se desmarcou
 *
 * Colunas opcionais (scripts_banco/script_movinterno_datas_recebedor.sql): sem DATA_REQUISICAO e DATA_IMPRESSAO na empresa
 * não há o que imprimir (a lista vem vazia e marcar/desmarcar respondem que não se aplica). A marca usa a mesma rotina
 * do relatório do SAX Web (movinterno.marcarImpressao), então "impressa" vale para todas as telas.
 */

const MAX_LOTE = 20;
// Só se desfaz a marca feita há pouco: uma impressão antiga, feita por outra tela, nunca é apagada por esta rotina
const MINUTOS_PARA_DESMARCAR = 60;

const numero = (v) => Number(v) || 0;
// Nomes de banco calculados a cada uso (a empresa vem da requisição): ver utils/banco_empresa.js
const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const PRO = bancoEmpresa.banco('producao');

const consultar = (sql, replacements = {}) => principal.query(sql, { type: QueryTypes.SELECT, replacements });

/** Quantidade de requisições por chamada, entre 1 e MAX_LOTE (padrão MAX_LOTE). */
function limite(valor) {
	const n = Math.floor(numero(valor));
	return n >= 1 ? Math.min(n, MAX_LOTE) : MAX_LOTE;
}

/** A empresa tem as colunas DATA_REQUISICAO e DATA_IMPRESSAO? */
async function temColunas() {
	const c = await movinterno.colunasOpcionais(principal);
	return c.has('DATA_REQUISICAO') && c.has('DATA_IMPRESSAO');
}

/**
 * Dados de uma requisição de transferência para o programa montar o PDF. OS = cad_orca.CODIGO: o pedido da própria
 * requisição (PEDIDO_ID) ou, sem ele, o da ordem de produção (producoes.COD_PRODUCAO; valores como 'R-123' de
 * reimpressão não são OS). O cliente (cliente_id/cliente_nome) é o da OS: cad_orca.CLIENTE -> cad_clie.
 */
async function dados(codigo, { filial } = {}) {
	codigo = numero(codigo);
	if (!codigo) return null;
	const [cab] = await consultar(`SELECT R.CODIGO codigo, R.SITUACAO situacao, DATE_FORMAT(R.DATA_MOV, '%Y-%m-%d') data_mov,
			DATE_FORMAT(R.DATA_REQUISICAO, '%Y-%m-%d %H:%i:%s') data_requisicao,
			R.REQUERENTE requerente_id, RQ.NOME requerente_nome, R.ORIGEM origem_id, SO.NOME origem_nome,
			R.DESTINO destino_id, SD.NOME destino_nome, R.PRODUCAO_ID producao_id, R.PEDIDO_ID pedido_id,
			OSO.CODIGO os_codigo, OSO.CLIENTE cliente_id, CL.NOME cliente_nome, R.HISTORICO historico
		FROM ${PRI}.movinterno R
		LEFT JOIN ${PUB}.cad_vend RQ ON RQ.CODIGO = R.REQUERENTE
		LEFT JOIN ${PRI}.setores SO ON SO.CODIGO = R.ORIGEM
		LEFT JOIN ${PRI}.setores SD ON SD.CODIGO = R.DESTINO
		LEFT JOIN ${PRO}.producoes OPR ON OPR.CODIGO = R.PRODUCAO_ID
		LEFT JOIN ${PRI}.cad_orca OSO ON OSO.CODIGO = IF(R.PEDIDO_ID > 0, R.PEDIDO_ID,
			IF(OPR.COD_PRODUCAO REGEXP '^[0-9]+$', CAST(OPR.COD_PRODUCAO AS UNSIGNED), 0))
		LEFT JOIN ${PUB}.cad_clie CL ON CL.CODIGO = OSO.CLIENTE
		WHERE R.CODIGO = :codigo AND R.TIPO_MOV = 'T'`, { codigo });
	if (!cab) return null;
	const itens = await consultar(`SELECT PR.ITEM item, PR.PRODUTO produto, PR.QUANTIDADE quantidade, TRIM(PR.UNIDADE) unidade,
			CP.NUM_ORIGINAL referencia, CP.NUM_FABRICANTE codigo_barras, CP.DESCRICAO descricao
		FROM ${PRI}.prod_movint PR
		LEFT JOIN ${PUB}.cad_prod CP ON CP.CODIGO = PR.PRODUTO
		WHERE PR.CODIGO = :codigo
		ORDER BY PR.ITEM`, { codigo });
	const [empresa] = await consultar(`SELECT RAZAO_SOCIAL razao_social, CNPJ cnpj, DECIMAL_PROD_QTDE decimal_prod_qtde
		FROM ${PRI}.empresas WHERE FILIAL = :filial`, { filial: numero(filial) || 1 });
	return {
		...cab,
		itens,
		empresa: empresa || { razao_social: '', cnpj: '', decimal_prod_qtde: 2 },
	};
}

/**
 * Requisições de transferência a imprimir: em aberto ou efetuadas, ainda sem DATA_IMPRESSAO e gravadas depois da
 * criação de DATA_REQUISICAO (as antigas têm DATA_REQUISICAO nula e não são impressas). Mais antigas primeiro.
 */
async function pendentes({ max, filial } = {}) {
	if (!(await temColunas())) return [];
	const lista = await consultar(`SELECT CODIGO codigo FROM ${PRI}.movinterno
		WHERE TIPO_MOV = 'T' AND SITUACAO IN ('A', 'E') AND DATA_IMPRESSAO IS NULL AND DATA_REQUISICAO IS NOT NULL
		ORDER BY CODIGO LIMIT ${limite(max)}`);
	const resultado = [];
	for (const { codigo } of lista) {
		const d = await dados(codigo, { filial });
		if (d) resultado.push(d);
	}
	return resultado;
}

/** Existe a requisição de transferência? (tipo T). */
async function existe(codigo) {
	const [r] = await consultar(`SELECT CODIGO codigo FROM ${PRI}.movinterno WHERE CODIGO = :codigo AND TIPO_MOV = 'T'`, { codigo: numero(codigo) });
	return !!r;
}

/** Marca a impressão (DATA_IMPRESSAO = agora) só se ainda não foi impressa. true se marcou; false se já estava impressa. */
async function marcar(codigo) {
	const marcadas = await movinterno.marcarImpressao(principal, [codigo]);
	return marcadas > 0;
}

/** Desfaz a marca feita nos últimos MINUTOS_PARA_DESMARCAR minutos. true se desmarcou. */
async function desmarcar(codigo) {
	if (!(await temColunas())) return false;
	const [r] = await principal.query(`UPDATE ${PRI}.movinterno SET DATA_IMPRESSAO = NULL
		WHERE CODIGO = :codigo AND TIPO_MOV = 'T' AND DATA_IMPRESSAO >= '1900-01-01'
		AND DATA_IMPRESSAO >= DATE_SUB(NOW(), INTERVAL ${MINUTOS_PARA_DESMARCAR} MINUTE)`, { replacements: { codigo: numero(codigo) } });
	return numero(r && (r.affectedRows ?? r.changedRows)) > 0;
}

module.exports = { pendentes, dados, existe, marcar, desmarcar, temColunas, limite, MAX_LOTE, MINUTOS_PARA_DESMARCAR };

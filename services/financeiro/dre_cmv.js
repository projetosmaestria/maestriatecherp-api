const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { ErroDre, ultimoDia } = require('./dre_calculo');

/*
 * CMV (custo das mercadorias vendidas) do DRE Gerencial, como o SAX desktop (FINANCEIRO/DRE.pas, IMPRIMIR_CUSTO):
 *   - itens de nota de produto (mvto_produtos.TIPO = 'F') do lado de saída: o lado do item ou, quando o item tem
 *     'X', o da transação da nota;
 *   - quantidade convertida pela unidade padrão de entrada do produto (QUANTIDADE / FATOR_QTDE da unid_prod com
 *     PADR_ENT = 'S'; sem ela, fator 1 — o desktop deixava o item de fora);
 *   - notas das transações de venda escolhidas (padrão: as de venda/saída ativas, TIPO V ou P), pela data de
 *     saída/entrada da nota;
 *   - custo médio (CUSTO_MEDIO) ou último custo (ULT_CUSTO) gravado no item.
 * Diferenças em relação ao desktop (decididas na revisão de 06/11/2026):
 *   - a transação é ligada pela filial e pelo código (o desktop comparava só o código e misturava transações de
 *     empresas diferentes com o mesmo número);
 *   - notas e itens cancelados ficam de fora (o desktop somava);
 *   - as devoluções de venda do período (transação de devolução, TIPO 'D', do lado de entrada) são abatidas
 *     (pode ser desligado);
 *   - só as empresas liberadas para o usuário (Colaboradores > Liberação de filial).
 * O CMV não é filtrado por centro de custo nem por projeto (as notas não têm esses vínculos; o desktop também não filtra).
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const LADO = "IF(MP.ENT_SAI = 'X', T.ENT_SAI, MP.ENT_SAI)";

/** Fator da unidade padrão de entrada do produto (1 sem unidade ou com fator zerado). */
const fator = () => `IFNULL(NULLIF((SELECT MAX(UP.FATOR_QTDE) FROM \`${P()}_publico\`.unid_prod UP WHERE UP.PRODUTO = MP.PRODUTO AND UP.PADR_ENT = 'S'), 0), 1)`;

/**
 * SQL do CMV por mês (AAAA-MM). transacoes: [{ filial, codigo }] (só inteiros); filiaisLista: null = todas.
 * Devolve vendas e devoluções separadas, com custo médio e último custo.
 */
function sqlCmv({ transacoes, filiaisLista, descontarDevolucoes }) {
	const pares = transacoes.map((t) => `(${Number(t.filial) | 0}, ${Number(t.codigo) | 0})`).join(', ') || '(-1, -1)';
	const venda = `((CN.FILIAL, CN.TRANSACAO) IN (${pares}) AND ${LADO} = 'S')`;
	const devolucao = descontarDevolucoes ? `(T.TIPO = 'D' AND ${LADO} = 'E')` : '(1 = 0)';
	const qtd = `(MP.QUANTIDADE / ${fator()})`;
	const filtroFilial = filiaisLista === null ? '' : `AND CN.FILIAL IN (${filiaisLista.length ? filiaisLista.map((f) => Number(f) | 0).join(',') : '-1'})`;
	return `
		SELECT DATE_FORMAT(CN.DATA_SAIDA_ENTRADA, '%Y-%m') AS PERIODO,
		       SUM(IF(${venda}, MP.CUSTO_MEDIO * ${qtd}, 0)) AS VENDAS_MEDIO,
		       SUM(IF(${venda}, MP.ULT_CUSTO * ${qtd}, 0)) AS VENDAS_ULTIMO,
		       SUM(IF(${devolucao}, MP.CUSTO_MEDIO * ${qtd}, 0)) AS DEVOLUCOES_MEDIO,
		       SUM(IF(${devolucao}, MP.ULT_CUSTO * ${qtd}, 0)) AS DEVOLUCOES_ULTIMO,
		       COUNT(DISTINCT IF(${venda}, CN.CODIGO, NULL)) AS NOTAS,
		       SUM(IF(${venda}, 1, 0)) AS ITENS,
		       COUNT(DISTINCT IF(${devolucao}, CN.CODIGO, NULL)) AS NOTAS_DEVOLUCAO
		  FROM cad_nf CN
		  JOIN mvto_produtos MP ON MP.CHAVE_MVTO = CN.CODIGO
		  JOIN transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		 WHERE MP.TIPO = 'F'
		   AND CN.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim
		   AND IFNULL(CN.CANCELADA, 'N') <> 'S'
		   AND IFNULL(MP.CANCELADA, 'N') <> 'S'
		   AND (${venda} OR ${devolucao})
		   ${filtroFilial}
		 GROUP BY PERIODO`;
}

/** Transações de venda/saída ativas (as que o desktop marca por padrão), das empresas permitidas. */
async function transacoesDeVenda(filiaisLista) {
	const filtro = filiaisLista === null ? '' : `AND FILIAL IN (${filiaisLista.length ? filiaisLista.join(',') : '-1'})`;
	return consultar(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome FROM transacoes
		WHERE TIPO IN ('V', 'P') AND ATIVA = 'S' AND ENT_SAI = 'S' ${filtro} ORDER BY FILIAL, NOME`, {});
}

/**
 * Empresas consideradas: as escolhidas (uma ou uma lista; todas precisam estar liberadas) ou, sem escolha, as
 * liberadas (null = todas).
 */
async function empresasDaApuracao(req, escolhidas) {
	const lista = (Array.isArray(escolhidas) ? escolhidas : [escolhidas]).map(Number).filter((f) => Number.isInteger(f) && f > 0);
	if (lista.length) {
		const negadas = [];
		for (const f of lista) if (!await filiais.liberada(req, f)) negadas.push(f);
		if (negadas.length) {
			throw new ErroDre('proibido', `${negadas.length > 1 ? `As empresas ${negadas.join(', ')} não estão liberadas` : `A empresa ${negadas[0]} não está liberada`} para você. Peça a liberação em Colaboradores &gt; Liberação de filial.`);
		}
		return [...new Set(lista)];
	}
	return filiais.permitidas(req);
}

/**
 * CMV por período: { periodos: { 'AAAA-MM': { valor, vendas, devolucoes, notas, itens, notas_devolucao } }, total, transacoes }.
 * filtros: os de dre_calculo.lerFiltros() (periodos, empresas/filial, transacoes, custo, descontarDevolucoes).
 */
async function calcular(req, filtros) {
	const lista = await empresasDaApuracao(req, filtros.empresas && filtros.empresas.length ? filtros.empresas : filtros.filial);
	let transacoes = filtros.transacoes;
	if (transacoes === null) transacoes = await transacoesDeVenda(lista);
	else if (lista !== null) transacoes = transacoes.filter((t) => lista.includes(Number(t.filial)));

	const resultado = { periodos: {}, total: 0, transacoes: transacoes.map((t) => `${t.filial}:${t.codigo}`) };
	filtros.periodos.forEach((p) => { resultado.periodos[p] = { valor: 0, vendas: 0, devolucoes: 0, notas: 0, itens: 0, notas_devolucao: 0 }; });
	if (!transacoes.length && !filtros.descontarDevolucoes) return resultado;

	const linhas = await consultar(sqlCmv({ transacoes, filiaisLista: lista, descontarDevolucoes: filtros.descontarDevolucoes }), {
		inicio: `${filtros.periodos[0]}-01`,
		fim: ultimoDia(filtros.periodos[filtros.periodos.length - 1]),
	});
	const sufixo = filtros.custo === 'ultimo' ? 'ULTIMO' : 'MEDIO';
	linhas.forEach((l) => {
		const p = resultado.periodos[l.PERIODO];
		if (!p) return;
		p.vendas = Math.round((parseFloat(l[`VENDAS_${sufixo}`]) || 0) * 100) / 100;
		p.devolucoes = Math.round((parseFloat(l[`DEVOLUCOES_${sufixo}`]) || 0) * 100) / 100;
		p.valor = Math.round((p.vendas - p.devolucoes) * 100) / 100;
		p.notas = Number(l.NOTAS) || 0;
		p.itens = Number(l.ITENS) || 0;
		p.notas_devolucao = Number(l.NOTAS_DEVOLUCAO) || 0;
	});
	resultado.total = Math.round(Object.values(resultado.periodos).reduce((s, p) => s + p.valor, 0) * 100) / 100;
	return resultado;
}

module.exports = { sqlCmv, calcular, transacoesDeVenda, empresasDaApuracao };

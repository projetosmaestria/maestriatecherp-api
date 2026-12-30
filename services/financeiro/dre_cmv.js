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
 *   - notas das transações de venda escolhidas, pela data de saída/entrada da nota — só transações com "Gerar BI"
 *     (transacoes.GERAR_BI = 'S', a mesma marca dos painéis de vendas do BI; decisão de 25/11/2026): a lista
 *     padrão são as de saída com a marca, e uma transação escolhida sem a marca não entra;
 *   - custo médio (CUSTO_MEDIO) ou último custo (ULT_CUSTO) gravado no item.
 * Das mesmas linhas (itens de produto das mesmas notas, menos as devoluções) sai também a variável calculada "frete"
 * (FRETE do item: o frete da nota rateado nos itens). A variável "faturamento" soma os itens de produto (TOTAL −
 * VALOR_DESCONTO) e os de serviço (mvto_servicos, TOTAL − VALOR_DESCONTO; sqlServicos), como as bases "Só produtos" e
 * "Só serviços" dos painéis de BI; até 23/12/2026 os serviços ficavam de fora. O CMV e o frete são só dos produtos.
 * Diferenças em relação ao desktop (decididas na revisão de 06/11/2026):
 *   - a transação é ligada pela filial e pelo código (o desktop comparava só o código e misturava transações de
 *     empresas diferentes com o mesmo número);
 *   - notas e itens cancelados ficam de fora (o desktop somava);
 *   - as devoluções de venda do período (transação de devolução, TIPO 'D', do lado de entrada) são abatidas
 *     (pode ser desligado), menos as de uma venda que não entra: quando a nota de devolução aponta a nota de venda
 *     (cad_nf.NF_DEVOLVIDA) e essa venda não é de uma transação considerada com "Gerar BI" (ex.: "VENDA ENTRE LOJAS"),
 *     a devolução fica de fora; sem a nota de origem, é abatida (chamado 52519, 21/12/2026);
 *   - só as empresas liberadas para o usuário (Colaboradores > Liberação de filial).
 * Variável com lista própria de transações (dre_variavel.TRANSACOES_MODO = 'L', decisão de 26/11/2026): entram só as
 * transações escolhidas nela, com ou sem "Gerar BI" (saídas de venda, prestação, devolução de compra ou outra, e a
 * devolução de venda, que é entrada), ignorando o filtro de transações da tela; calcular(req, filtros, { lista: true }).
 * Nela, a devolução só é abatida quando a nota de devolução aponta a nota de venda devolvida (cad_nf.NF_DEVOLVIDA,
 * gravado pelo desktop ao devolver a partir da nota, NF.pas) e essa nota é de uma transação da lista; a devolução sem
 * a nota de origem não entra (contada em notas_devolucao_sem_origem, para o aviso). Decisão de 26/11/2026 (opção 3).
 * Transação de devolução de venda escolhida na lista (28/12/2026): soma o valor de todas as notas dela, com ou sem a
 * nota de origem, como as demais (para abater, a variável entra subtraindo no bloco do modelo), e as notas dela deixam
 * de ser abatidas pela venda de origem na mesma variável. A mesma devolução abatida numa variável (pela origem) e
 * somada em outra (pela transação) é avisada no DRE: devolucoesRepetidas().
 * O CMV não é filtrado por centro de custo nem por projeto (as notas não têm esses vínculos; o desktop também não filtra).
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const LADO = "IF(MP.ENT_SAI = 'X', T.ENT_SAI, MP.ENT_SAI)";
const r2 = (v) => Math.round((parseFloat(v) || 0) * 100) / 100;
/** Identificador da variável calculada → campo do período em calcular(). */
const CAMPO_DA_VARIAVEL = { cmv: 'valor', faturamento: 'faturamento', frete: 'frete' };

/** Fator da unidade padrão de entrada do produto (1 sem unidade ou com fator zerado). */
const fator = () => `IFNULL(NULLIF((SELECT MAX(UP.FATOR_QTDE) FROM \`${P()}_publico\`.unid_prod UP WHERE UP.PRODUTO = MP.PRODUTO AND UP.PADR_ENT = 'S'), 0), 1)`;

/**
 * Condições de venda e de devolução das notas (alias CN, transação T, nota devolvida NO), iguais para os itens de
 * produto e de serviço. lado: expressão do lado (E/S) do item.
 */
function condicoes({ transacoes, filiaisLista, descontarDevolucoes, exigirMarca, devolucaoPelaOrigem }, lado) {
	const pares = transacoes.map((t) => `(${Number(t.filial) | 0}, ${Number(t.codigo) | 0})`).join(', ') || '(-1, -1)';
	// Lista própria da variável: as transações escolhidas valem com ou sem "Gerar BI"
	const ehDevolucao = `(T.TIPO = 'D' AND ${lado} = 'E')`;
	// Lista própria: a transação de devolução de venda escolhida soma as notas dela, como as de saída
	const venda = `((CN.FILIAL, CN.TRANSACAO) IN (${pares})${exigirMarca ? " AND T.GERAR_BI = 'S'" : ''} AND ${devolucaoPelaOrigem ? `(${lado} = 'S' OR ${ehDevolucao})` : `${lado} = 'S'`})`;
	// ...e as notas dela não são abatidas de novo pela venda de origem, nem contadas como sem origem
	const foraDaLista = `(CN.FILIAL, CN.TRANSACAO) NOT IN (${pares})`;
	// Lista própria: só a devolução da nota de venda de uma transação da lista (pela nota devolvida)
	// Modo "Gerar BI": a devolução de uma venda que não entra (ex.: "VENDA ENTRE LOJAS" sem a marca) fica de fora; sem a
	// nota de origem, continua sendo abatida (chamado 52519)
	const origemConta = `NOT EXISTS (SELECT 1 FROM cad_nf NV JOIN transacoes TV ON TV.CODIGO = NV.TRANSACAO AND TV.FILIAL = NV.FILIAL
		         WHERE IFNULL(CN.NF_DEVOLVIDA, 0) > 0 AND NV.CODIGO = CN.NF_DEVOLVIDA
		           AND NOT ((NV.FILIAL, NV.TRANSACAO) IN (${pares})${exigirMarca ? " AND IFNULL(TV.GERAR_BI, 'N') = 'S'" : ''}))`;
	const devolucao = !descontarDevolucoes ? '(1 = 0)'
		: devolucaoPelaOrigem ? `(${ehDevolucao} AND ${foraDaLista} AND (NO.FILIAL, NO.TRANSACAO) IN (${pares}))` : `(${ehDevolucao} AND ${origemConta})`;
	const semOrigem = descontarDevolucoes && devolucaoPelaOrigem ? `(${ehDevolucao} AND ${foraDaLista} AND NO.CODIGO IS NULL)` : '(1 = 0)';
	const filtroFilial = filiaisLista === null ? '' : `AND CN.FILIAL IN (${filiaisLista.length ? filiaisLista.map((f) => Number(f) | 0).join(',') : '-1'})`;
	return { venda, devolucao, semOrigem, filtroFilial };
}

/** Nota de venda devolvida (alias NO), só na lista própria da variável. */
const juncaoOrigem = (devolucaoPelaOrigem) => (devolucaoPelaOrigem ? `
		  LEFT JOIN cad_nf NO ON NO.CODIGO = CN.NF_DEVOLVIDA AND CN.NF_DEVOLVIDA > 0` : '');

/**
 * SQL do CMV por mês (AAAA-MM). transacoes: [{ filial, codigo }] (só inteiros); filiaisLista: null = todas.
 * Devolve vendas e devoluções separadas, com custo médio e último custo.
 */
function sqlCmv({ transacoes, filiaisLista, descontarDevolucoes, exigirMarca = true, devolucaoPelaOrigem = false }) {
	const { venda, devolucao, semOrigem, filtroFilial } = condicoes({ transacoes, filiaisLista, descontarDevolucoes, exigirMarca, devolucaoPelaOrigem }, LADO);
	const qtd = `(MP.QUANTIDADE / ${fator()})`;
	return `
		SELECT DATE_FORMAT(CN.DATA_SAIDA_ENTRADA, '%Y-%m') AS PERIODO,
		       SUM(IF(${venda}, MP.CUSTO_MEDIO * ${qtd}, 0)) AS VENDAS_MEDIO,
		       SUM(IF(${venda}, MP.ULT_CUSTO * ${qtd}, 0)) AS VENDAS_ULTIMO,
		       SUM(IF(${devolucao}, MP.CUSTO_MEDIO * ${qtd}, 0)) AS DEVOLUCOES_MEDIO,
		       SUM(IF(${devolucao}, MP.ULT_CUSTO * ${qtd}, 0)) AS DEVOLUCOES_ULTIMO,
		       SUM(IF(${venda}, MP.TOTAL - IFNULL(MP.VALOR_DESCONTO, 0), 0)) AS VENDAS_FATURAMENTO,
		       SUM(IF(${devolucao}, MP.TOTAL - IFNULL(MP.VALOR_DESCONTO, 0), 0)) AS DEVOLUCOES_FATURAMENTO,
		       SUM(IF(${venda}, IFNULL(MP.FRETE, 0), 0)) AS VENDAS_FRETE,
		       SUM(IF(${devolucao}, IFNULL(MP.FRETE, 0), 0)) AS DEVOLUCOES_FRETE,
		       COUNT(DISTINCT IF(${venda}, CN.CODIGO, NULL)) AS NOTAS,
		       SUM(IF(${venda}, 1, 0)) AS ITENS,
		       COUNT(DISTINCT IF(${devolucao}, CN.CODIGO, NULL)) AS NOTAS_DEVOLUCAO,
		       COUNT(DISTINCT IF(${semOrigem}, CN.CODIGO, NULL)) AS NOTAS_DEVOLUCAO_SEM_ORIGEM
		  FROM cad_nf CN
		  JOIN mvto_produtos MP ON MP.CHAVE_MVTO = CN.CODIGO
		  JOIN transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL${juncaoOrigem(devolucaoPelaOrigem)}
		 WHERE MP.TIPO = 'F'
		   AND CN.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim
		   AND IFNULL(CN.CANCELADA, 'N') <> 'S'
		   AND IFNULL(MP.CANCELADA, 'N') <> 'S'
		   AND (${venda} OR ${devolucao} OR ${semOrigem})
		   ${filtroFilial}
		 GROUP BY PERIODO`;
}

/**
 * SQL do faturamento de serviços por mês: itens de serviço (mvto_servicos, não cancelados) das mesmas notas do CMV. O item
 * de serviço não tem lado próprio: vale o da transação. A devolução sem a nota de origem só é contada aqui quando a
 * nota não tem item de produto (a que tem já é contada em sqlCmv).
 */
function sqlServicos({ transacoes, filiaisLista, descontarDevolucoes, exigirMarca = true, devolucaoPelaOrigem = false }) {
	const { venda, devolucao, semOrigem, filtroFilial } = condicoes({ transacoes, filiaisLista, descontarDevolucoes, exigirMarca, devolucaoPelaOrigem }, 'T.ENT_SAI');
	const semProduto = `NOT EXISTS (SELECT 1 FROM mvto_produtos MP WHERE MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F' AND IFNULL(MP.CANCELADA, 'N') <> 'S')`;
	return `
		SELECT DATE_FORMAT(CN.DATA_SAIDA_ENTRADA, '%Y-%m') AS PERIODO,
		       SUM(IF(${venda}, MS.TOTAL - IFNULL(MS.VALOR_DESCONTO, 0), 0)) AS VENDAS_SERVICOS,
		       SUM(IF(${devolucao}, MS.TOTAL - IFNULL(MS.VALOR_DESCONTO, 0), 0)) AS DEVOLUCOES_SERVICOS,
		       COUNT(DISTINCT IF(${semOrigem} AND ${semProduto}, CN.CODIGO, NULL)) AS NOTAS_DEVOLUCAO_SEM_ORIGEM
		  FROM cad_nf CN
		  JOIN mvto_servicos MS ON MS.CHAVE_MVTO = CN.CODIGO
		  JOIN transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL${juncaoOrigem(devolucaoPelaOrigem)}
		 WHERE CN.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim
		   AND IFNULL(CN.CANCELADA, 'N') <> 'S'
		   AND IFNULL(MS.CANCELADA, 'N') <> 'S'
		   AND (${venda} OR ${devolucao} OR ${semOrigem})
		   ${filtroFilial}
		 GROUP BY PERIODO`;
}

/**
 * Transações de saída com "Gerar BI" (GERAR_BI = 'S'), das empresas permitidas — inclusive as inativas, para as notas
 * antigas continuarem entrando nos períodos passados. Antes de 25/11/2026: venda/saída ativas (TIPO V ou P).
 */
async function transacoesDeVenda(filiaisLista) {
	const filtro = filiaisLista === null ? '' : `AND FILIAL IN (${filiaisLista.length ? filiaisLista.join(',') : '-1'})`;
	return consultar(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome FROM transacoes
		WHERE GERAR_BI = 'S' AND ENT_SAI = 'S' ${filtro} ORDER BY FILIAL, NOME`, {});
}

/**
 * Tipos de transação de saída que a variável pode escolher na lista própria: a devolução de saída é a de compra. Entra
 * também a devolução de venda (tipo D de entrada): ver podeEntrarNaLista(). A escolhida soma como as demais; para
 * abater, a variável entra subtraindo no bloco do modelo.
 */
const TIPOS_DA_LISTA = { V: 'Venda', P: 'Prestação', D: 'Devolução', O: 'Outra' };
const LISTA_TIPOS = Object.keys(TIPOS_DA_LISTA).map((t) => `'${t}'`).join(', ');

/** A transação ({ tipo, ent_sai }) pode ser escolhida: as de saída dos tipos acima e a devolução de venda (entrada). */
const podeEntrarNaLista = (t) => !!t && ((t.ent_sai === 'S' && !!TIPOS_DA_LISTA[t.tipo]) || (t.ent_sai === 'E' && t.tipo === 'D'));

/** Nome do tipo na lista: a devolução diz de quê ("Devolução de venda" na entrada, "Devolução de compra" na saída). */
const nomeDoTipo = (t) => (t.tipo === 'D' ? `Devolução de ${t.ent_sai === 'E' ? 'venda' : 'compra'}` : TIPOS_DA_LISTA[t.tipo] || t.tipo);

/**
 * Transações de saída de venda, prestação, devolução (de compra) ou outra e as de devolução de venda (entrada), com ou
 * sem "Gerar BI", ativas e inativas, das empresas permitidas, com o nome da empresa: opções da lista própria da
 * variável calculada.
 */
async function transacoesParaEscolha(filiaisLista) {
	const filtro = filiaisLista === null ? '' : `AND T.FILIAL IN (${filiaisLista.length ? filiaisLista.map((f) => Number(f) | 0).join(',') : '-1'})`;
	return consultar(`SELECT T.FILIAL filial, T.CODIGO codigo, TRIM(T.NOME) nome, T.TIPO tipo, T.ENT_SAI ent_sai, IFNULL(T.ATIVA, 'S') ativa,
			IFNULL(T.GERAR_BI, 'N') gerar_bi, TRIM(COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), E.RAZAO_SOCIAL)) empresa
		FROM transacoes T LEFT JOIN empresas E ON E.FILIAL = T.FILIAL
		WHERE ((T.ENT_SAI = 'S' AND T.TIPO IN (${LISTA_TIPOS})) OR (T.ENT_SAI = 'E' AND T.TIPO = 'D')) ${filtro}
		ORDER BY T.FILIAL, T.NOME`, {});
}

/** A lista própria só tem transações de devolução (de compra ou de venda)? */
async function soDevolucoes(transacoes) {
	const pares = transacoes.map((t) => `(${Number(t.filial) | 0}, ${Number(t.codigo) | 0})`).join(', ');
	const [r] = await consultar(`SELECT COUNT(*) outras FROM transacoes WHERE (FILIAL, CODIGO) IN (${pares}) AND TIPO <> 'D'`, {});
	return !!r && Number(r.outras) === 0;
}

/**
 * Notas de devolução de venda do período contadas duas vezes entre duas variáveis de lista própria: abatidas na lista
 * `vendas` (a nota de venda de origem é de uma transação dela) e somadas na lista `devolucoes` (a transação da nota de
 * devolução foi escolhida nela). vendas/devolucoes: [{ filial, codigo }]; devolve a quantidade de notas.
 */
async function devolucoesRepetidas({ vendas, devolucoes, filiaisLista, inicio, fim }) {
	const pares = (lista) => lista.map((t) => `(${Number(t.filial) | 0}, ${Number(t.codigo) | 0})`).join(', ');
	if (!vendas.length || !devolucoes.length) return 0;
	const filtroFilial = filiaisLista === null ? '' : `AND CN.FILIAL IN (${filiaisLista.length ? filiaisLista.map((f) => Number(f) | 0).join(',') : '-1'})`;
	const [r] = await consultar(`SELECT COUNT(DISTINCT CN.CODIGO) notas
		  FROM cad_nf CN
		  JOIN transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		  JOIN cad_nf NO ON NO.CODIGO = CN.NF_DEVOLVIDA AND CN.NF_DEVOLVIDA > 0
		 WHERE CN.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim
		   AND IFNULL(CN.CANCELADA, 'N') <> 'S'
		   AND T.TIPO = 'D' AND T.ENT_SAI = 'E'
		   AND (CN.FILIAL, CN.TRANSACAO) IN (${pares(devolucoes)})
		   AND (CN.FILIAL, CN.TRANSACAO) NOT IN (${pares(vendas)})
		   AND (NO.FILIAL, NO.TRANSACAO) IN (${pares(vendas)})
		   ${filtroFilial}`, { inicio, fim });
	return r ? Number(r.notas) || 0 : 0;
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
 * CMV, faturamento e frete por período: { periodos: { 'AAAA-MM': { valor (CMV), vendas, devolucoes, notas, itens,
 * notas_devolucao, faturamento (produtos + serviços), faturamento_produtos, faturamento_servicos, faturamento_vendas,
 * faturamento_devolucoes, frete, frete_vendas, frete_devolucoes } }, total (CMV), totais: { cmv, faturamento,
 * faturamento_produtos, faturamento_servicos, frete }, transacoes }. Todos já líquidos das devoluções.
 * filtros: os de dre_calculo.lerFiltros() (periodos, empresas/filial, transacoes, custo, descontarDevolucoes).
 */
async function calcular(req, filtros, { lista: daVariavel = false } = {}) {
	const lista = await empresasDaApuracao(req, filtros.empresas && filtros.empresas.length ? filtros.empresas : filtros.filial);
	let transacoes = filtros.transacoes;
	if (transacoes === null) transacoes = daVariavel ? [] : await transacoesDeVenda(lista);
	else if (lista !== null) transacoes = transacoes.filter((t) => lista.includes(Number(t.filial)));

	const resultado = { periodos: {}, total: 0, transacoes: transacoes.map((t) => `${t.filial}:${t.codigo}`) };
	filtros.periodos.forEach((p) => {
		resultado.periodos[p] = { valor: 0, vendas: 0, devolucoes: 0, notas: 0, itens: 0, notas_devolucao: 0, notas_devolucao_sem_origem: 0,
			faturamento: 0, faturamento_produtos: 0, faturamento_servicos: 0, faturamento_vendas: 0, faturamento_devolucoes: 0, frete: 0, frete_vendas: 0, frete_devolucoes: 0 };
	});
	resultado.totais = { cmv: 0, faturamento: 0, faturamento_produtos: 0, faturamento_servicos: 0, frete: 0 };
	// Lista própria vazia (ou só de empresas não liberadas): nada a somar, nem devoluções
	if (!transacoes.length && (daVariavel || !filtros.descontarDevolucoes)) return resultado;

	const opcoes = { transacoes, filiaisLista: lista, descontarDevolucoes: filtros.descontarDevolucoes, exigirMarca: !daVariavel, devolucaoPelaOrigem: daVariavel };
	const datas = { inicio: `${filtros.periodos[0]}-01`, fim: ultimoDia(filtros.periodos[filtros.periodos.length - 1]) };
	const [linhas, servicos] = await Promise.all([consultar(sqlCmv(opcoes), datas), consultar(sqlServicos(opcoes), datas)]);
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
		p.notas_devolucao_sem_origem = Number(l.NOTAS_DEVOLUCAO_SEM_ORIGEM) || 0;
		p.faturamento_vendas = r2(l.VENDAS_FATURAMENTO);
		p.faturamento_devolucoes = r2(l.DEVOLUCOES_FATURAMENTO);
		p.faturamento_produtos = r2(p.faturamento_vendas - p.faturamento_devolucoes);
		p.faturamento = p.faturamento_produtos;
		p.frete_vendas = r2(l.VENDAS_FRETE);
		p.frete_devolucoes = r2(l.DEVOLUCOES_FRETE);
		p.frete = r2(p.frete_vendas - p.frete_devolucoes);
	});
	// Serviços: só no faturamento (o CMV e o frete são dos produtos)
	servicos.forEach((l) => {
		const p = resultado.periodos[l.PERIODO];
		if (!p) return;
		p.faturamento_servicos = r2(r2(l.VENDAS_SERVICOS) - r2(l.DEVOLUCOES_SERVICOS));
		p.faturamento_vendas = r2(p.faturamento_vendas + r2(l.VENDAS_SERVICOS));
		p.faturamento_devolucoes = r2(p.faturamento_devolucoes + r2(l.DEVOLUCOES_SERVICOS));
		p.faturamento = r2(p.faturamento_produtos + p.faturamento_servicos);
		p.notas_devolucao_sem_origem += Number(l.NOTAS_DEVOLUCAO_SEM_ORIGEM) || 0;
	});
	const somar = (campo) => r2(Object.values(resultado.periodos).reduce((s, p) => s + p[campo], 0));
	resultado.total = somar('valor');
	resultado.totais = { cmv: resultado.total, faturamento: somar('faturamento'), faturamento_produtos: somar('faturamento_produtos'), faturamento_servicos: somar('faturamento_servicos'), frete: somar('frete') };
	// Lista própria: devoluções do período sem a nota de venda de origem (não abatidas em nenhuma variável de lista)
	if (daVariavel) {
		const semOrigem = Object.values(resultado.periodos).reduce((s, p) => s + p.notas_devolucao_sem_origem, 0);
		// Lista só de devoluções (de compra ou de venda): não há venda a abater, e o aviso não se aplica
		resultado.devolucoes_sem_origem = semOrigem && await soDevolucoes(transacoes) ? 0 : semOrigem;
	}
	return resultado;
}

module.exports = { sqlCmv, sqlServicos, calcular, transacoesDeVenda, transacoesParaEscolha, TIPOS_DA_LISTA, podeEntrarNaLista, nomeDoTipo, devolucoesRepetidas, empresasDaApuracao, CAMPO_DA_VARIAVEL };

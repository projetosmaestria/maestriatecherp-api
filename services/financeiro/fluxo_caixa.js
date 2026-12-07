const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Financeiro > Movimento de contas > Fluxo de caixa (FINANCEIRO/FluxoCaixa.pas e FluxoDetalhes.pas do desktop).
 * Só leitura. Monta, dia a dia, o que entra e o que sai e o saldo acumulado:
 *
 * PREVISTO (como o desktop)
 *   - Receber: títulos em aberto (sem data de pagamento), pela data de compensação do tipo de recebimento
 *     (TIPO_DIAS_COMPENSACAO: U = dias úteis, com sábado/domingo indo para segunda; C = dias corridos; sem regra = vencimento);
 *   - Cheques recebidos em carteira (SITUACAO 'C') pelo vencimento;
 *   - Cartões a creditar (BAIXADO 'N') pelo VALOR_LIQ na DATA_CREDITO, das contas escolhidas;
 *   - Pagar: títulos em aberto pelo vencimento; Cheques emitidos em aberto (SITUACAO 'A') pelo vencimento;
 *   - Pedidos (opcional): parcelas dos pedidos de venda e de compra aprovados (AI) e parcialmente faturados (FP),
 *     informativos (fora dos totais e do saldo, como o desktop);
 *   - Atrasados (opcional): o que venceu antes de hoje e continua em aberto, numa linha antes dos dias.
 * REALIZADO (regra da view fluxo_caixa_realizado do desktop, a mesma do painel do CRM e BI)
 *   - Recebido: VALOR_PAGO na DATA_PGTO menos o bruto dos cartões usados na baixa (os cartões entram pela DATA_CREDITO);
 *   - Cartões creditados (BAIXADO <> 'N') pelo VALOR_BRUTO na DATA_CREDITO;
 *   - Pagos: VALOR_PAGO na DATA_PGTO;
 *   - Cheques recebidos/emitidos compensados (DATA_BAIXA): informativos, porque o título pago com cheque já está no
 *     Recebido/Pagos (a view somava duas vezes);
 *   - conciliação: todos, só conciliados ou só não conciliados (pelo lançamento da conta de cada baixa).
 *
 * Saldo inicial: nenhum, do sistema (lançamentos das contas) ou conciliado, das contas escolhidas (o desktop soma até a
 * data inicial no previsto; no realizado vai até o dia anterior, porque o próprio dia já está nos valores realizados).
 *
 * Correções em relação ao desktop:
 *   - os quadros Créditos e Débitos somavam as colunas Pedidos de venda e Cheques emitidos: agora somam os totais;
 *   - pedidos parcialmente faturados eram repetidos uma vez por item com saldo a faturar;
 *   - título com tipo de recebimento sem regra de compensação sumia do período: agora vale o vencimento;
 *   - os filtros de centro de custo, projeto e atividade valem também para os pagamentos atrasados;
 *   - cheques emitidos respeitam as empresas escolhidas (pela empresa da conta).
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const consultar = (sql, replacements) => db_financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const SEM_DATA = (c) => `(${c} IS NULL OR ${c} IN ('0000-00-00', '1899-12-30'))`;
const COM_DATA = (c) => `(${c} IS NOT NULL AND ${c} > '1900-01-01')`;

const COLUNAS = {
	previsto: ['receber', 'cheques_receb', 'cartoes', 'pedidos_venda', 'pagar', 'cheques_emit', 'pedidos_compra'],
	realizado: ['receber', 'cheques_receb', 'cartoes', 'pagar', 'cheques_emit'],
};
// Colunas que entram nos totais e no saldo
const CREDITOS = { previsto: ['receber', 'cheques_receb', 'cartoes'], realizado: ['receber', 'cartoes'] };
const DEBITOS = { previsto: ['pagar', 'cheques_emit'], realizado: ['pagar'] };

/** Data prevista do título a receber pela regra de compensação do tipo de recebimento (FluxoCaixa.pas). */
function sqlDataPrevista(cr = 'cr', tr = 'tr') {
	const fds = (d) => `DATE_ADD(${d}, INTERVAL CASE WEEKDAY(${d}) WHEN 5 THEN 2 WHEN 6 THEN 1 ELSE 0 END DAY)`;
	const util = `DATE_ADD(${fds(`${cr}.VENCIMENTO`)}, INTERVAL IFNULL(${tr}.DIAS_PARA_COMPENSACAO, 0) DAY)`;
	return `CASE ${tr}.TIPO_DIAS_COMPENSACAO WHEN 'U' THEN ${fds(util)}
		WHEN 'C' THEN DATE_ADD(${cr}.VENCIMENTO, INTERVAL IFNULL(${tr}.DIAS_PARA_COMPENSACAO, 0) DAY)
		ELSE ${cr}.VENCIMENTO END`;
}

// ---------------------------------------------------------------------------------------------------------------
// Filtros

/**
 * Normaliza os filtros da requisição. `filiais`: null = todas as liberadas; senão a lista. `contas`: as escolhidas.
 * `maxDias`: período máximo (padrão dois anos; o painel do CRM e BI aceita três).
 * Lança { status, message } quando algo está errado.
 */
function lerFiltros(q, { hoje, filiaisLiberadas, maxDias = 731 }) {
	const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
	const modo = q.modo === 'realizado' ? 'realizado' : 'previsto';
	let ini = data(q.data_inicial) || hoje;
	let fim = data(q.data_final) || '';
	if (!fim) {
		const d = new Date(`${ini}T12:00:00`);
		d.setDate(d.getDate() + 15); // como o desktop: hoje + 15 dias
		fim = d.toISOString().slice(0, 10);
	}
	if (fim < ini) [ini, fim] = [fim, ini];
	const dias = Math.round((new Date(`${fim}T12:00:00`) - new Date(`${ini}T12:00:00`)) / 86400000) + 1;
	if (dias > maxDias) throw { status: 422, message: maxDias > 731 ? 'Escolha um período de até três anos.' : 'Escolha um período de até dois anos.' };

	const lista = (v) => [...new Set(String(v || '').split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x)).map(Number))];
	let filiais = lista(q.filiais);
	if (filiaisLiberadas !== null) {
		const fora = filiais.filter((f) => !filiaisLiberadas.includes(f));
		if (fora.length) throw { status: 403, message: `Empresa não liberada para você: ${fora.join(', ')}.` };
		if (!filiais.length) filiais = filiaisLiberadas.length ? filiaisLiberadas : [-1];
	} else if (!filiais.length) {
		filiais = null; // todas
	}
	const inteiro = (v) => (/^\d+$/.test(String(v || '')) ? Number(v) : 0);
	const sn = (v, padrao = 'N') => (v === 'S' || v === 'N' ? v : padrao);
	const f = {
		modo, ini, fim, hoje, filiais,
		filiais_sem_empresa: sn(q.pedidos_sem_empresa),
		contas: q.contas === undefined || q.contas === null || q.contas === '' ? null : lista(q.contas),
		tipo_conta: ['B', 'F'].includes(q.tipo_conta) ? q.tipo_conta : '',
		contas_inativas: sn(q.contas_inativas),
		limite: sn(q.limite),
		saldo_inicial: ['sistema', 'conciliado'].includes(q.saldo_inicial) ? q.saldo_inicial : 'nenhum',
		atrasados: modo === 'previsto' && ini >= hoje ? sn(q.atrasados, 'S') : 'N',
		cartorio: sn(q.cartorio), caucao: sn(q.caucao), perdido: sn(q.perdido),
		pedidos: modo === 'previsto' ? sn(q.pedidos) : 'N',
		clientes_vencidos: modo === 'previsto' ? Math.min(inteiro(q.clientes_vencidos), 999) : 0,
		centro_custo: inteiro(q.centro_custo), projeto: inteiro(q.projeto), atividade: inteiro(q.projeto) ? inteiro(q.atividade) : 0,
		conciliacao: modo === 'realizado' && ['conciliados', 'nao_conciliados'].includes(q.conciliacao) ? q.conciliacao : 'todos',
	};
	return f;
}

/** Condições comuns dos títulos (receber 'cr' ou pagar 'cp'). */
function condicoesTitulo(f, a, receber) {
	const c = [`IFNULL(${a}.AGRUP_DESTINO, 0) = 0`];
	if (f.filiais) c.push(`${a}.FILIAL IN (:filiais)`);
	if (f.centro_custo) c.push(`${a}.DEPART = :centro_custo`);
	if (f.projeto) c.push(`${a}.ID_PROJETO = :projeto`);
	if (f.atividade) c.push(`${a}.ID_ATIVIDADE = :atividade`);
	if (f.perdido !== 'S') c.push(SEM_DATA(`${a}.INADIMPLENCIA`));
	if (receber) {
		c.push(SEM_DATA(`${a}.DATA_DESCONTO`));
		if (f.cartorio !== 'S') c.push(SEM_DATA(`${a}.CARTORIO`));
		if (f.caucao !== 'S') c.push(SEM_DATA(`${a}.CAUCAO`));
		if (f.clientes_vencidos > 0) {
			// getCodigosClientesVencidos (FuncoesFinanceiro.pas): clientes com N ou mais títulos vencidos em aberto
			c.push(`${a}.CLIENTE NOT IN (SELECT v.CLIENTE FROM (SELECT x.CLIENTE FROM ${FIN()}.ct_receb x
				WHERE x.VENCIMENTO < :hoje AND x.VALOR_PAGO = 0 AND (x.DESCONTO IS NULL OR x.DESCONTO = 0 OR x.VALOR > x.DESCONTO)
				  AND ${SEM_DATA('x.INADIMPLENCIA')} AND ${SEM_DATA('x.CAUCAO')} AND ${SEM_DATA('x.CARTORIO')} AND IFNULL(x.AGRUP_DESTINO, 0) = 0
				GROUP BY x.CLIENTE HAVING COUNT(*) >= :clientes_vencidos) v)`);
		}
	}
	if (f.modo === 'realizado' && f.conciliacao !== 'todos') {
		const op = f.conciliacao === 'conciliados' ? "= 'S'" : "<> 'S'";
		c.push(`EXISTS (SELECT 1 FROM ${FIN()}.contas_mvtos cm JOIN ${FIN()}.mv_conta mc ON mc.CODIGO = cm.MVTO_CONTA
			WHERE cm.CT_PAGAR_RECEB = ${a}.CODIGO AND cm.PAGAR_RECEB = '${receber ? 'R' : 'P'}' AND IFNULL(mc.CONCILIADO, 'N') ${op})`);
	}
	return c.join(' AND ');
}

const conciliadoMvto = (f, coluna) => {
	if (f.modo !== 'realizado' || f.conciliacao === 'todos') return '';
	const op = f.conciliacao === 'conciliados' ? "= 'S'" : "<> 'S'";
	return ` AND EXISTS (SELECT 1 FROM ${FIN()}.mv_conta mc WHERE mc.CODIGO = ${coluna} AND IFNULL(mc.CONCILIADO, 'N') ${op})`;
};

// Cheques recebidos pela empresa dos títulos que pagaram (como o desktop); só quando há empresas escolhidas
const chequeDaEmpresa = (f, ch = 'ch') => (f.filiais ? ` AND EXISTS (SELECT 1 FROM ${FIN()}.contas_cheques cc JOIN ${FIN()}.ct_receb t ON t.CODIGO = cc.CT_PAGAR_RECEB
	WHERE cc.CHEQ_EMIT_RECEB = ${ch}.CODIGO AND cc.PAGAR_RECEB = 'R' AND cc.EMIT_RECEB = 'R' AND t.FILIAL IN (:filiais))` : '');
const contaDaEmpresa = (f, coluna) => (f.filiais ? ` AND EXISTS (SELECT 1 FROM ${FIN()}.ct_mvto ct WHERE ct.CODIGO = ${coluna} AND ct.FILIAL IN (:filiais))` : '');
const cartaoDoTitulo = (cr = 'cr') => `(SELECT COALESCE(SUM(x.VALOR_BRUTO), 0) FROM ${FIN()}.cartao_mvtos x
	JOIN ${FIN()}.contas_cartoes cc ON cc.CARTAO = x.CODIGO JOIN ${FIN()}.ct_cartao c ON c.CARTAO = x.CARTAO AND c.CONTA = x.CONTA
	WHERE cc.CT_RECEB = ${cr}.CODIGO)`;

function filtrosPedido(f, co, colProjeto, colAtividade) {
	const c = [];
	const filiais = f.filiais ? [...f.filiais] : null;
	if (filiais) {
		if (f.filiais_sem_empresa === 'S') filiais.push(0);
		c.push(`${co}.FILIAL IN (${filiais.map(Number).join(',')})`);
	} else if (f.filiais_sem_empresa !== 'S') {
		c.push(`IFNULL(${co}.FILIAL, 0) <> 0`);
	}
	if (f.centro_custo) c.push(`${co}.DEPART = :centro_custo`);
	if (f.projeto) c.push(`${co}.${colProjeto} = :projeto`);
	if (f.atividade) c.push(`${co}.${colAtividade} = :atividade`);
	return c.length ? ` AND ${c.join(' AND ')}` : '';
}

// ---------------------------------------------------------------------------------------------------------------
// Fontes (uma consulta por coluna). `periodo`: { de, ate } ou { antes } (atrasados). Devolvem linhas { data, valor }
// agrupadas (resumo) ou os registros (detalhe).

async function maiorCompensacao() {
	const [r] = await consultar(`SELECT MAX(IFNULL(DIAS_PARA_COMPENSACAO, 0)) d FROM ${FIN()}.tip_rece`, {});
	return Math.min(Math.max(n(r && r.d), 0), 365);
}

function intervalo(coluna, periodo) {
	if (periodo.antes) return `${coluna} < :antes`;
	return `${coluna} BETWEEN :de AND :ate`;
}

const FONTES = {
	async receber(f, periodo, detalhe) {
		if (f.modo === 'realizado') {
			const sel = detalhe
				? `cr.CODIGO codigo, cr.DOCUMENTO documento, cr.FILIAL filial, cr.CLIENTE pessoa, TRIM(cl.NOME) pessoa_nome, cr.VENCIMENTO vencimento,
				   cr.DATA_PGTO data, cr.VALOR valor_titulo, ROUND(cr.VALOR_PAGO - ${cartaoDoTitulo()}, 2) valor, cr.CENTRO_CUSTO plano, TRIM(pf.NOME) plano_nome,
				   cr.DEPART centro, TRIM(cc.NOME) centro_nome, cr.ID_PROJETO projeto, cr.ID_ATIVIDADE atividade`
				: `cr.DATA_PGTO data, SUM(cr.VALOR_PAGO - ${cartaoDoTitulo()}) valor`;
			const juntar = detalhe ? `LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = cr.CLIENTE LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = cr.CENTRO_CUSTO
				LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = cr.DEPART` : '';
			return consultar(`SELECT ${sel} FROM ${FIN()}.ct_receb cr ${juntar}
				WHERE cr.VALOR_PAGO > 0 AND ${intervalo('cr.DATA_PGTO', periodo)} AND ${condicoesTitulo(f, 'cr', true)}
				${detalhe ? 'ORDER BY cr.DATA_PGTO, cr.CODIGO' : 'GROUP BY cr.DATA_PGTO'}`, { ...f, ...periodo });
		}
		// Previsto: pré-filtra pelo vencimento (índice) e confere a data prevista por fora
		const folga = (await maiorCompensacao()) + 3;
		const aberto = periodo.antes ? `cr.VALOR_PAGO <= 0 AND ${SEM_DATA('cr.DATA_PGTO')}` : SEM_DATA('cr.DATA_PGTO');
		const venc = periodo.antes ? 'cr.VENCIMENTO <= :antes' : 'cr.VENCIMENTO BETWEEN DATE_SUB(:de, INTERVAL :folga DAY) AND :ate';
		const sel = detalhe
			? `cr.CODIGO codigo, cr.DOCUMENTO documento, cr.NUM_BLOQUETO bloqueto, cr.FILIAL filial, cr.CLIENTE pessoa, TRIM(cl.NOME) pessoa_nome,
			   cr.VENCIMENTO vencimento, ${sqlDataPrevista()} data, ROUND(cr.VALOR, 2) valor, cr.CENTRO_CUSTO plano, TRIM(pf.NOME) plano_nome,
			   cr.DEPART centro, TRIM(cc.NOME) centro_nome, cr.ID_PROJETO projeto, cr.ID_ATIVIDADE atividade`
			: `${sqlDataPrevista()} data, ROUND(cr.VALOR, 2) valor`;
		const juntar = detalhe ? `LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = cr.CLIENTE LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = cr.CENTRO_CUSTO
			LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = cr.DEPART` : '';
		const linhas = await consultar(`SELECT * FROM (SELECT ${sel} FROM ${FIN()}.ct_receb cr LEFT JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = cr.TIPO_RECEBIMENTO ${juntar}
			WHERE cr.CODIGO <> 0 AND ${venc} AND ${aberto} AND ${condicoesTitulo(f, 'cr', true)}) x
			WHERE ${intervalo('x.data', periodo)} ORDER BY x.data${detalhe ? ', x.codigo' : ''}`, { ...f, ...periodo, folga });
		return detalhe ? linhas : somarPorData(linhas);
	},

	async pagar(f, periodo, detalhe) {
		const realizado = f.modo === 'realizado';
		const coluna = realizado ? 'cp.DATA_PGTO' : 'cp.VENCIMENTO';
		let aberto;
		if (realizado) aberto = 'cp.VALOR_PAGO > 0';
		else aberto = periodo.antes ? 'cp.VALOR_PAGO = 0' : SEM_DATA('cp.DATA_PGTO');
		const valor = realizado ? 'cp.VALOR_PAGO' : 'cp.VALOR';
		const sel = detalhe
			? `cp.CODIGO codigo, cp.DOCUMENTO documento, cp.FILIAL filial, cp.FORNECEDOR pessoa, TRIM(COALESCE(NULLIF(TRIM(ff.RAZAO_SOCIAL), ''), ff.NOME_FANTASIA)) pessoa_nome,
			   cp.VENCIMENTO vencimento, ${coluna} data, ROUND(${valor}, 2) valor, cp.CENTRO_CUSTO plano, TRIM(pf.NOME) plano_nome,
			   cp.DEPART centro, TRIM(cc.NOME) centro_nome, cp.ID_PROJETO projeto, cp.ID_ATIVIDADE atividade`
			: `${coluna} data, SUM(ROUND(${valor}, 2)) valor`;
		const juntar = detalhe ? `LEFT JOIN ${PUB()}.cad_forn ff ON ff.CODIGO = cp.FORNECEDOR LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = cp.CENTRO_CUSTO
			LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = cp.DEPART` : '';
		return consultar(`SELECT ${sel} FROM ${FIN()}.ct_pagar cp ${juntar}
			WHERE cp.CODIGO <> 0 AND ${intervalo(coluna, periodo)} AND ${aberto} AND ${condicoesTitulo(f, 'cp', false)}
			${detalhe ? `ORDER BY ${coluna}, cp.CODIGO` : `GROUP BY ${coluna}`}`, { ...f, ...periodo });
	},

	async cheques_receb(f, periodo, detalhe) {
		const realizado = f.modo === 'realizado';
		const coluna = realizado ? 'ch.DATA_BAIXA' : 'ch.VENCIMENTO';
		const situacao = realizado ? `ch.SITUACAO <> 'C' AND ${COM_DATA('ch.DATA_BAIXA')}` : "ch.SITUACAO = 'C'";
		const empresa = realizado ? contaDaEmpresa(f, 'ch.CONTA_DEPOSITO') : chequeDaEmpresa(f);
		const sel = detalhe
			? `ch.CODIGO codigo, ch.NUM_CHEQUE numero, ch.CLIENTE pessoa, TRIM(cl.NOME) pessoa_nome, TRIM(ch.EMITENTE) emitente, ch.VENCIMENTO vencimento,
			   ${coluna} data, ROUND(ch.VALOR, 2) valor, ch.SITUACAO situacao`
			: `${coluna} data, SUM(ROUND(ch.VALOR, 2)) valor`;
		const juntar = detalhe ? `LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = ch.CLIENTE` : '';
		return consultar(`SELECT ${sel} FROM ${FIN()}.cheques ch ${juntar}
			WHERE ch.CODIGO <> 0 AND ${situacao} AND ${intervalo(coluna, periodo)}${empresa}${conciliadoMvto(f, 'ch.CHAVE_MVTO')}
			${detalhe ? `ORDER BY ${coluna}, ch.CODIGO` : `GROUP BY ${coluna}`}`, { ...f, ...periodo });
	},

	async cartoes(f, periodo, detalhe, contas) {
		const realizado = f.modo === 'realizado';
		const valor = realizado ? 'cm.VALOR_BRUTO' : 'cm.VALOR_LIQ';
		const baixado = realizado ? "cm.BAIXADO <> 'N'" : "cm.BAIXADO = 'N'";
		const sel = detalhe
			? `cm.CODIGO codigo, cm.CONTA conta, TRIM(ct.NOME) conta_nome, cm.CARTAO cartao, TRIM(car.NOME) cartao_nome, cm.DOC_CARTAO documento,
			   cm.PARCELA parcela, cm.DATA_LANCAMENTO lancamento, cm.DATA_CREDITO data, ROUND(${valor}, 2) valor`
			: `cm.DATA_CREDITO data, SUM(ROUND(${valor}, 2)) valor`;
		const juntar = detalhe ? `LEFT JOIN ${FIN()}.ct_mvto ct ON ct.CODIGO = cm.CONTA LEFT JOIN ${FIN()}.ct_cartao car ON car.CARTAO = cm.CARTAO AND car.CONTA = cm.CONTA` : '';
		return consultar(`SELECT ${sel} FROM ${FIN()}.cartao_mvtos cm ${juntar}
			WHERE cm.CODIGO <> 0 AND ${baixado} AND ${intervalo('cm.DATA_CREDITO', periodo)} AND cm.CONTA IN (:contas)${conciliadoMvto(f, 'cm.MVTO_DIN')}
			${detalhe ? 'ORDER BY cm.DATA_CREDITO, cm.CODIGO' : 'GROUP BY cm.DATA_CREDITO'}`, { ...f, ...periodo, contas: contas.length ? contas : [-1] });
	},

	async cheques_emit(f, periodo, detalhe) {
		const realizado = f.modo === 'realizado';
		const coluna = realizado ? 'ch.DATA_BAIXA' : 'ch.VENCIMENTO';
		const situacao = realizado ? `ch.SITUACAO <> 'C' AND ${COM_DATA('ch.DATA_BAIXA')}` : "ch.SITUACAO = 'A' AND ch.VALOR > 0";
		const sel = detalhe
			? `ch.CODIGO codigo, ch.NUM_CHEQUE numero, ch.FORNECEDOR pessoa, TRIM(COALESCE(NULLIF(TRIM(ff.RAZAO_SOCIAL), ''), ff.NOME_FANTASIA)) pessoa_nome,
			   TRIM(ch.HISTORICO) historico, ch.CONTA conta, TRIM(ct.NOME) conta_nome, ch.VENCIMENTO vencimento, ${coluna} data, ROUND(ch.VALOR, 2) valor`
			: `${coluna} data, SUM(ROUND(ch.VALOR, 2)) valor`;
		const juntar = detalhe ? `LEFT JOIN ${PUB()}.cad_forn ff ON ff.CODIGO = ch.FORNECEDOR LEFT JOIN ${FIN()}.ct_mvto ct ON ct.CODIGO = ch.CONTA` : '';
		return consultar(`SELECT ${sel} FROM ${FIN()}.che_emit ch ${juntar}
			WHERE ch.CODIGO <> 0 AND ${situacao} AND ${intervalo(coluna, periodo)}${contaDaEmpresa(f, 'ch.CONTA')}${conciliadoMvto(f, 'ch.CHAVE_MVTO')}
			${detalhe ? `ORDER BY ${coluna}, ch.CODIGO` : `GROUP BY ${coluna}`}`, { ...f, ...periodo });
	},

	async pedidos_venda(f, periodo, detalhe) {
		const filtros = filtrosPedido(f, 'co', 'ID_PROJETO', 'ID_ATIVIDADE');
		// AI = aprovado; FP = faturado parcialmente com item ainda a faturar (o desktop repetia a parcela por item)
		const situacao = `(co.SITUACAO = 'AI' OR (co.SITUACAO = 'FP' AND EXISTS (SELECT 1 FROM ${PRI()}.pro_orca po WHERE po.ORCAMENTO = co.CODIGO AND (po.QUANTIDADE - po.QTDE_FATURADA) > 0)))`;
		const sel = detalhe
			? `co.CODIGO codigo, co.FILIAL filial, co.ID_INTERNA id_interna, co.SITUACAO situacao, co.DATA_PEDIDO pedido_em, co.CLIENTE pessoa, TRIM(cl.NOME) pessoa_nome,
			   TRIM(co.CONTATO) contato, co.VENDEDOR vendedor, TRIM(v.NOME) vendedor_nome, co.PREVISAO_ENTREGA previsao_entrega, pa.PARCELA parcela,
			   pa.VENCIMENTO data, ROUND(pa.VALOR, 2) valor`
			: 'pa.VENCIMENTO data, SUM(ROUND(pa.VALOR, 2)) valor';
		const juntar = detalhe ? `LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = co.CLIENTE LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = co.VENDEDOR` : '';
		return consultar(`SELECT ${sel} FROM ${PRI()}.cad_orca co JOIN ${PRI()}.par_orca pa ON pa.ORCAMENTO = co.CODIGO ${juntar}
			WHERE ${situacao} AND ${intervalo('pa.VENCIMENTO', periodo)} AND pa.VALOR > 0${filtros}
			${detalhe ? 'ORDER BY pa.VENCIMENTO, co.CODIGO, pa.PARCELA' : 'GROUP BY pa.VENCIMENTO'}`, { ...f, ...periodo });
	},

	async pedidos_compra(f, periodo, detalhe) {
		const filtros = filtrosPedido(f, 'co', 'PROJETO_ID', 'ATIVIDADE_ID');
		const situacao = `(co.SITUACAO = 'AI' OR (co.SITUACAO = 'FP' AND EXISTS (SELECT 1 FROM ${PRI()}.pro_comp po WHERE po.ORDEM = co.CODIGO AND (po.QUANTIDADE - po.QTDE_FATURADA) > 0)))`;
		const sel = detalhe
			? `co.CODIGO codigo, co.FILIAL filial, co.NUMERO numero, co.SITUACAO situacao, co.DATA_PEDIDO pedido_em, co.FORNECEDOR pessoa,
			   TRIM(COALESCE(NULLIF(TRIM(ff.RAZAO_SOCIAL), ''), ff.NOME_FANTASIA)) pessoa_nome, pc.PARCELA parcela, pc.VENCIMENTO data, ROUND(pc.VALOR, 2) valor`
			: 'pc.VENCIMENTO data, SUM(ROUND(pc.VALOR, 2)) valor';
		const juntar = detalhe ? `LEFT JOIN ${PUB()}.cad_forn ff ON ff.CODIGO = co.FORNECEDOR` : '';
		return consultar(`SELECT ${sel} FROM ${PRI()}.cad_comp co JOIN ${PRI()}.par_comp pc ON pc.ORDEM = co.CODIGO ${juntar}
			WHERE ${situacao} AND ${intervalo('pc.VENCIMENTO', periodo)} AND pc.VALOR > 0${filtros}
			${detalhe ? 'ORDER BY pc.VENCIMENTO, co.CODIGO, pc.PARCELA' : 'GROUP BY pc.VENCIMENTO'}`, { ...f, ...periodo });
	},
};

const isoData = (v) => {
	if (!v) return '';
	if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
	return String(v).slice(0, 10);
};

function somarPorData(linhas) {
	const m = new Map();
	for (const l of linhas) {
		const d = isoData(l.data);
		m.set(d, (m.get(d) || 0) + n(l.valor));
	}
	return [...m.entries()].map(([data, valor]) => ({ data, valor }));
}

// ---------------------------------------------------------------------------------------------------------------
// Contas

const TIPOS_CONTA = { B: 'Bancária', F: 'Financeira', C: 'Caixa', T: 'Transição' };

/**
 * Contas do quadro (como o desktop: sem caixa e transição), das empresas escolhidas e liberadas ao usuário, com o saldo
 * do sistema, o conciliado e a pendência até a data de corte. `condicaoAcesso` vem de contasAcesso.condicao.
 */
async function contas(f, condicaoAcesso) {
	const corte = f.modo === 'realizado' ? '<' : '<=';
	const where = [`c.CODIGO <> 0`, `c.TIPO_CONTA NOT IN ('T', 'C')`];
	if (f.contas_inativas !== 'S') where.push(`c.ATIVA = 'S'`);
	if (f.tipo_conta) where.push(`c.TIPO_CONTA = :tipo_conta`);
	if (f.filiais) where.push(`c.FILIAL IN (:filiais)`);
	const linhas = await consultar(`SELECT c.CODIGO codigo, TRIM(c.NOME) nome, TRIM(c.BANCO) banco, TRIM(c.AGENCIA) agencia, TRIM(c.CONTA) numero,
			c.TIPO_CONTA tipo, c.FILIAL filial, c.ATIVA ativa, IFNULL(c.LIMITE, 0) limite,
			COALESCE((SELECT SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)) FROM ${FIN()}.mv_conta m
				WHERE m.CONTA = c.CODIGO AND m.CODIGO <> 0 AND m.DATA_MVTO ${corte} :ini), 0) sistema,
			COALESCE((SELECT SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)) FROM ${FIN()}.mv_conta m
				WHERE m.CONTA = c.CODIGO AND m.CODIGO <> 0 AND m.CONCILIADO = 'S' AND m.DATA_CONCILIACAO > '1900-01-01' AND m.DATA_CONCILIACAO ${corte} :ini), 0) conciliado
		FROM ${FIN()}.ct_mvto c WHERE ${where.join(' AND ')}${condicaoAcesso} ORDER BY c.NOME`, f);
	return linhas.map((c) => {
		const limite = f.limite === 'S' ? r2(c.limite) : 0;
		const sistema = r2(n(c.sistema) + limite);
		const conciliado = r2(c.conciliado);
		return {
			codigo: n(c.codigo), nome: c.nome, banco: c.banco || '', agencia: c.agencia || '', numero: c.numero || '',
			tipo: c.tipo, tipo_nome: TIPOS_CONTA[c.tipo] || c.tipo, filial: n(c.filial), ativa: c.ativa === 'S',
			limite, saldo_sistema: sistema, saldo_conciliado: conciliado, pendencia: r2(sistema - conciliado),
			selecionada: f.contas === null || f.contas.includes(n(c.codigo)),
		};
	});
}

// ---------------------------------------------------------------------------------------------------------------
// Montagem

/** Junta as colunas por dia, calcula totais e o saldo acumulado. Pura (testada em test/financeiro/fluxo_caixa.test.js). */
function montar({ modo, porColuna, atrasados, saldoInicial }) {
	const colunas = COLUNAS[modo];
	const dias = new Map();
	for (const col of colunas) {
		for (const l of porColuna[col] || []) {
			const d = isoData(l.data);
			if (!d) continue;
			if (!dias.has(d)) dias.set(d, Object.fromEntries(colunas.map((c) => [c, 0])));
			dias.get(d)[col] += n(l.valor);
		}
	}
	const fechar = (v) => {
		const linha = Object.fromEntries(colunas.map((c) => [c, r2(v[c])]));
		linha.total_credito = r2(CREDITOS[modo].reduce((s, c) => s + n(v[c]), 0));
		linha.total_debito = r2(DEBITOS[modo].reduce((s, c) => s + n(v[c]), 0));
		linha.resultado = r2(linha.total_credito - linha.total_debito);
		return linha;
	};
	let saldo = r2(saldoInicial);
	let linhaAtrasados = null;
	if (atrasados) {
		linhaAtrasados = fechar(atrasados);
		saldo = r2(saldo + linhaAtrasados.resultado);
		linhaAtrasados.saldo = saldo;
	}
	const linhas = [...dias.keys()].sort().map((d) => {
		const linha = { data: d, ...fechar(dias.get(d)) };
		saldo = r2(saldo + linha.resultado);
		linha.saldo = saldo;
		return linha;
	});
	const soma = (campo) => r2([...(linhaAtrasados ? [linhaAtrasados] : []), ...linhas].reduce((s, l) => s + n(l[campo]), 0));
	const totais = Object.fromEntries([...colunas, 'total_credito', 'total_debito', 'resultado'].map((c) => [c, soma(c)]));
	return { atrasados: linhaAtrasados, linhas, totais, saldo_inicial: r2(saldoInicial), saldo_final: saldo };
}

/** Fluxo completo: contas, atrasados, dias, totais. */
async function calcular(f, condicaoAcesso) {
	const listaContas = await contas(f, condicaoAcesso);
	const escolhidas = listaContas.filter((c) => c.selecionada);
	const codigos = escolhidas.map((c) => c.codigo);
	const somaContas = (campo) => r2(escolhidas.reduce((s, c) => s + c[campo], 0));
	const saldos = { sistema: somaContas('saldo_sistema'), conciliado: somaContas('saldo_conciliado'), pendencia: somaContas('pendencia') };
	const saldoInicial = f.saldo_inicial === 'nenhum' ? 0 : saldos[f.saldo_inicial];

	const colunas = COLUNAS[f.modo].filter((c) => f.pedidos === 'S' || !c.startsWith('pedidos_'));
	const periodo = { de: f.ini, ate: f.fim };
	const [porColuna, atrasados] = await Promise.all([
		Promise.all(colunas.map((c) => FONTES[c](f, periodo, false, codigos))).then((r) => Object.fromEntries(colunas.map((c, i) => [c, r[i]]))),
		f.atrasados === 'S'
			? Promise.all(colunas.filter((c) => !c.startsWith('pedidos_')).map((c) => FONTES[c](f, { antes: f.hoje }, false, codigos)
				.then((r) => [c, r.reduce((s, l) => s + n(l.valor), 0)]))).then(Object.fromEntries)
			: null,
	]);
	const fluxo = montar({ modo: f.modo, porColuna, atrasados, saldoInicial });
	return {
		modo: f.modo, data_inicial: f.ini, data_final: f.fim, hoje: f.hoje,
		colunas: COLUNAS[f.modo].filter((c) => f.pedidos === 'S' || !c.startsWith('pedidos_')),
		creditos: CREDITOS[f.modo], debitos: DEBITOS[f.modo],
		contas: listaContas,
		saldos_contas: saldos,
		...fluxo,
	};
}

/** Registros de uma célula (duplo clique do desktop). `data` = dia; `atrasados` = antes de hoje. */
async function detalhar(f, coluna, { data, atrasados }, condicaoAcesso) {
	if (!COLUNAS[f.modo].includes(coluna)) throw { status: 422, message: 'Coluna inválida.' };
	if (coluna.startsWith('pedidos_') && f.pedidos !== 'S') throw { status: 422, message: 'Marque "Considerar pedidos" para ver os pedidos.' };
	let periodo;
	if (atrasados) {
		if (f.atrasados !== 'S' || coluna.startsWith('pedidos_')) throw { status: 422, message: 'Sem atrasados nesta coluna.' };
		periodo = { antes: f.hoje };
	} else {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) throw { status: 422, message: 'Informe o dia.' };
		periodo = { de: data, ate: data };
	}
	const codigos = coluna === 'cartoes' ? (await contas(f, condicaoAcesso)).filter((c) => c.selecionada).map((c) => c.codigo) : [];
	const linhas = await FONTES[coluna](f, periodo, true, codigos);
	return linhas.map(normalizarRegistro);
}

function normalizarRegistro(l) {
	const s = { ...l };
	for (const k of Object.keys(s)) {
		if (s[k] instanceof Date) s[k] = isoData(s[k]);
		else if (['valor', 'valor_titulo'].includes(k)) s[k] = r2(s[k]);
	}
	return s;
}

/**
 * Registros de uma coluna no período inteiro, mais os atrasados (marcados com `atrasado: true`) quando o filtro os
 * inclui: as mesmas consultas do fluxo, para painéis e exportações (ex.: Dashboard Financeiro). `codigosContas`: as
 * contas escolhidas, quando já calculadas (só a coluna cartoes usa).
 */
async function listarPeriodo(f, coluna, condicaoAcesso, codigosContas = null) {
	if (!COLUNAS[f.modo].includes(coluna)) throw { status: 422, message: 'Coluna inválida.' };
	let codigos = [];
	if (coluna === 'cartoes') {
		codigos = codigosContas || (await contas(f, condicaoAcesso)).filter((c) => c.selecionada).map((c) => c.codigo);
	}
	const consultas = [FONTES[coluna](f, { de: f.ini, ate: f.fim }, true, codigos)];
	if (f.atrasados === 'S' && !coluna.startsWith('pedidos_')) {
		consultas.unshift(FONTES[coluna](f, { antes: f.hoje }, true, codigos).then((l) => l.map((x) => ({ ...x, atrasado: true }))));
	}
	return (await Promise.all(consultas)).flat().map(normalizarRegistro);
}

module.exports = { COLUNAS, CREDITOS, DEBITOS, lerFiltros, calcular, detalhar, listarPeriodo, montar, sqlDataPrevista, _interno: { condicoesTitulo, filtrosPedido, somarPorData } };

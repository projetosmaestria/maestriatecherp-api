/*
 * Conferência do Dashboard de metas (services/vendas/meta_venda/dashboard) com o desktop (TFRM_DashboardMetasVendas),
 * SÓ LEITURA, direto no banco (sem subir o app.js, que grava estrutura): para cada meta, compara por vendedor
 *   desktop   a consulta de setDadosMeta reproduzida como está (somada por vendedor, como se lê a grade)
 *   novo      o serviço novo (painel)
 * e explica a diferença item a item: cada item de nota (e cada devolução) é classificado pela primeira regra em que os
 * dois cálculos divergem (D1–D14 de dashboard_metas.md).
 *
 * Uso: node docs/metas/conferencia_desktop.js <base> [<id_meta> ...]   (sem ids: as 3 metas mais recentes já iniciadas)
 * Lê DB_HOST, DB_PORT, DB_USER, DB_PASSWORD do .env da pasta atual (ou ENV_API=<caminho do .env>).
 */
process.env.MULTI_EMPRESA = 'N';
const [base, ...ids] = process.argv.slice(2);
if (!base) { console.error('Informe a base (prefixo), ex.: aguia'); process.exit(1); }
process.env.DB_PREFIX = base;
require('dotenv').config({ path: process.env.ENV_API || '.env' });
process.env.DB_PREFIX = base;

const b = require('../../services/financeiro/baixa/banco');
const dashboard = require('../../services/vendas/meta_venda/dashboard');
const dr = require('../../services/vendas/meta_venda/dashboard_regras');
const regras = require('../../services/vendas/meta_venda/regras');

const P = `${base}_principal`;
const U = `${base}_publico`;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** setDadosMeta do desktop, como está (permissão 033.17 liberada; empresa da meta). */
function sqlDesktop(m, temLista) {
	const ini = m.ini; const fim = m.fim; const id = m.id;
	const imp = m.CONSIDERAR_IMPOSTOS === 'S'; const dev = m.CONSIDERAR_DEVOLUCOES === 'S'; const fre = m.CONSIDERAR_FRETES === 'S';
	const devol = `Select Sum(M.TOTAL) AS TOT_DEVOL From ${P}.mvto_produtos As M Inner Join ${P}.cad_nf As N On N.CODIGO = M.CHAVE_MVTO
		Left Outer Join ${P}.transacoes As T On (T.CODIGO = N.TRANSACAO And T.FILIAL = N.FILIAL)
		Inner Join ${P}.metas_transacao MMT On MMT.LIG_ID_TRANSACAO = N.TRANSACAO and MMT.FILIAL_TRANSACAO = N.FILIAL
		Where N.CANCELADA <> "S" And N.DATA_SAIDA_ENTRADA >= "${ini}" And N.DATA_SAIDA_ENTRADA <= "${fim}"
		And N.VEND1 = CN.VEND1 And N.FILIAL = CN.FILIAL and T.TIPO = "D" and MMT.LIG_ID_META = ${id} Group By N.VEND1`;
	const textoDevol = dev ? ` ( Coalesce( (${devol}),0 ) ) ` : '';
	const liq = imp && fre ? `SUM( MP.TOTAL - TR.VALOR_ICMS - MP.FRETE )` : imp ? `SUM( MP.TOTAL - TR.VALOR_ICMS )` : `SUM( MP.TOTAL)`;
	return `Select CN.FILIAL, CN.VEND1 As COD_VEND, SUM(MP.TOTAL) As TOTAL_BRUTO, SUM(MP.VALOR_DESCONTO) As TOT_DESCONTO, SUM(MP.FRETE) As TOTAL_FRETE,
		SUM(TR.VALOR_ICMS) As TOTAL_ICMS, (( ${liq} - ${textoDevol || ''} ${textoDevol ? '' : '0'} - SUM(MP.VALOR_DESCONTO) )) As TOT_LIQ, MMV.VALOR_META
		From ${P}.mvto_produtos As MP
		Inner Join ${P}.mvto_tributos TR on TR.CHAVE_MVTO = MP.CHAVE_MVTO And TR.PRODUTO = MP.PRODUTO And TR.ITEM = MP.ITEM And TR.PROD_SERV="P"
		Left Outer Join ${P}.cad_nf As CN On CN.CODIGO = MP.CHAVE_MVTO
		Left Outer Join ${P}.transacoes As T On (T.CODIGO = CN.TRANSACAO And T.FILIAL = CN.FILIAL)
		inner join ${P}.metas_vendedor MMV On MMV.LIG_ID_VENDEDOR = CN.VEND1
		Where CN.CANCELADA <> "S" And CN.SITUACAO_NFE <> "D" And MP.TIPO = "F" And T.ENT_SAI = "S"
		${temLista ? `And (Exists (Select mt.lig_id_transacao from ${P}.metas_transacao mt where mt.lig_id_transacao = CN.TRANSACAO and mt.filial_transacao = CN.FILIAL and mt.LIG_ID_META = ${id} ) )` : ''}
		And CN.DATA_SAIDA_ENTRADA between "${ini}" and "${fim}" And MMV.LIG_ID_META = ${id}
		${Number(m.LIG_ID_FILIAL) ? `And CN.FILIAL = ${Number(m.LIG_ID_FILIAL)}` : ''}
		Group By CN.FILIAL, CN.VEND1`;
}

/** Itens (produtos de faturamento e serviços) das notas de saída do período, na empresa da meta, com o que cada regra precisa. */
function sqlItens(m) {
	const filial = Number(m.LIG_ID_FILIAL) ? `AND CN.FILIAL = ${Number(m.LIG_ID_FILIAL)}` : '';
	const nota = `CN.VEND1 AS vend, CN.FILIAL AS filial, IFNULL(CN.CANCELADA,'N') AS nf_canc, IFNULL(CN.SITUACAO_NFE,'') AS nfe, IFNULL(CN.SITUACAO_NFSE,'') AS nfse,
		T.TIPO AS tipo, T.ENT_SAI AS es,
		EXISTS (SELECT 1 FROM ${P}.metas_transacao mt WHERE mt.LIG_ID_META = ${m.id} AND mt.LIG_ID_TRANSACAO = CN.TRANSACAO AND mt.FILIAL_TRANSACAO = CN.FILIAL) AS na_lista`;
	const de = `FROM ${P}.cad_nf CN FORCE INDEX (DATA_SAIDA_ENTRADA) JOIN ${P}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL`;
	const onde = `WHERE CN.DATA_SAIDA_ENTRADA BETWEEN '${m.ini}' AND '${m.fim}' ${filial} AND T.ENT_SAI = 'S'`;
	return `SELECT 'P' AS ps, ${nota}, IFNULL(MP.CANCELADA,'N') AS it_canc, TR.CHAVE_MVTO IS NOT NULL AS tem_trib,
			MP.TOTAL AS bruto, MP.VALOR_DESCONTO AS desconto, MP.FRETE AS frete, IFNULL(TR.VALOR_ICMS,0) AS icms,
			IFNULL(TR.VALOR_FCP,0) + IFNULL(TR.VALOR_PIS,0) + IFNULL(TR.VALOR_COFINS,0) AS outros_imp
		${de} JOIN ${P}.mvto_produtos MP ON MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F'
		LEFT JOIN ${P}.mvto_tributos TR ON TR.CHAVE_MVTO = MP.CHAVE_MVTO AND TR.PRODUTO = MP.PRODUTO AND TR.ITEM = MP.ITEM AND TR.PROD_SERV = 'P'
		${onde}
		UNION ALL
		SELECT 'S', ${nota}, IFNULL(MS.CANCELADA,'N'), TR.CHAVE_MVTO IS NOT NULL, MS.TOTAL, MS.VALOR_DESCONTO, 0, 0,
			IFNULL(TR.VALOR_ISS,0) + IFNULL(TR.VALOR_PIS,0) + IFNULL(TR.VALOR_COFINS,0)
		${de} JOIN ${P}.mvto_servicos MS ON MS.CHAVE_MVTO = CN.CODIGO
		LEFT JOIN ${P}.mvto_tributos TR ON TR.CHAVE_MVTO = MS.CHAVE_MVTO AND TR.PRODUTO = MS.SERVICO AND TR.ITEM = MS.ITEM AND TR.PROD_SERV = 'S'
		${onde}`;
}

/** Devoluções que o desktop desconta: Σ total (sem desconto) das notas de transação D da lista, por vendedor e empresa. */
function sqlDevolucaoDesktop(m) {
	return `SELECT N.VEND1 AS vend, N.FILIAL AS filial, SUM(M.TOTAL) AS t FROM ${P}.mvto_produtos M JOIN ${P}.cad_nf N ON N.CODIGO = M.CHAVE_MVTO
		LEFT JOIN ${P}.transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
		JOIN ${P}.metas_transacao MMT ON MMT.LIG_ID_TRANSACAO = N.TRANSACAO AND MMT.FILIAL_TRANSACAO = N.FILIAL AND MMT.LIG_ID_META = ${m.id}
		WHERE N.CANCELADA <> 'S' AND N.DATA_SAIDA_ENTRADA BETWEEN '${m.ini}' AND '${m.fim}' AND T.TIPO = 'D' GROUP BY N.VEND1, N.FILIAL`;
}

/**
 * Valor de cada item nos dois cálculos e a primeira regra em que divergem.
 * Venda: desktop = (só produtos, com impostos, nota não cancelada nem denegada, saída, lista ou qualquer saída, vendedor com meta)
 * Devolução: desktop = (transação D, na lista, nota não cancelada; total sem desconto; qualquer vendedor com venda na empresa)
 */
function classificarVenda(i, ctx) {
	const k = ctx.calc;
	const novoValor = r2(i.bruto - i.desconto + (k.fretes ? i.frete : 0) - (k.impostos ? i.icms + i.outros_imp : 0));
	const desk = r2(i.bruto - i.desconto - (k.impostos ? i.icms : 0) - (k.impostos && k.fretes ? i.frete : 0));
	const notaOk = i.nf_canc !== 'S' && i.nfe !== 'D';
	const deskEntra = i.ps === 'P' && Number(i.tem_trib) && notaOk && i.es === 'S' && (!ctx.temLista || Number(i.na_lista)) && true;
	const novoEntra = i.it_canc !== 'S' && notaOk && i.nfse !== 'D' && i.es === 'S' && (ctx.criterio.vendas_por_lista ? Number(i.na_lista) : i.tipo === 'V');
	let motivo = null;
	if (deskEntra && !novoEntra) {
		if (i.it_canc === 'S') motivo = 'D13 item cancelado (desktop soma)';
		else if (i.nfse === 'D') motivo = 'NFS-e denegada (desktop soma)';
		else motivo = 'D12 saída que não é venda (desktop soma sem transações na meta)';
	} else if (!deskEntra && novoEntra) {
		if (i.ps === 'S') motivo = 'D4 serviço (desktop ignora)';
		else if (!Number(i.tem_trib)) motivo = 'D11 item sem linha de impostos (desktop perde)';
		else motivo = 'outro (investigar)';
	} else if (deskEntra && novoEntra && Math.abs(desk - novoValor) > 0.004) {
		motivo = k.fretes ? 'D2 frete (desktop subtrai; novo soma)' : 'D3 impostos FCP/PIS/COFINS (desktop só ICMS)';
	}
	return { desk: deskEntra ? desk : 0, novo: novoEntra ? novoValor : 0, motivo };
}

async function conferir(m) {
	const ctxAll = { filiais: '', filiaisEmpresa: '', empresaLiberada: async () => true, restrito: false, usuario: 0 };
	const r = await dashboard.painel(m.id, {}, ctxAll);
	const lista = await dashboard.transacoesDaMeta(m.id);
	const criterio = dr.criterioTransacoes(lista);
	const calc = dr.calculo(m);
	const comMeta = new Set((await b.consultar(`SELECT LIG_ID_VENDEDOR v FROM ${P}.metas_vendedor WHERE LIG_ID_META = ${m.id}`)).map((x) => Number(x.v)));
	const deskLinhas = await b.consultar(sqlDesktop(m, lista.length > 0));
	const desk = new Map();
	for (const l of deskLinhas) desk.set(Number(l.COD_VEND), r2((desk.get(Number(l.COD_VEND)) || 0) + Number(l.TOT_LIQ)));

	// Item a item (vendas)
	const ctx = { calc, criterio, comMeta, temLista: lista.length > 0 };
	const itens = await b.consultar(sqlItens(m, false));
	const motivos = new Map();
	let deskItens = 0;
	let novoItens = 0;
	let semMeta = 0;
	for (const i of itens.map((x) => ({ ...x, vend: Number(x.vend), bruto: +x.bruto, desconto: +x.desconto, frete: +x.frete, icms: +x.icms, outros_imp: +x.outros_imp }))) {
		const c = classificarVenda(i, ctx);
		if (!comMeta.has(i.vend)) { semMeta += c.novo; continue; } // fora dos dois totais (o novo mostra à parte)
		deskItens += c.desk;
		novoItens += c.novo;
		if (c.motivo) motivos.set(c.motivo, (motivos.get(c.motivo) || 0) + (c.novo - c.desk));
	}
	// Devoluções: o desktop desconta, de cada vendedor e empresa com venda na grade, Σ total das transações D da lista
	const pares = new Set(deskLinhas.map((l) => `${Number(l.COD_VEND)}/${Number(l.FILIAL)}`));
	const deskDev = calc.devolucoes ? r2((await b.consultar(sqlDevolucaoDesktop(m))).filter((l) => pares.has(`${Number(l.vend)}/${Number(l.filial)}`)).reduce((t, l) => t + Number(l.t), 0)) : 0;
	const totalDesk = r2([...desk.values()].reduce((s, v) => s + v, 0));
	const novoVend = r.vendedores.filter((v) => !v.sem_meta);
	const totalNovo = r2(novoVend.reduce((s, v) => s + v.realizado, 0));
	const devNovo = r2(novoVend.reduce((s, v) => s + (calc.devolucoes ? v.devolucoes.valor : 0), 0));
	return {
		meta: m.id, descricao: m.DESCRICAO, periodo: `${m.ini} a ${m.fim}`, empresa: Number(m.LIG_ID_FILIAL) || 'todas', transacoes: lista.length,
		calculo: Object.entries(calc).filter(([, v]) => v).map(([k]) => k).join(',') || '-',
		vendedores_meta: comMeta.size, vendedores_desktop: desk.size, vendedores_novo_com_meta: novoVend.length, vendedores_sem_meta: r.vendedores.length - novoVend.length,
		desktop: totalDesk, desktop_itens_reproduzido: r2(deskItens - deskDev),
		novo: totalNovo, novo_itens_reproduzido: r2(novoItens - devNovo),
		diferenca: r2(totalNovo - totalDesk),
		explicacao: Object.fromEntries([...motivos.entries()].map(([k, v]) => [k, r2(v)]).filter(([, v]) => Math.abs(v) >= 0.01)
			.concat(calc.devolucoes ? [['D1 devoluções (desktop − novo)', r2(deskDev - devNovo)]] : [])),
		soma_explicacao: r2([...motivos.values()].reduce((t, v) => t + v, 0) + deskDev - devNovo),
		vendas_sem_meta_novo: r2(semMeta),
		meta_repetida_desktop: r2(deskLinhas.reduce((s, l) => s + Number(l.VALOR_META), 0) - [...new Set(deskLinhas.map((l) => Number(l.COD_VEND)))].reduce((s, v) => s + Number((deskLinhas.find((l) => Number(l.COD_VEND) === v) || {}).VALOR_META || 0), 0)),
	};
}

(async () => {
	const metas = ids.length
		? await b.consultar(`SELECT * FROM ${P}.metas WHERE ID_META IN (:ids)`, { ids: ids.map(Number) })
		: await b.consultar(`SELECT * FROM ${P}.metas WHERE ID_META <> 0 AND DATA_INICIAL <= CURDATE() ORDER BY DATA_INICIAL DESC, ID_META DESC LIMIT 3`);
	for (const c of metas) {
		const m = { ...c, id: Number(c.ID_META), ini: regras.dataIso(c.DATA_INICIAL), fim: regras.dataIso(c.DATA_FINAL) };
		console.log(JSON.stringify({ base, ...(await conferir(m)) }, null, 1));
	}
	process.exit(0);
})().catch((e) => { console.error('ERRO', e); process.exit(1); });

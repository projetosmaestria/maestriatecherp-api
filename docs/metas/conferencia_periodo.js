/*
 * Conferência das metas do Dashboard de vendedores, SÓ LEITURA, direto no banco (sem subir o app.js): para cada mês,
 * compara o painel antigo (montado no navegador com /metas e /faturamentos) com o serviço novo (GET /meta_venda/periodo):
 *   antes   meta = soma inteira de toda meta que toca o mês (ativa ou não); gráfico anual = meta no mês em que começa;
 *           realizado = soma do TOTAL_NF das notas de cliente das transações com GERAR_BI = 'S' (chaves de impostos e
 *           frete marcadas, o padrão da tela), de todos os vendedores
 *   depois  meta distribuída pelos dias úteis de cada meta (inativa só depois de encerrada); realizado pelas regras de cada meta, só de quem tem meta
 * Visão de quem vê tudo (017.83), sem filtro de empresa, vendedor ou departamento.
 *
 * Uso: node docs/metas/conferencia_periodo.js <base> <ano> [<mês> ...]   (sem meses: os 12)
 * Lê DB_HOST, DB_PORT, DB_USER, DB_PASSWORD do .env da pasta atual (ou ENV_API=<caminho do .env>).
 */
process.env.MULTI_EMPRESA = 'N';
const [base, anoTexto, ...mesesTexto] = process.argv.slice(2);
if (!base || !anoTexto) { console.error('Informe a base e o ano, ex.: aguia 2026 10 11'); process.exit(1); }
process.env.DB_PREFIX = base;
require('dotenv').config({ path: process.env.ENV_API || '.env' });
process.env.DB_PREFIX = base;

const b = require('../../services/financeiro/baixa/banco');
const periodo = require('../../services/vendas/meta_venda/periodo');
const pr = require('../../services/vendas/meta_venda/periodo_regras');

const P = `${base}_principal`;
const ano = Number(anoTexto);
const meses = mesesTexto.length ? mesesTexto.map(Number) : Array.from({ length: 12 }, (_, i) => i + 1);
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const brl = (v) => (v === null || v === undefined ? '—' : r2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const pct = (a, m) => (m > 0 ? `${((a / m) * 100).toFixed(1)}%` : '—');

async function antes(mes) {
	const { ini, fim } = pr.limitesMes(ano, mes);
	const [meta] = await b.consultar(`SELECT IFNULL(SUM(mv.VALOR_META), 0) AS v FROM ${P}.metas m JOIN ${P}.metas_vendedor mv ON mv.LIG_ID_META = m.ID_META
		WHERE m.DATA_INICIAL <= :fim AND m.DATA_FINAL >= :ini`, { ini, fim });
	const [noInicio] = await b.consultar(`SELECT IFNULL(SUM(mv.VALOR_META), 0) AS v FROM ${P}.metas m JOIN ${P}.metas_vendedor mv ON mv.LIG_ID_META = m.ID_META
		WHERE m.DATA_INICIAL BETWEEN :ini AND :fim`, { ini, fim });
	const [fat] = await b.consultar(`SELECT IFNULL(SUM(CN.TOTAL_NF), 0) AS v FROM ${P}.cad_nf CN
		WHERE CN.CLI_FOR = 'C' AND DATE(CN.DATA_SAIDA_ENTRADA) BETWEEN :ini AND :fim
		AND CN.TRANSACAO IN (SELECT t.CODIGO FROM ${P}.transacoes t WHERE t.GERAR_BI = 'S')`, { ini, fim });
	return { meta: Number(meta.v), metaGrafico: Number(noInicio.v), realizado: Number(fat.v) };
}

(async () => {
	const inicio = Date.now();
	const ctx = { usuario: 0, vendedorRestrito: false, departamentoRestrito: false, filiais: '', filiaisMeta: '', empresaLiberada: async () => true };
	const novoAno = await periodo.periodo({ ano, mes: meses[0] }, ctx);
	console.log(`Base ${base}, ${ano}: serviço novo em ${((Date.now() - inicio) / 1000).toFixed(1)} s (ano inteiro + mês ${meses[0]})`);
	console.log('Mês | Meta antes | Meta no gráfico antes | Meta depois | Realizado antes | Realizado depois | % antes | % depois | Metas do mês');
	for (const mes of meses) {
		const a = await antes(mes);
		const t = Date.now();
		const d = mes === meses[0] ? novoAno : await periodo.periodo({ ano, mes }, ctx);
		const tempo = mes === meses[0] ? '' : ` (${((Date.now() - t) / 1000).toFixed(1)} s)`;
		const metas = d.metas.map((m) => `${m.codigo} ${m.inicio.slice(5)}→${m.fim.slice(5)} ${brl(m.meta_no_mes)}`).join('; ');
		console.log(`${ano}-${String(mes).padStart(2, '0')} | ${brl(a.meta)} | ${brl(a.metaGrafico)} | ${brl(d.resumo.meta)} | ${brl(a.realizado)} | ${brl(d.resumo.realizado)} | ${pct(a.realizado, a.meta)} | ${pct(d.resumo.realizado, d.resumo.meta)} | ${metas}${tempo}`);
	}
	await b.fechar?.();
	process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

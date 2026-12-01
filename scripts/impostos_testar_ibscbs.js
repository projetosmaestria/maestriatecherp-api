#!/usr/bin/env node
/*
 * Fase 2 do plano de impostos: confere o cálculo de IBS/CBS (services/impostos/calculo/ibs_cbs.js) contra o que o desktop gravou em
 * <prefixo>_principal.mvto_produtos_ibscbs. Para cada item recente de SAÍDA: refaz o cálculo com a regra gravada no próprio item
 * (alíquotas, reduções, diferimentos, devolução) e a base = total − desconto − ICMS (como a tela de NF), e compara base e valores (zero centavo).
 *
 *   node scripts/impostos_testar_ibscbs.js <prefixo> [<prefixo> ...] [--limite=400] [--mostrar=5]
 *
 * SOMENTE LEITURA.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');
const { calcularItemIbsCbs, baseIbsCbsProduto } = require('../services/impostos/calculo/ibs_cbs');
const { D, roundDec } = require('../services/impostos/dinheiro');

const arg = (n, p) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.split('=')[1] : p; };
const limite = Number(arg('limite', 400)); const mostrar = Number(arg('mostrar', 5));
const prefixos = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!prefixos.length) { console.error('uso: node scripts/impostos_testar_ibscbs.js <prefixo> [...] [--limite=N] [--mostrar=N]'); process.exit(1); }

const CAMPOS = [['VALOR_BASE_CALCULO', 'valorBaseCalculo'], ['VALOR_IBS_ESTADUAL', 'valorIbsEstadual'], ['VALOR_IBS_MUNICIPAL', 'valorIbsMunicipal'], ['VALOR_CBS', 'valorCbs'],
	['VALOR_DIFERIMENTO_IBS_ESTADUAL', 'valorDiferimentoIbsEstadual'], ['VALOR_DIFERIMENTO_IBS_MUNICIPAL', 'valorDiferimentoIbsMunicipal'], ['VALOR_DIFERIMENTO_CBS', 'valorDiferimentoCbs'],
	['VALOR_IBS_ESTADUAL_REGULAR', 'valorIbsEstadualRegular'], ['VALOR_IBS_MUNICIPAL_REGULAR', 'valorIbsMunicipalRegular'], ['VALOR_CBS_REGULAR', 'valorCbsRegular']];

(async () => {
	const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, connectTimeout: 15000 });
	for (const prefixo of prefixos) {
		const P = `\`${prefixo}_principal\``;
		const [linhas] = await conn.query({ sql: `SELECT i.*, p.TOTAL, p.VALOR_DESCONTO, t.VALOR_ICMS, s.REGIME_TRIBUTACAO AS REGIME
			FROM ${P}.mvto_produtos_ibscbs i
			JOIN ${P}.mvto_produtos p ON p.CODIGO = i.MOVIMENTO_PRODUTO_ID
			LEFT JOIN ${P}.mvto_tributos t ON t.CHAVE_MVTO = p.CHAVE_MVTO AND t.ITEM = p.ITEM AND t.PROD_SERV = 'P'
			LEFT JOIN ${P}.situacao_tributaria_ibscbs s ON s.ID = i.SITUACAO_TRIBUTARIA_IBSCBS
			WHERE p.ENT_SAI = 'S' AND p.CANCELADA = 'N' ORDER BY i.ID DESC LIMIT ?`, values: [limite], timeout: 120000 });
		const placar = {}; const exemplos = {}; let exatos = 0; let baseConfere = 0;
		for (const l of linhas) {
			const regra = {
				regimeTributacao: l.REGIME || 'TRIBUTACAO_PADRAO',
				aliquotaIbsEstadual: D(l.ALIQUOTA_IBS_ESTADUAL), aliquotaIbsMunicipal: D(l.ALIQUOTA_IBS_MUNICIPAL), aliquotaCbs: D(l.ALIQUOTA_CBS),
				reducaoAliquotaIbsEstadual: D(l.REDUCAO_ALIQUOTA_IBS_ESTADUAL), reducaoAliquotaIbsMunicipal: D(l.REDUCAO_ALIQUOTA_IBS_MUNICIPAL), reducaoAliquotaCbs: D(l.REDUCAO_ALIQUOTA_CBS),
				diferimentoIbsEstadual: D(l.DIFERIMENTO_IBS_ESTADUAL), diferimentoIbsMunicipal: D(l.DIFERIMENTO_IBS_MUNICIPAL), diferimentoCbs: D(l.DIFERIMENTO_CBS),
				devolucaoIbsEstadual: l.DEVOLUCAO_IBS_ESTADUAL === 'S', devolucaoIbsMunicipal: l.DEVOLUCAO_IBS_MUNICIPAL === 'S', devolucaoCbs: l.DEVOLUCAO_CBS === 'S',
				aliquotaIbsEstadualRegular: D(l.ALIQUOTA_IBS_ESTADUAL_REGULAR), aliquotaIbsMunicipalRegular: D(l.ALIQUOTA_IBS_MUNICIPAL_REGULAR), aliquotaCbsRegular: D(l.ALIQUOTA_CBS_REGULAR),
			};
			const base = baseIbsCbsProduto(l.TOTAL, l.VALOR_DESCONTO, l.VALOR_ICMS);
			const r = calcularItemIbsCbs(base, regra, { ibsEstadual: D(l.VALOR_DEVOLUCAO_IBS_ESTADUAL), ibsMunicipal: D(l.VALOR_DEVOLUCAO_IBS_MUNICIPAL), cbs: D(l.VALOR_DEVOLUCAO_CBS) });
			let tudo = true;
			for (const [col, campo] of CAMPOS) {
				const calc = roundDec(r[campo], 2).toNumber(); const esp = Number(l[col] || 0);
				const ok = Math.abs(calc - esp) < 0.0051;
				placar[col] = placar[col] || [0, 0]; placar[col][ok ? 0 : 1]++;
				if (!ok) { tudo = false; (exemplos[col] = exemplos[col] || []).length < mostrar && exemplos[col].push({ id: l.ID, calc, gravado: esp, base: Number(base), total: Number(l.TOTAL), desc: Number(l.VALOR_DESCONTO), icms: Number(l.VALOR_ICMS), regime: regra.regimeTributacao }); }
			}
			if (tudo) exatos++;
			if (Math.abs(Number(base) - Number(l.VALOR_BASE_CALCULO)) < 0.0051) baseConfere++;
		}
		console.log(`\n== ${prefixo}: ${linhas.length} itens de saída | todos os campos iguais: ${exatos} (${(100 * exatos / Math.max(linhas.length, 1)).toFixed(1)}%) | base = total − desconto − ICMS confere em ${baseConfere}`);
		for (const [col] of CAMPOS) { const p = placar[col]; if (p && p[1]) console.log(`   ${col.padEnd(34)} diferem em ${p[1]} de ${p[0] + p[1]}`); }
		for (const [k, v] of Object.entries(exemplos)) { console.log(`   exemplos ${k}:`); for (const x of v.slice(0, mostrar)) console.log('     ', JSON.stringify(x)); }
	}
	await conn.end();
})().catch((e) => { console.error('ERRO:', e.code || e.message); process.exit(1); });

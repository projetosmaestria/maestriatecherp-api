#!/usr/bin/env node
/*
 * Fase 2 do plano de impostos: teste PONTA A PONTA da CalculadoraImpostos. Para cada item do corpus, monta o corpo do POST de impostos
 * como a web montaria (filial, cliente, produto, quantidade, valor, desconto...), roda a calculadora completa (resolve as regras no banco
 * e calcula) e compara com os valores gravados pelo desktop.
 *
 *   node scripts/impostos_e2e.js [--mostrar=3] [--limite=N]
 *
 * SOMENTE LEITURA (SELECT). Precisa de test/impostos/golden/_mapa_local.json e do .env (DB_*). Só itens de saída com fator de unidade 1.
 * Atenção: as regras são as de HOJE; notas antigas podem divergir por deriva de regra (ver docs/plano_calculo_impostos_fase1_andamento.md).
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');
const { CalculadoraImpostos } = require('../services/impostos/calculadora');

const GOLDEN = path.join(__dirname, '..', 'test', 'impostos', 'golden');
const arg = (n, p) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.split('=')[1] : p; };
const mostrar = Number(arg('mostrar', 3)); const limite = Number(arg('limite', 100000));

function consultaNomeada(conn) {
	return async (sql, params = {}) => {
		const valores = [];
		const texto = sql.replace(/:([A-Za-z_]\w*)/g, (m, nome) => { if (!(nome in params)) throw new Error(`parâmetro ausente: ${nome}`); valores.push(params[nome]); return '?'; });
		return (await conn.query(texto, valores))[0];
	};
}

const CAMPOS = [['base_ipi', 'base_ipi'], ['valor_ipi', 'valor_ipi'], ['base_icms', 'base_icms'], ['valor_icms', 'valor_icms'], ['base_subst', 'base_icmsst'], ['valor_subst', 'valor_icmsst'],
	['base_pis', 'base_pis'], ['valor_pis', 'valor_pis'], ['base_cofins', 'base_cofins'], ['valor_cofins', 'valor_cofins'], ['base_fcp', 'base_fcp'], ['valor_fcp', 'valor_fcp']];

(async () => {
	const mapa = JSON.parse(fs.readFileSync(path.join(GOLDEN, '_mapa_local.json'), 'utf8'));
	const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, connectTimeout: 15000 });
	const grupoRegra = { mesma: { total: 0, exatos: 0 }, outra: { total: 0, exatos: 0 } }; const placar = {}; const exemplos = {}; const erros = {}; let feitos = 0; let pulados = 0; let exatos = 0; let cfopOk = 0; let cfopTotal = 0;

	for (const alias of Object.keys(mapa)) {
		const prefixo = mapa[alias]; const P = `\`${prefixo}_principal\``;
		const db = { publico: `${prefixo}_publico`, principal: `${prefixo}_principal`, consultar: consultaNomeada(conn) };
		const calc = new CalculadoraImpostos({ dbFactory: () => db });
		const corpus = JSON.parse(fs.readFileSync(path.join(GOLDEN, `${alias}.json`), 'utf8'));
		for (const caso of corpus.casos) {
			if (feitos >= limite) break;
			if (caso.documento.ent_sai !== 'S' || !caso.documento.transacao_aplica_tributos) { pulados++; continue; }
			if (caso.grupos.length === 1 && caso.grupos[0] === 'sem_imposto') { pulados++; continue; }
			const [, chave, itemNum] = caso.ref.split(':');
			const [it] = (await conn.query(`SELECT PRODUTO, QUANTIDADE, FATOR_QTDE, FATOR_VAL, VALOR_UNITARIO, VALOR_DESCONTO, FRETE, SEGURO, OUTRAS_DESP, UNIDADE, LEI_400_IPI, INC_LEI_400_IPI, CFOP, TOTAL FROM ${P}.mvto_produtos WHERE CHAVE_MVTO=? AND ITEM=?`, [chave, itemNum]))[0];
			const [nf] = (await conn.query(`SELECT FILIAL, TRANSACAO, CLI_FOR, CODIGO_CLI_FOR, INDICADOR_PRESENCA, FRETE FROM ${P}.cad_nf WHERE CODIGO=? LIMIT 1`, [chave]))[0];
			if (!it || !nf || Number(it.FATOR_QTDE) !== 1 || Number(it.FATOR_VAL) !== 1) { pulados++; continue; }
			// o motor usa o frete do item; valor_frete do item entra pelo campo valor_frete
			const corpo = {
				filial_id: nf.FILIAL, [nf.CLI_FOR === 'F' ? 'fornecedor_id' : 'cliente_id']: nf.CODIGO_CLI_FOR, codigo_transacao: nf.TRANSACAO,
				indicador_presenca: nf.INDICADOR_PRESENCA, frete: nf.FRETE,
				produtos: [{ produto_id: it.PRODUTO, sequencia: Number(itemNum), quantidade: Number(it.QUANTIDADE), valor_unitario: Number(it.VALOR_UNITARIO), desconto: Number(it.VALOR_DESCONTO),
					valor_frete: Number(it.FRETE), seguro: Number(it.SEGURO), outras_despesas: Number(it.OUTRAS_DESP), valor_total_liquido: Number(it.TOTAL), unidade: it.UNIDADE,
					lei_400_ipi: it.LEI_400_IPI === 'S', incidencia_lei_400_ipi: Number(it.INC_LEI_400_IPI) }],
			};
			let res;
			try { res = (await calc.calcularDocumento(corpo)).produtos[0]; } catch (e) { erros[e.message.slice(0, 90)] = (erros[e.message.slice(0, 90)] || 0) + 1; continue; }
			feitos++;
			const mesmaRegra = Number(res.regra_icms) === Number(caso.item.regra_icms || 0) && Number(res.regra_ipi) === Number(caso.item.regra_ipi || 0) && Number(res.regra_pis_cofins) === Number(caso.item.regra_cofins || 0);
			let tudo = true;
			for (const [esp, got] of CAMPOS) {
				const dif = Math.abs(Number(res[got]) - Number(caso.esperado[esp] || 0));
				const cat = dif < 0.0051 ? 'exato' : dif < 0.0151 ? '1 centavo' : 'diferente';
				placar[esp] = placar[esp] || { exato: 0, '1 centavo': 0, diferente: 0 }; placar[esp][cat]++;
				if (cat !== 'exato') tudo = false;
				if (cat === 'diferente') { (exemplos[esp] = exemplos[esp] || []).length < mostrar && exemplos[esp].push({ ref: caso.ref, calculadora: res[got], desktop: Number(caso.esperado[esp] || 0), grupos: caso.grupos.join(',') }); }
			}
			grupoRegra[mesmaRegra ? 'mesma' : 'outra'].total++; if (tudo) { exatos++; grupoRegra[mesmaRegra ? 'mesma' : 'outra'].exatos++; }
			cfopTotal++; if (String(res.cfop) === String(it.CFOP || '')) cfopOk++;
		}
	}
	console.log(`itens calculados ponta a ponta: ${feitos} (pulados: ${pulados}) | com os 12 campos iguais ao desktop (±0,005): ${exatos} (${(100 * exatos / Math.max(feitos, 1)).toFixed(1)}%)`);
	console.log(`
quando ICMS, IPI e PIS/COFINS escolhidos = os gravados pelo desktop: ${grupoRegra.mesma.exatos} de ${grupoRegra.mesma.total} itens com os 12 campos iguais`);
	console.log(`quando alguma regra escolhida é outra:                          ${grupoRegra.outra.exatos} de ${grupoRegra.outra.total}`);
	console.log(`CFOP igual ao gravado: ${cfopOk} de ${cfopTotal}`);
	if (Object.keys(erros).length) console.log('erros:', erros);
	console.log('\ncampo'.padEnd(16), 'exato  1 cent  diferente   % exato');
	for (const [campo] of CAMPOS) { const p = placar[campo]; if (!p) continue; const t = p.exato + p['1 centavo'] + p.diferente; console.log(campo.padEnd(15), String(p.exato).padStart(5), String(p['1 centavo']).padStart(7), String(p.diferente).padStart(10), `   ${(100 * p.exato / t).toFixed(1)}%`); }
	if (mostrar) { console.log('\nexemplos de diferença:'); for (const [k, v] of Object.entries(exemplos)) { console.log(k); for (const x of v) console.log('  ', JSON.stringify(x)); } }
	await conn.end();
})().catch((e) => { console.error('ERRO:', e.code || e.message, e.stack ? '\n' + e.stack.split('\n').slice(0, 4).join('\n') : ''); process.exit(1); });

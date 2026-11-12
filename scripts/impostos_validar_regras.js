#!/usr/bin/env node
/*
 * Fase 1 do plano de impostos: valida os RESOLVEDORES DE REGRA do Node (services/impostos/regras/*) contra o corpus real.
 * Para cada item do corpus, relê do banco o contexto completo (produto, nota, empresa, destinatário), roda o resolvedor e compara
 * o código da regra escolhida com o gravado pelo desktop no item (REGRA_ICMS, REGRA_IPI).
 *
 *   node scripts/impostos_validar_regras.js [--mostrar=5]
 *
 * SOMENTE LEITURA. Precisa de test/impostos/golden/_mapa_local.json (alias -> prefixo; não versionado) e do .env (DB_*).
 * Dois modos, porque o serviço /sax/imposto e a tela chamam as regras de forma diferente (Anexo D, D.8):
 *   - servico: entrada/saída 'S', tipo 'V', código de transação 0, atividade/consumidor final do cadastro do cliente;
 *   - tela:    entrada/saída, tipo e código REAIS da transação.
 * A regra gravada no item é a que a TELA usou; o modo "servico" mostra onde o serviço escolheria outra.
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');
const { resolverRegraIcms } = require('../services/impostos/regras/icms');
const { resolverRegraIpiII } = require('../services/impostos/regras/ipi_ii');
const { resolverRegraCofins } = require('../services/impostos/regras/pis_cofins');
const { resolverRegraFcp } = require('../services/impostos/regras/fcp');
const { resolverRegraCfop } = require('../services/impostos/regras/cfop');

const GOLDEN = path.join(__dirname, '..', 'test', 'impostos', 'golden');
const mostrar = Number((process.argv.find((a) => a.startsWith('--mostrar=')) || '--mostrar=5').split('=')[1]);

/** Adapta :NOME para ? do mysql2 (as consultas das regras só usam placeholders nomeados). */
function consultaNomeada(conn) {
	return async (sql, params = {}) => {
		const valores = [];
		const texto = sql.replace(/:([A-Za-z_]\w*)/g, (m, nome) => {
			if (!(nome in params)) throw new Error(`parâmetro ausente: ${nome}`);
			valores.push(params[nome]);
			return '?';
		});
		return (await conn.query(texto, valores))[0];
	};
}

const c1 = (v, padrao = '') => (v === null || v === undefined || String(v) === '' ? padrao : String(v)[0]);

async function contextoDoItem(conn, prefixo, chave, item) {
	const P = `\`${prefixo}_principal\``; const U = `\`${prefixo}_publico\``;
	const q = async (sql, par = []) => (await conn.query(sql, par))[0];
	const [it] = await q(`SELECT PRODUTO, REGRA_ICMS, REGRA_IPI, REGRA_COFINS, REGRA_FCP, CFOP, CST, ALIQ_SUBST FROM ${P}.mvto_produtos WHERE CHAVE_MVTO=? AND ITEM=?`, [chave, item]);
	const [nf] = await q(`SELECT FILIAL,TRANSACAO,CLI_FOR,CODIGO_CLI_FOR,ESTADO_CLI_FOR,CODIGO_IBGE_CLI_FOR FROM ${P}.cad_nf WHERE CODIGO=? LIMIT 1`, [chave]);
	if (!it || !nf) return null;
	const [emp] = await q(`SELECT ESTADO,REGIME_TRIBUT,ATIV_EMPR,SUFRAMA FROM ${P}.empresas WHERE FILIAL=? LIMIT 1`, [nf.FILIAL]);
	const [tr] = await q(`SELECT ENT_SAI,TIPO FROM ${P}.transacoes WHERE FILIAL=? AND CODIGO=? LIMIT 1`, [nf.FILIAL, nf.TRANSACAO]);
	const tab = nf.CLI_FOR === 'F' ? 'cad_forn' : 'cad_clie';
	const colCons = nf.CLI_FOR === 'F' ? "PARA_CONSUMO='S'" : "CONSUMIDOR_FINAL='S'";
	const colDoc = nf.CLI_FOR === 'F' ? 'CNPJ' : 'CPF';
	const [dst] = await q(`SELECT ${colCons} AS cf, ${colDoc} AS doc, CONTRIB, REGIME_TRIBUT, ATIV_EMPR, SUFRAMA FROM ${U}.${tab} WHERE CODIGO=? LIMIT 1`, [nf.CODIGO_CLI_FOR]);
	if (!emp || !tr || !dst) return null;
	return { it, nf, emp, tr, dst, clienteId: nf.CLI_FOR === 'F' ? 0 : nf.CODIGO_CLI_FOR };
}

(async () => {
	const mapa = JSON.parse(fs.readFileSync(path.join(GOLDEN, '_mapa_local.json'), 'utf8'));
	const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, connectTimeout: 15000 });
	const placar = {}; const placarEstavel = {}; const catsEst = {}; const exemplos = {}; const cats = {}; let semContexto = 0;
	const soma = (k, ok) => { placar[k] = placar[k] || [0, 0]; placar[k][ok ? 0 : 1]++; };

	for (const alias of Object.keys(mapa)) {
		const prefixo = mapa[alias];
		const db = { publico: `${prefixo}_publico`, principal: `${prefixo}_principal`, consultar: consultaNomeada(conn) };
		const corpus = JSON.parse(fs.readFileSync(path.join(GOLDEN, `${alias}.json`), 'utf8'));
		const ultimaAlteracao = {};
		for (const t of ['regras_icms', 'regras_ipi_ii', 'regras_cofins', 'regras_fcp']) { try { ultimaAlteracao[t] = new Date((await conn.query(`SELECT MAX(DATA_REGRA) d FROM ${db.publico}.${t}`).then((r) => r[0][0].d)) || 0); } catch (e) { ultimaAlteracao[t] = null; /* tabela sem DATA_REGRA: sem recorte de deriva */ } }
		for (const caso of corpus.casos) {
			// itens do grupo "sem imposto" não aplicaram nenhuma regra (regra gravada 0 por definição): fora da comparação, salvo --com-sem-imposto
			if (!process.argv.includes('--com-sem-imposto') && caso.grupos.length === 1 && caso.grupos[0] === 'sem_imposto') continue;
			const [, chave, item] = caso.ref.split(':');
			const ctx = await contextoDoItem(conn, prefixo, Number(chave), Number(item));
			if (!ctx) { semContexto++; continue; }
			const { nf, emp, tr, dst } = ctx;
			const base = {
				ufOrig: emp.ESTADO, ufDest: nf.ESTADO_CLI_FOR, regimeOrig: emp.REGIME_TRIBUT, regimeDest: dst.REGIME_TRIBUT,
				tipoEmprOrig: c1(emp.ATIV_EMPR), tipoEmprDest: c1(dst.ATIV_EMPR), contribDest: c1(dst.CONTRIB), consumFinalDest: dst.cf ? 'S' : 'N',
				suframaOrig: !!emp.SUFRAMA, suframaDest: !!dst.SUFRAMA, localDest: Number(nf.CODIGO_IBGE_CLI_FOR) || 0, produto: ctx.it.PRODUTO,
				filial: nf.FILIAL, clienteId: ctx.clienteId,
			};
			const modos = {
				servico: { entSai: 'S', tipoTrans: 'V', codTransacao: 0 },
				tela: { entSai: tr.ENT_SAI || 'S', tipoTrans: c1(tr.TIPO, 'V'), codTransacao: nf.TRANSACAO },
			};
			for (const [modo, m] of Object.entries(modos)) {
				const ipi = await resolverRegraIpiII(db, { ...base, ...m, origem: base.ufOrig, destino: base.ufDest, todasCandidatas: true });
				const icms = await resolverRegraIcms(db, { ...base, ...m, todasCandidatas: true });
				const docDigitos = String(dst.doc || '').replace(/\D/g, '');
				const pessoa = (modo === 'tela' || process.argv.includes('--pessoa-no-servico')) ? (docDigitos.length === 11 ? 'F' : docDigitos.length === 14 ? 'J' : '') : '';
				const cofins = await resolverRegraCofins(db, { origem: base.ufOrig, destino: base.ufDest, regimeOrig: base.regimeOrig, regimeDest: base.regimeDest, tipoEmprOrig: base.tipoEmprOrig, tipoEmprDest: base.tipoEmprDest, pessoaDest: pessoa, consumFinalDest: base.consumFinalDest, tipoTrans: m.tipoTrans, padroniz: 'N', prodServ: 'P', codProdServ: ctx.it.PRODUTO, codCFOP: 0, codTransacao: m.codTransacao, suframaDest: base.suframaDest, ufDestino: base.ufDest, todasCandidatas: true });
				const fcp = await resolverRegraFcp(db, { ufDest: base.ufDest, tipoTrans: m.tipoTrans, produto: ctx.it.PRODUTO, contribuinteDest: base.contribDest, consumidorFinalDest: base.consumFinalDest, atividadeEmpresa: base.tipoEmprDest, todasCandidatas: true });
				if (modo === 'tela') {
					const cst = String(ctx.it.CST || '');
					const st = Number(ctx.it.ALIQ_SUBST) > 0 || cst.substr(1, 3) === '60' || cst.substr(1, 3) === '500';
					let cfop = '';
					try { cfop = await resolverRegraCfop(db, { origem: base.ufOrig, destino: base.ufDest, substTribut: st, tipoEmprOrig: base.tipoEmprOrig, tipoEmprDest: base.tipoEmprDest, contribDest: base.contribDest, prodServ: 'P', codProdServ: ctx.it.PRODUTO, filial: nf.FILIAL, transacao: nf.TRANSACAO, suframaDest: base.suframaDest, consumidorFinal: base.consumFinalDest }); } catch (e) { cfop = `ERRO:${e.message}`; }
					const gravadoCfop = String(ctx.it.CFOP || '');
					soma(`tela    ${tr.ENT_SAI === 'E' ? 'E' : 'S'} CFOP`, cfop === gravadoCfop);
					if (cfop !== gravadoCfop) { const kc = 'tela CFOP | resolvido x gravado'; (exemplos[kc] = exemplos[kc] || []).length < mostrar && exemplos[kc].push({ ref: caso.ref, gravado: gravadoCfop, resolvido: cfop, st }); }
				}
				const dir = tr.ENT_SAI === 'E' ? 'E' : 'S';
				for (const [nome, res, gravadoBruto, tabela] of [['ICMS', icms, ctx.it.REGRA_ICMS, 'regras_icms'], ['IPI', ipi, ctx.it.REGRA_IPI, 'regras_ipi_ii'], ['COFINS', cofins, ctx.it.REGRA_COFINS, 'regras_cofins'], ['FCP', fcp, ctx.it.REGRA_FCP, 'regras_fcp']]) {
					const gravado = Number(gravadoBruto || 0); const obtido = Number(res.regra);
					const emissao = caso.documento.data_emissao ? new Date(`${caso.documento.data_emissao}T23:59:59`) : null;
					const posterior = (d) => !!(d && emissao && new Date(d) > emissao);
					let cat;
					if (!caso.documento.transacao_aplica_tributos) cat = obtido === gravado ? 'igual' : 'transação não aplica tributos (fora da comparação)';
					else if (obtido === gravado) cat = 'igual';
					else if (gravado === 0 && ((nome === 'ICMS' && (Number(caso.item.aliq_icms) > 0 || Number(caso.item.aliq_subst) > 0 || Number(caso.item.difer) > 0)) || (nome === 'IPI' && Number(caso.item.aliq_val_ipi) > 0) || (nome === 'COFINS' && (Number(caso.item.aliq_cofins) > 0 || Number(caso.item.aliq_pis) > 0)) || (nome === 'FCP' && Number(caso.item.aliq_fcp) > 0))) cat = 'imposto aplicado SEM regra gravada (digitado ou alterado à mão na tela, ou importado)';
					else if (gravado === 0) cat = posterior(res.dataRegra) ? 'sem regra gravada; a regra de hoje é POSTERIOR à nota (deriva no tempo)' : 'sem regra gravada; a regra de hoje JÁ existia na data da nota';
					else if (res.candidatas.includes(gravado)) cat = 'regra gravada é candidata, mas outra tem prioridade (ordem/empate)';
					else {
						const [ex] = await conn.query(`SELECT * FROM ${db.publico}.${tabela} WHERE CODIGO=? LIMIT 1`, [gravado]).then((r) => r[0]);
						if (!ex) cat = 'regra gravada foi apagada';
						else cat = posterior(ex.DATA_REGRA) ? 'regra gravada foi ALTERADA depois da nota (deriva no tempo)' : 'regra gravada não casa hoje e não mudou depois da nota (troca manual na tela ou cadastro mudou)';
					}
					const chaveP = `${modo.padEnd(7)} ${dir} ${nome}`;
					if (emissao && ultimaAlteracao[tabela] && emissao > ultimaAlteracao[tabela] && caso.documento.transacao_aplica_tributos) { placarEstavel[chaveP] = placarEstavel[chaveP] || [0, 0]; placarEstavel[chaveP][cat === 'igual' ? 0 : 1]++; (catsEst[chaveP] = catsEst[chaveP] || {})[cat] = ((catsEst[chaveP] || {})[cat] || 0) + 1; }
					if (cat !== 'transação não aplica tributos (fora da comparação)') soma(chaveP, cat === 'igual');
					cats[chaveP] = cats[chaveP] || {}; cats[chaveP][cat] = (cats[chaveP][cat] || 0) + 1;
					if (cat !== 'igual') { (exemplos[`${chaveP} | ${cat}`] = exemplos[`${chaveP} | ${cat}`] || []).length < mostrar && exemplos[`${chaveP} | ${cat}`].push({ ref: caso.ref, gravada: gravado, resolvida: obtido, posicao: res.candidatas.indexOf(gravado) + 1 || null, candidatas: res.candidatas.length, grupos: caso.grupos.join(',') }); }
				}
			}
		}
	}
	console.log(`itens sem contexto no banco: ${semContexto}\n\nmodo    dir regra   regra igual à gravada`);
	for (const k of Object.keys(placar).sort()) { const [a, b] = placar[k]; console.log(`${k.padEnd(18)} ${String(a).padStart(4)} de ${String(a + b).padStart(4)}  ${(100 * a / (a + b)).toFixed(1)}%`); }
	console.log('\nSó notas emitidas DEPOIS da última alteração das regras do cliente (sem deriva no tempo possível):');
	for (const k of Object.keys(placarEstavel).sort()) { const [a, b] = placarEstavel[k]; console.log(`${k.padEnd(18)} ${String(a).padStart(4)} de ${String(a + b).padStart(4)}  ${(100 * a / (a + b)).toFixed(1)}%`); }
	console.log('\ncategorias das divergências (quantidade):');
	for (const k of Object.keys(cats).sort()) { console.log(k); for (const [c, n] of Object.entries(cats[k])) if (c !== 'igual') console.log(`   ${String(n).padStart(4)}  ${c}`); }
	console.log('\nexemplos de divergência:');
	for (const [k, v] of Object.entries(exemplos)) { console.log(k); for (const x of v) console.log('  ', JSON.stringify(x)); }
	await conn.end();
})().catch((e) => { console.error('ERRO:', e.code || e.message, e.sql ? '\n' + e.sql.slice(0, 200) : ''); process.exit(1); });

#!/usr/bin/env node
/*
 * Compara o motor de cálculo da comissão (services/vendas/comissao_calculo) com o que o SAX desktop gravou em comis_ger
 * (itens das notas). SÓ LEITURA: a sessão é aberta com "SET SESSION TRANSACTION READ ONLY" + "START TRANSACTION READ ONLY"
 * e termina em ROLLBACK; o script não executa nada além de SELECT.
 *
 * Uso (na pasta da API):
 *   node scripts/comissoes_comparar_desktop.js --env <arquivo .env> --prefixo <prefixo dos bancos> [--amostra 300]
 *        [--desde AAAA-MM-DD] [--vendedor código] [--semente 7] [--com-comissao] [--detalhes 30] [--json saida.json]
 * O .env só fornece DB_HOST, DB_PORT, DB_USER e DB_PASSWORD (nada é impresso). O relatório traz só códigos (nota,
 * vendedor, item, produto, regra), nunca nomes de clientes.
 *
 * Para cada nota da amostra, calcula as variantes do desktop (gerador × gravação da nota; incidência inicial 0 × 100,
 * já que o desktop reaproveita a incidência da regra anterior nos itens sem regra) e fica com a que mais acerta.
 * Uma linha (vendedor × tipo × item × título) acerta quando base e comissão batem com até 1 centavo.
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { criar } = require('../services/vendas/comissao_calculo/dados');
const { calcularNota } = require('../services/vendas/comissao_calculo/nota');

function argumentos() {
	const a = process.argv.slice(2);
	const o = { amostra: 300, semente: 7, detalhes: 30 };
	for (let i = 0; i < a.length; i++) {
		const k = a[i].replace(/^--/, '');
		if (k === 'com-comissao') { o.comComissao = true; continue; }
		o[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = a[++i];
	}
	o.amostra = Number(o.amostra) || 300;
	o.semente = Number(o.semente) || 7;
	o.detalhes = Number(o.detalhes) || 30;
	if (!o.env || !o.prefixo || !/^[a-z0-9_]+$/i.test(o.prefixo)) {
		console.error('Informe --env <arquivo .env> e --prefixo <prefixo dos bancos>.');
		process.exit(2);
	}
	return o;
}

function lerEnv(arquivo) {
	const o = {};
	for (const l of fs.readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
		const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
		if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, '');
	}
	return o;
}

const TOL = 0.0105;
const N = (v) => Number(v) || 0;
const r2 = (v) => Math.round(N(v) * 100) / 100;
const chave = (v, t, i, rec) => `${N(v)}|${t}|${N(i)}|${N(rec)}`;

function comparar(gravadas, calculadas) {
	const mapa = new Map();
	for (const c of calculadas) {
		const k = chave(c.vendedor, c.tipo, c.item, c.titulo);
		const x = mapa.get(k);
		if (x) { x.base += c.base; x.comissao += c.comissao; x.linhas.push(c); } else mapa.set(k, { base: c.base, comissao: c.comissao, linhas: [c] });
	}
	const usados = new Set();
	const res = [];
	const porGravada = new Map();
	for (const g of gravadas) {
		const k = chave(g.VEND, g.TIPO, g.ITEM, g.CONTA_RECEBER_ID);
		const x = porGravada.get(k);
		if (x) { x.BASE = N(x.BASE) + N(g.BASE); x.COMISSAO = N(x.COMISSAO) + N(g.COMISSAO); } else porGravada.set(k, { ...g, BASE: N(g.BASE), COMISSAO: N(g.COMISSAO) });
	}
	for (const [k, g] of porGravada) {
		const c = mapa.get(k);
		if (!c) { res.push({ k, g, c: null, ok: false, tipo: 'linha_nao_calculada' }); continue; }
		usados.add(k);
		const okBase = Math.abs(N(g.BASE) - c.base) <= TOL;
		const okCom = Math.abs(N(g.COMISSAO) - c.comissao) <= TOL;
		res.push({ k, g, c, ok: okBase && okCom, tipo: okBase && okCom ? 'ok' : (!okCom ? (okBase ? 'comissao' : 'base_e_comissao') : 'base') });
	}
	for (const [k, c] of mapa) if (!usados.has(k)) res.push({ k, g: null, c, ok: false, tipo: 'linha_a_mais' });
	return res;
}

/** Explica a divergência de uma linha (heurísticas sobre os dados gravados). */
function explicar(r, dados, regrasPorPerc) {
	const g = r.g;
	const c = r.c;
	if (r.tipo === 'linha_nao_calculada') {
		const v = (dados.vendedores || []).find((x) => N(x.VENDEDOR) === N(g.VEND));
		if (!v) return 'vendedor_fora_da_nota';
		if (String(v.COMISSIONADO_ATUAL || '').toUpperCase() === 'N') return 'vendedor_hoje_nao_comissionado';
		const temItem = (g.TIPO === 'P' ? dados.produtos : dados.servicos).some((i) => N(i.ITEM) === N(g.ITEM));
		if (!temItem) return 'item_nao_existe_mais_na_nota';
		if (N(g.CONTA_RECEBER_ID) && !(dados.titulos || []).some((t) => N(t.CODIGO) === N(g.CONTA_RECEBER_ID))) return 'titulos_a_receber_mudaram_depois';
		if (!N(g.CONTA_RECEBER_ID) && (dados.titulos || []).length > 0) return 'titulos_a_receber_mudaram_depois';
		return 'linha_nao_calculada';
	}
	if (r.tipo === 'linha_a_mais') {
		if (N(c.linhas[0].titulo) && (dados.titulos || []).length > 0) return 'titulos_a_receber_mudaram_depois';
		return 'linha_sem_gravacao';
	}
	const gb = N(g.BASE);
	const gc = N(g.COMISSAO);
	const gp = gb ? r2((gc * 100) / gb) : 0;
	const cp = c.linhas[0].percentual;
	const regraHoje = c.linhas[0].regra;
	// Base zero e sem comissão no desktop, com regra hoje: a regra foi criada (ou passou a valer para o caso) depois do cálculo
	if (gb === 0 && gc === 0 && regraHoje) return 'regra_criada_ou_ampliada_depois';
	if (r.tipo === 'base') {
		if (gb === 0 && c.base !== 0) return 'base_zero_no_desktop_incidencia_herdada';
		if (c.base === 0 && gb !== 0) return 'base_zero_no_calculo_incidencia_herdada';
		return 'base_diferente';
	}
	if (gb !== 0 && Math.abs(gp - cp) > 0.011) {
		if (gc === 0) return 'desktop_sem_comissao_regra_hoje_aplica';
		if (cp === 0) return c.linhas[0].bloqueio ? 'item_bloqueado_hoje' : 'regra_do_desktop_excluida_ou_restrita_depois';
		if (regrasPorPerc.has(r2(gp))) return 'outra_regra';
		return 'percentual_manual';
	}
	if (r.tipo === 'base_e_comissao') return gb === 0 ? 'base_zero_no_desktop_incidencia_herdada' : 'base_diferente';
	return 'arredondamento';
}

async function principal() {
	const o = argumentos();
	const env = lerEnv(path.resolve(o.env));
	const conexao = await mysql.createConnection({
		host: env.DB_HOST, port: N(env.DB_PORT) || 3306, user: env.DB_USER, password: env.DB_PASSWORD, namedPlaceholders: true, dateStrings: true, decimalNumbers: true,
	});
	await conexao.query('SET SESSION TRANSACTION READ ONLY');
	await conexao.query('START TRANSACTION READ ONLY');
	const consultar = async (sql, parametros = {}) => {
		if (!/^\s*select\b/i.test(sql)) throw new Error('Só SELECT neste script.');
		const [linhas] = await conexao.query(sql, parametros);
		return linhas;
	};
	const bancos = { pri: `${o.prefixo}_principal`, pub: `${o.prefixo}_publico`, fin: `${o.prefixo}_financeiro` };
	const leitor = criar(consultar, bancos);
	const parametros = await leitor.parametros();
	const regras = await leitor.regras();
	const regrasPorPerc = new Set(regras.map((r) => r2(r.COMISSAO)));

	// Amostra: notas com itens de comissão do faturamento (COD_PED = 0), escolhidas por resto da divisão (repetível)
	const filtros = [`G.COD_PED = 0`];
	const p = {};
	if (o.desde) { filtros.push('N.DATA_EMISSAO >= :desde'); p.desde = o.desde; }
	if (o.comComissao) filtros.push('G.COMISSAO > 0');
	if (o.vendedor) { filtros.push('G.VEND = :vendedor'); p.vendedor = N(o.vendedor); }
	const universo = await consultar(`SELECT DISTINCT G.COD_NF AS nota FROM ${bancos.pri}.comis_ger G JOIN ${bancos.pri}.cad_nf N ON N.CODIGO = G.COD_NF
		WHERE ${filtros.join(' AND ')}`, p);
	let semente = o.semente;
	const aleatorio = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
	const notas = universo.map((x) => N(x.nota));
	for (let i = notas.length - 1; i > 0; i--) { const j = Math.floor(aleatorio() * (i + 1)); [notas[i], notas[j]] = [notas[j], notas[i]]; }
	const amostra = notas.slice(0, o.amostra);

	const VARIANTES = [
		{ origem: 'gerador', incidencia_inicial: 0 }, { origem: 'faturamento', incidencia_inicial: 0 },
		{ origem: 'gerador', incidencia_inicial: 100 }, { origem: 'faturamento', incidencia_inicial: 100 },
	];
	const total = { notas: 0, notasOk: 0, linhas: 0, linhasOk: 0, porVariante: {}, motivos: {}, regrasUsadas: {}, notasComRegra: 0, linhasComComissao: 0, linhasComComissaoOk: 0 };
	const exemplos = [];
	for (const nota of amostra) {
		const dados = await leitor.nota(nota, { regrasCarregadas: regras, parametrosCarregados: parametros });
		if (!dados) continue;
		const gravadas = await consultar(`SELECT VEND, TIPO, ITEM, IFNULL(CONTA_RECEBER_ID, 0) AS CONTA_RECEBER_ID, CHAVE, BASE, COMISSAO FROM ${bancos.pri}.comis_ger
			WHERE COD_NF = :nota AND COD_PED = 0 AND TIPO IN ('P', 'S')`, { nota });
		let melhor = null;
		const fora = calcularNota(dados, VARIANTES[0]).elegivel === false;
		for (const v0 of VARIANTES) {
			const v = fora ? { ...v0, forcar: true } : v0;
			const calc = calcularNota(dados, v);
			const comp = comparar(gravadas, calc.gravadas);
			const acertos = comp.filter((x) => x.ok).length;
			if (!melhor || acertos > melhor.acertos || (acertos === melhor.acertos && comp.length < melhor.comp.length)) melhor = { v, calc, comp, acertos };
			if (acertos === comp.length && comp.length === gravadas.length) break;
		}
		total.notas++;
		const nome = `${melhor.v.origem}/incidencia ${melhor.v.incidencia_inicial}`;
		total.porVariante[nome] = (total.porVariante[nome] || 0) + 1;
		const linhasGravadas = melhor.comp.filter((x) => x.g);
		total.linhas += linhasGravadas.length;
		total.linhasOk += fora ? 0 : linhasGravadas.filter((x) => x.ok).length;
		total.linhasComComissao += linhasGravadas.filter((x) => N(x.g.COMISSAO) !== 0).length;
		total.linhasComComissaoOk += linhasGravadas.filter((x) => N(x.g.COMISSAO) !== 0 && x.ok).length;
		if (melhor.calc.linhas.some((l) => l.regra)) total.notasComRegra++;
		for (const l of melhor.calc.linhas) if (l.regra) total.regrasUsadas[l.regra] = (total.regrasUsadas[l.regra] || 0) + 1;
		const notaOk = melhor.comp.every((x) => x.ok);
		if (notaOk && !fora) total.notasOk++;
		if (fora) {
			const m = `nota_fora_do_calculo_hoje (${calcularNota(dados, VARIANTES[0]).motivo})`;
			total.notasForaHoje = (total.notasForaHoje || 0) + 1;
			if (notaOk) total.notasForaHojeAcertariam = (total.notasForaHojeAcertariam || 0) + 1;
			total.motivos[m] = (total.motivos[m] || 0) + linhasGravadas.length;
		}
		for (const x of melhor.comp.filter((y) => !y.ok)) {
			const motivo = explicar(x, dados, regrasPorPerc);
			total.motivos[motivo] = (total.motivos[motivo] || 0) + 1;
			if (exemplos.length < o.detalhes) {
				exemplos.push({
					nota, emissao: dados.nota.DATA_EMISSAO, variante: nome, motivo, linha: x.k,
					produto_servico: x.g ? N(x.g.CHAVE) : (x.c ? x.c.linhas[0].chave : null),
					gravado: x.g ? { base: r2(x.g.BASE), comissao: r2(x.g.COMISSAO) } : null,
					calculado: x.c ? { base: r2(x.c.base), comissao: r2(x.c.comissao), regra: x.c.linhas[0].regra, percentual: x.c.linhas[0].percentual, bloqueio: x.c.linhas[0].bloqueio } : null,
				});
			}
		}
	}
	await conexao.query('ROLLBACK');
	await conexao.end();

	const pct = (a, b) => (b ? `${((a * 100) / b).toFixed(1)}%` : '-');
	const relatorio = {
		base: o.prefixo, parametros, regras_cadastradas: regras.length, universo_notas: notas.length, amostra: total.notas,
		notas_ok: total.notasOk, taxa_notas: pct(total.notasOk, total.notas), linhas: total.linhas, linhas_ok: total.linhasOk, taxa_linhas: pct(total.linhasOk, total.linhas),
		linhas_com_comissao: total.linhasComComissao, linhas_com_comissao_ok: total.linhasComComissaoOk, taxa_linhas_com_comissao: pct(total.linhasComComissaoOk, total.linhasComComissao),
		notas_fora_do_calculo_hoje: total.notasForaHoje || 0, notas_fora_que_acertariam: total.notasForaHojeAcertariam || 0,
		notas_com_regra: total.notasComRegra, variante_escolhida: total.porVariante, regras_usadas: total.regrasUsadas, divergencias: total.motivos, exemplos,
	};
	if (o.json) fs.writeFileSync(o.json, JSON.stringify(relatorio, null, 2));
	console.log(JSON.stringify(relatorio, null, 2));
}

principal().catch((e) => { console.error(e.message); process.exit(1); });

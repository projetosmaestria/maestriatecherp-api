#!/usr/bin/env node
/*
 * SPED Fiscal: teste dourado (decisão 5 da etapa 2, docs/sped_fiscal/motor.md, seção "Teste dourado").
 * Compara, registro a registro, um TXT de referência (o arquivo transmitido pelo cliente/contador, gerado pelo desktop
 * ou por outro sistema) com o TXT do motor da API, com normalização, e separa as divergências aceitas
 * (docs/sped_fiscal/divergencias_aceitas.json) das que precisam de análise.
 *
 *   node scripts/sped_dourado.js --referencia dados/sped_dourado/engepad/1_202609.txt --gerado /tmp/web.txt
 *   node scripts/sped_dourado.js --referencia <ref.txt> --filial 1 --ano 2026 --mes 9 [--opcoes '{"inventario":3}']
 *        (gera o arquivo pelo motor com o banco do .env — MULTI_EMPRESA=N e DB_PREFIX da empresa; só leitura)
 *   opções: --json (saída em JSON), --todas (lista também as aceitas), --limite 50 (exemplos por grupo)
 * Sai com código 1 quando há divergência não aceita.
 *
 * Normalização: texto sem acentos, em maiúsculas e com espaços simples; números com vírgula comparados com tolerância
 * de 0,01; campos numéricos sem zeros à esquerda. Casamento dos registros pela chave de cada tipo (CHAVES abaixo), com
 * o registro pai na chave dos filhos (ex.: C190 = nota + CST + CFOP + alíquota); sem chave conhecida, pela ordem.
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const ARQ_ACEITAS = path.join(RAIZ, 'docs/sped_fiscal/divergencias_aceitas.json');

// Campos que formam a chave de cada registro (nome do campo do leiaute); o pai entra antes
const CHAVES = {
	'0000': [], '0005': [], '0100': [], '0150': ['COD_PART'], '0175': ['DT_ALT', 'NR_CAMPO'], '0190': ['UNID'], '0200': ['COD_ITEM'], '0205': ['DT_INI'],
	'0220': ['UNID_CONV'], '0400': ['COD_NAT'], '0450': ['COD_INF'], '0460': ['COD_OBS'], '0500': ['COD_CTA'],
	C100: ['IND_OPER', 'IND_EMIT', 'COD_MOD', 'SER', 'NUM_DOC', 'CHV_NFE'], C101: [], C110: ['COD_INF'], C113: ['NUM_DOC'], C170: ['NUM_ITEM'],
	C176: ['NUM_DOC_ULT_E'], C190: ['CST_ICMS', 'CFOP', 'ALIQ_ICMS'], C195: ['COD_OBS'], C197: ['COD_AJ', 'COD_ITEM'],
	C500: ['IND_OPER', 'COD_MOD', 'SER', 'NUM_DOC'], C590: ['CST_ICMS', 'CFOP', 'ALIQ_ICMS'],
	D100: ['IND_OPER', 'COD_MOD', 'SER', 'NUM_DOC', 'CHV_CTE'], D190: ['CST_ICMS', 'CFOP', 'ALIQ_ICMS'], D500: ['IND_OPER', 'COD_MOD', 'SER', 'NUM_DOC'],
	D590: ['CST_ICMS', 'CFOP', 'ALIQ_ICMS'], E100: ['DT_INI'], E110: [], E111: ['COD_AJ_APUR'], E116: ['COD_OR', 'COD_REC'], E200: ['UF'], E210: [],
	E220: ['COD_AJ_APUR'], E250: ['COD_OR'], E300: ['UF'], E310: [], E311: ['COD_AJ_APUR'], E316: ['COD_OR'], E500: ['DT_INI'], E510: ['CFOP', 'CST_IPI'],
	E520: [], H005: ['DT_INV', 'MOT_INV'], H010: ['COD_ITEM'], H020: [], 1010: [], 1700: ['COD_MOD', 'SER'], 1710: ['NUM_DOC_INI'], 1900: ['IND_APUR_ICMS'],
	1910: ['DT_INI'], 1920: [], 1921: ['COD_AJ_APUR'], 1926: ['COD_OR'], 9900: ['REG_BLC'],
};
const IGNORAR = new Set(['0990', 'B990', 'C990', 'D990', 'E990', 'G990', 'H990', 'K990', '1990', '9990', '9999']); // contagens: conferidas pelo 9900

function args(argv) {
	const a = {};
	for (let i = 2; i < argv.length; i++) {
		const k = argv[i];
		if (!k.startsWith('--')) continue;
		const nome = k.slice(2);
		if (['json', 'todas'].includes(nome)) a[nome] = true; else a[nome] = argv[++i];
	}
	return a;
}

const semAcento = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');
function normalizar(v) {
	const t = String(v ?? '').trim();
	if (/^-?\d+,\d+$/.test(t)) return { n: Number(t.replace(',', '.')) };
	if (/^\d+$/.test(t) && t.length < 14) return { t: t.replace(/^0+(?=\d)/, '') };
	return { t: semAcento(t).toUpperCase().replace(/\s+/g, ' ') };
}
const iguais = (a, b) => {
	const x = normalizar(a);
	const y = normalizar(b);
	if (x.n !== undefined || y.n !== undefined) return Math.abs((x.n ?? Number(String(a).replace(',', '.'))) - (y.n ?? Number(String(b).replace(',', '.')))) < 0.0051 + 1e-9 || (x.t !== undefined && x.t === y.t);
	return x.t === y.t;
};

/** Lê o TXT (Latin-1) em registros { reg, campos: {NOME: valor}, chave, linha }, com a chave hierárquica. */
function lerArquivo(texto, lay) {
	const linhas = texto.split(/\r?\n/).filter((l) => l.startsWith('|'));
	const pilha = [];
	const ocorrencias = new Map();
	const regs = [];
	linhas.forEach((l, i) => {
		const partes = l.split('|').slice(1, -1);
		const reg = partes[0];
		const def = lay.registros.get(reg);
		const campos = {};
		if (def) def.campos.forEach((c, j) => { campos[c.campo] = partes[j] ?? ''; });
		else partes.forEach((p, j) => { campos[`C${j + 1}`] = p; });
		const nivel = def ? def.nivel : 1;
		pilha.length = nivel;
		const chavePropria = CHAVES[reg] ? CHAVES[reg].map((c) => normalizar(campos[c]).t ?? String(normalizar(campos[c]).n)).join('/') : null;
		const pai = nivel > 1 ? pilha.slice(1, nivel).filter(Boolean).map((p) => p.id).join(' > ') : '';
		let id = `${reg}${chavePropria ? `[${chavePropria}]` : ''}`;
		const base = `${pai} > ${id}`;
		const k = ocorrencias.get(base) || 0;
		ocorrencias.set(base, k + 1);
		if (k || chavePropria === null) id += `#${k + 1}`;
		const r = { reg, campos, id, chave: pai ? `${pai} > ${id}` : id, linha: i + 1 };
		pilha[nivel] = r;
		regs.push(r);
	});
	return regs;
}

function carregarAceitas(arquivo = ARQ_ACEITAS) {
	if (!fs.existsSync(arquivo)) return [];
	return JSON.parse(fs.readFileSync(arquivo, 'utf8')).divergencias || [];
}
/** Divergência aceita? regra = { registro, campo (ou null = qualquer), tipo: 'valor' | 'so_na_referencia' | 'so_no_gerado' } */
function aceita(d, aceitas) {
	return aceitas.find((a) => a.registro === d.reg && (!a.tipo || a.tipo === d.tipo) && (!a.campo || a.campo === d.campo)) || null;
}

/** Compara dois textos. Devolve { divergencias: [{ tipo, reg, chave, campo, referencia, gerado, aceita }], resumo } */
function comparar(textoRef, textoGer, lay, aceitas = carregarAceitas()) {
	const ref = lerArquivo(textoRef, lay).filter((r) => !IGNORAR.has(r.reg));
	const ger = lerArquivo(textoGer, lay).filter((r) => !IGNORAR.has(r.reg));
	const mapaGer = new Map(ger.map((r) => [r.chave, r]));
	const usados = new Set();
	const divergencias = [];
	const add = (d) => { const a = aceita(d, aceitas); divergencias.push({ ...d, aceita: a ? a.motivo : null }); };
	for (const r of ref) {
		const g = mapaGer.get(r.chave);
		if (!g) { add({ tipo: 'so_na_referencia', reg: r.reg, chave: r.chave, campo: null, referencia: `linha ${r.linha}`, gerado: '' }); continue; }
		usados.add(g.chave);
		for (const [campo, valor] of Object.entries(r.campos)) {
			if (campo === 'REG') continue;
			if (!iguais(valor, g.campos[campo])) add({ tipo: 'valor', reg: r.reg, chave: r.chave, campo, referencia: valor, gerado: g.campos[campo] ?? '' });
		}
	}
	for (const g of ger) if (!usados.has(g.chave)) add({ tipo: 'so_no_gerado', reg: g.reg, chave: g.chave, campo: null, referencia: '', gerado: `linha ${g.linha}` });
	const resumo = {};
	for (const d of divergencias) {
		const k = `${d.reg}${d.campo ? `.${d.campo}` : ''} (${d.tipo})`;
		resumo[k] = resumo[k] || { total: 0, aceitas: 0, motivo: d.aceita };
		resumo[k].total++;
		if (d.aceita) resumo[k].aceitas++;
	}
	return { divergencias, resumo, registros: { referencia: ref.length, gerado: ger.length } };
}

async function main() {
	const a = args(process.argv);
	if (!a.referencia) {
		console.error('Uso: node scripts/sped_dourado.js --referencia <txt> (--gerado <txt> | --filial N --ano AAAA --mes M [--opcoes JSON]) [--json] [--todas]');
		process.exit(2);
	}
	const leiaute = require('../services/sped_fiscal/leiaute');
	const textoRef = fs.readFileSync(a.referencia).toString('latin1');
	const codVer = (textoRef.match(/^\|0000\|(\d{3})\|/) || [])[1] || '020';
	const lay = leiaute.doArquivo(codVer);
	let textoGer;
	if (a.gerado) textoGer = fs.readFileSync(a.gerado).toString('latin1');
	else {
		require('dotenv').config({ path: path.join(RAIZ, '.env') });
		const motor = require('../services/sped_fiscal/motor');
		const r = await motor.gerar({ filial: Number(a.filial), ano: Number(a.ano), mes: Number(a.mes), leiaute: lay, opcoes: a.opcoes ? JSON.parse(a.opcoes) : {} });
		textoGer = r.texto;
		if (r.erros.length) console.error(`Aviso: o arquivo gerado tem ${r.erros.length} erro(s) do escritor.`);
	}
	const c = comparar(textoRef, textoGer, lay);
	const abertas = c.divergencias.filter((d) => !d.aceita);
	if (a.json) {
		console.log(JSON.stringify({ ...c, divergencias: a.todas ? c.divergencias : abertas }, null, 1));
	} else {
		console.log(`Registros: referência ${c.registros.referencia}, gerado ${c.registros.gerado}. Divergências: ${c.divergencias.length} (${abertas.length} não aceitas).`);
		for (const [k, v] of Object.entries(c.resumo).sort()) console.log(`  ${k}: ${v.total}${v.aceitas ? ` (aceitas: ${v.aceitas} — ${v.motivo})` : ''}`);
		const limite = Number(a.limite) || 20;
		for (const d of (a.todas ? c.divergencias : abertas).slice(0, limite)) console.log(`  - ${d.tipo} ${d.chave}${d.campo ? ` ${d.campo}: ${d.referencia} × ${d.gerado}` : ''}`);
	}
	process.exit(abertas.length ? 1 : 0);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(2); });

module.exports = { comparar, lerArquivo, normalizar, iguais, carregarAceitas, CHAVES };

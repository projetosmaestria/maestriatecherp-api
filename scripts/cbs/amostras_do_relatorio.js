#!/usr/bin/env node
/*
 * Amostras anonimizadas a partir do relatório da "Validar integração" da CBS (decisão 2 da segunda entrega,
 * docs/fiscal/credencial_cbs.md).
 *
 *   node scripts/cbs/amostras_do_relatorio.js <relatorio.json> <pasta_saida>
 *
 * <relatorio.json> é o arquivo baixado em GET /credito_ibscbs/configuracoes/:base/validacao/:id/relatorio. Para cada passo
 * com resposta, grava <pasta_saida>/<api>/<passo>-v<validação>.json (api: creditos, debitos, pagamentos, recolhimentos,
 * pcont, rad) e mostra no terminal quantos documentos e quais campos cada API trouxe.
 *
 * Anonimização (consistente: o mesmo original vira sempre o mesmo fictício, em todos os arquivos da execução):
 *   - CNPJ (14 dígitos, com ou sem máscara): o da empresa (raiz do relatório) vira 11222333 + a mesma filial (a matriz,
 *     11222333000181); os demais viram raízes fictícias 3000000N; dígitos verificadores recalculados;
 *   - CPF (11 dígitos, com ou sem máscara): fictício com dígito verificador válido;
 *   - raiz de CNPJ (8 dígitos) em campos ni*, cnpj* e cpf* ou igual a uma raiz já vista: a raiz fictícia;
 *   - chave de acesso (44 dígitos): mesmo UF, mês, modelo, série e forma de emissão; CNPJ do emitente trocado como acima,
 *     número e código numérico fictícios e dígito verificador recalculado;
 *   - número do DARF (17 dígitos): fictício do mesmo tamanho; código de barras (campos codigoBarras/linhaDigitavel ou 47
 *     e 48 dígitos): dígitos fictícios com o mesmo tamanho e a mesma pontuação, com o número do DARF fictício no lugar do
 *     original quando ele aparece no código;
 *   - nomes e razões sociais (campos nome*, razao*, fantasia*, nomeEmpresarial...): "Empresa fictícia N";
 *   - PIX copia e cola (campos *pix*): letras e dígitos trocados, mesmo tamanho.
 * Valores, datas, tipos e a estrutura ficam como vieram. O relatório já vem sem token, segredo e endereços.
 *
 * O relatório bruto traz o CNPJ e as chaves reais: fica no servidor e nunca entra no git; só as amostras entram
 * (test/fixtures/receita_cbs/<api>/, parte B).
 */
const fs = require('fs');
const path = require('path');

const EMPRESA_RAIZ = '11222333';
const API_DO_PASSO = { token: 'token', creditos: 'creditos', debitos: 'debitos', pagamentos: 'pagamentos', recolhimentos: 'recolhimentos', darf_pcont: 'pcont', darf_rad: 'rad' };

// ---------- dígitos verificadores ----------

function dvMod11(digitos, pesos) {
	const soma = digitos.split('').reduce((s, d, i) => s + Number(d) * pesos[i], 0);
	const r = soma % 11;
	return r < 2 ? 0 : 11 - r;
}

/** CNPJ completo (14) a partir dos 12 primeiros. */
function cnpjComDv(doze) {
	const d1 = dvMod11(doze, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
	const d2 = dvMod11(`${doze}${d1}`, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
	return `${doze}${d1}${d2}`;
}

/** CPF completo (11) a partir dos 9 primeiros. */
function cpfComDv(nove) {
	const d1 = dvMod11(nove, [10, 9, 8, 7, 6, 5, 4, 3, 2]);
	const d2 = dvMod11(`${nove}${d1}`, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
	return `${nove}${d1}${d2}`;
}

/** DV da chave de acesso (mod 11, pesos 2 a 9 da direita para a esquerda; resto 0 ou 1 = 0). */
function dvChave(quarentaTres) {
	let soma = 0;
	let peso = 2;
	for (let i = quarentaTres.length - 1; i >= 0; i -= 1) {
		soma += Number(quarentaTres[i]) * peso;
		peso = peso === 9 ? 2 : peso + 1;
	}
	const r = soma % 11;
	return r < 2 ? 0 : 11 - r;
}

const cnpjValido = (c) => /^\d{14}$/.test(c) && !/^(\d)\1{13}$/.test(c) && cnpjComDv(c.slice(0, 12)) === c;
const cpfValido = (c) => /^\d{11}$/.test(c) && !/^(\d)\1{10}$/.test(c) && cpfComDv(c.slice(0, 9)) === c;
const chaveValida = (c) => /^\d{44}$/.test(c) && String(dvChave(c.slice(0, 43))) === c[43];

/** Os dígitos novos no lugar dos antigos, mantendo pontuação e espaços do original. */
function comMascara(original, digitos) {
	let i = 0;
	return String(original).replace(/\d/g, () => digitos[i++] || '0');
}

// ---------- anonimizador ----------

const CAMPO_NOME = /^(nome|razao|razaosocial|nomeempresarial|nomefantasia|fantasia|nomecontribuinte|nomefornecedor|nomeadquirente|nomeemitente|nomedestinatario|xnome|xfant|contribuintenome)$/i;
const CAMPO_NI = /^(ni|cnpj|cpf)|(cnpj|cpf)$/i;
const CAMPO_BARRAS = /^(codigobarras|codbarras|codigodebarras|linhadigitavel)$/i;
const CAMPO_PIX = /pix/i;

/** Cria o anonimizador de uma execução: { base } é a raiz do CNPJ da empresa no relatório. */
function criarAnonimizador({ base } = {}) {
	const raizEmpresa = /^\d{8}$/.test(String(base || '')) ? String(base) : null;
	const raizes = new Map(raizEmpresa ? [[raizEmpresa, EMPRESA_RAIZ]] : []);
	const cpfs = new Map();
	const chaves = new Map();
	const darfs = new Map();
	const barras = new Map();
	const nomes = new Map();
	const contagem = { cnpj: 0, cpf: 0, chave: 0, darf: 0, barras: 0, nome: 0, pix: 0 };

	const raiz = (r) => {
		if (!raizes.has(r)) raizes.set(r, String(30000000 + raizes.size + 1));
		return raizes.get(r);
	};
	const cnpj = (c) => { contagem.cnpj += 1; return cnpjComDv(`${raiz(c.slice(0, 8))}${c.slice(8, 12)}`); };
	const cpf = (c) => {
		contagem.cpf += 1;
		if (!cpfs.has(c)) cpfs.set(c, cpfComDv(String(900000000 + (cpfs.size + 1) * 7919).slice(0, 9)));
		return cpfs.get(c);
	};
	const chave = (c) => {
		contagem.chave += 1;
		if (!chaves.has(c)) {
			const n = chaves.size + 1;
			// cUF(2) AAMM(4) CNPJ(14) mod(2) série(3) nNF(9) tpEmis(1) cNF(8) DV(1)
			const emitente = /^\d{14}$/.test(c.slice(6, 20)) ? cnpj(c.slice(6, 20)) : c.slice(6, 20);
			const corpo = `${c.slice(0, 6)}${emitente}${c.slice(20, 25)}${String(n).padStart(9, '0')}${c.slice(34, 35)}${String(10000000 + n * 37).slice(-8)}`;
			chaves.set(c, `${corpo}${dvChave(corpo)}`);
		}
		return chaves.get(c);
	};
	const numeroDarf = (c) => {
		if (!darfs.has(c)) darfs.set(c, `99${String(darfs.size + 1).padStart(c.length - 2, '0')}`.slice(0, c.length));
		return darfs.get(c);
	};
	const darf = (c) => { contagem.darf += 1; return numeroDarf(c); };
	const codigoBarras = (texto) => {
		const digitos = String(texto).replace(/\D/g, '');
		if (!digitos) return texto;
		contagem.barras += 1;
		if (!barras.has(digitos)) {
			const n = barras.size + 1;
			let novo = '';
			while (novo.length < digitos.length) novo += String(8000000000 + n * 104729 + novo.length);
			novo = `8${novo}`.slice(0, digitos.length);
			// O número do DARF dentro do código continua batendo com o número fictício
			for (const [original, ficticio] of darfs) {
				const i = digitos.indexOf(original);
				if (i >= 0) novo = `${novo.slice(0, i)}${ficticio}${novo.slice(i + ficticio.length)}`;
			}
			barras.set(digitos, novo);
		}
		return comMascara(texto, barras.get(digitos));
	};
	const nome = (v) => {
		contagem.nome += 1;
		const k = String(v).trim().toUpperCase();
		if (!nomes.has(k)) nomes.set(k, `Empresa fictícia ${nomes.size + 1}`);
		return nomes.get(k);
	};
	const pix = (v) => {
		contagem.pix += 1;
		// Mantém o começo do padrão EMV (000201...) e troca o resto, letra por letra e dígito por dígito
		return String(v).replace(/^(000201)?([\s\S]*)$/, (t, ini, resto) => `${ini || ''}${resto.replace(/[0-9]/g, '0').replace(/[A-Za-z]/g, 'X')}`);
	};

	/** Troca os identificadores dentro de um texto qualquer. */
	function texto(s) {
		return String(s)
			.replace(/(?<!\d)\d{47,48}(?!\d)/g, (m) => codigoBarras(m))
			.replace(/(?<!\d)\d{44}(?!\d)/g, (m) => chave(m))
			.replace(/(?<!\d)\d{17}(?!\d)/g, (m) => darf(m))
			.replace(/(?<!\d)\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}(?!\d)/g, (m) => comMascara(m, cnpj(m.replace(/\D/g, ''))))
			.replace(/(?<!\d)\d{14}(?!\d)/g, (m) => cnpj(m))
			.replace(/(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g, (m) => comMascara(m, cpf(m.replace(/\D/g, ''))))
			.replace(/(?<!\d)\d{11}(?!\d)/g, (m) => cpf(m))
			.replace(/(?<!\d)\d{8}(?!\d)/g, (m) => (raizes.has(m) ? raizes.get(m) : m));
	}

	/** Valor de um campo (chave do objeto ajuda a decidir). */
	function valor(v, campo) {
		if (Array.isArray(v)) return v.map((x) => valor(x, campo));
		if (v && typeof v === 'object') {
			const o = {};
			for (const [k, x] of Object.entries(v)) o[k] = valor(x, k);
			return o;
		}
		if (typeof v === 'number') {
			// Identificador gravado como número (CNPJ/CPF sem zeros à esquerda, raiz): troca e volta como número
			if (Number.isSafeInteger(v) && CAMPO_NI.test(campo || '') && [8, 11, 14].includes(String(v).length)) return Number(valor(String(v), campo));
			return v;
		}
		if (typeof v !== 'string') return v;
		if (CAMPO_NOME.test(campo || '') && v.trim() && !/^\d+$/.test(v.trim())) return nome(v);
		if (CAMPO_PIX.test(campo || '') && v.length > 20) return pix(v);
		if (CAMPO_BARRAS.test(campo || '') && /\d/.test(v)) return codigoBarras(v);
		if (CAMPO_NI.test(campo || '') && /^\d{8}$/.test(v)) return raiz(v);
		return texto(v);
	}

	/** Primeira passada: guarda as raízes e os números de DARF (para trocar a raiz solta e o DARF dentro do código de barras). */
	function conhecer(v, campo) {
		if (Array.isArray(v)) { v.forEach((x) => conhecer(x, campo)); return; }
		if (v && typeof v === 'object') { Object.entries(v).forEach(([k, x]) => conhecer(x, k)); return; }
		const s = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : (typeof v === 'string' ? v : '');
		if (!s) return;
		for (const m of s.matchAll(/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g)) raiz(m[0].replace(/\D/g, '').slice(0, 8));
		for (const m of s.matchAll(/(?<!\d)\d{44}(?!\d)/g)) raiz(m[0].slice(6, 14));
		for (const m of s.matchAll(/(?<!\d)\d{17}(?!\d)/g)) numeroDarf(m[0]);
	}

	return {
		anonimizar: (json) => { conhecer(json); return valor(json); },
		texto, valor, conhecer, contagem,
		mapas: { raizes, cpfs, chaves, darfs, barras, nomes },
	};
}

// ---------- resumo ----------

/** Caminhos dos campos (apuracao[].creditos[].cbs.apurado...), sem repetir. */
function campos(json, prefixo = '', saida = new Set()) {
	if (Array.isArray(json)) {
		if (!json.length) saida.add(`${prefixo}[]`);
		json.forEach((x) => campos(x, `${prefixo}[]`, saida));
		return saida;
	}
	if (json && typeof json === 'object') {
		for (const [k, x] of Object.entries(json)) {
			const c = prefixo ? `${prefixo}.${k}` : k;
			if (x && typeof x === 'object') campos(x, c, saida); else saida.add(c);
		}
	}
	return saida;
}

/** Quantos documentos a resposta traz (créditos/débitos/pagamentos da apuração; DARF = 1). */
function documentos(api, json) {
	if (!json || typeof json !== 'object') return 0;
	if (api === 'pcont' || api === 'rad') return 1;
	const lista = { creditos: 'creditos', debitos: 'debitos', pagamentos: 'pagamentos', recolhimentos: 'pagamentos' }[api];
	if (!lista || !Array.isArray(json.apuracao)) return 0;
	return json.apuracao.reduce((s, a) => s + (Array.isArray(a && a[lista]) ? a[lista].length : 0), 0);
}

/**
 * Gera as amostras. relatorio: o JSON baixado. Devolve { arquivos: [{ api, passo, arquivo, documentos, campos }],
 * anonimizador }. gravar: false só devolve (testes).
 */
function gerar(relatorio, pasta, { gravar = true } = {}) {
	if (!relatorio || !Array.isArray(relatorio.passos)) throw new Error('O arquivo não é um relatório da validação da CBS (falta a lista "passos").');
	const anon = criarAnonimizador({ base: relatorio.base });
	const validacao = Number((relatorio.validacao || {}).id) || 0;
	const comResposta = relatorio.passos.filter((p) => p && p.resposta !== null && p.resposta !== undefined);
	// Primeira passada em tudo, para a troca ser a mesma em todos os arquivos
	comResposta.forEach((p) => anon.conhecer(p.resposta));
	const arquivos = [];
	for (const p of comResposta) {
		const api = API_DO_PASSO[p.passo] || String(p.passo || 'outro').replace(/[^a-z0-9_]/gi, '_');
		const json = anon.valor(p.resposta);
		const arquivo = path.join(pasta || '.', api, `${p.passo}-v${validacao}.json`);
		if (gravar) {
			fs.mkdirSync(path.dirname(arquivo), { recursive: true });
			fs.writeFileSync(arquivo, `${JSON.stringify(json, null, 2)}\n`);
		}
		arquivos.push({ api, passo: p.passo, arquivo, documentos: documentos(api, json), campos: [...campos(json)].sort(), json });
	}
	return { arquivos, anonimizador: anon };
}

function main(argv) {
	const [entrada, pasta] = argv;
	if (!entrada || !pasta) {
		console.error('Uso: node scripts/cbs/amostras_do_relatorio.js <relatorio.json> <pasta_saida>');
		return 2;
	}
	const relatorio = JSON.parse(fs.readFileSync(entrada, 'utf8').replace(/^\uFEFF/, ''));
	const { arquivos, anonimizador } = gerar(relatorio, pasta);
	if (!arquivos.length) { console.log('Nenhum passo com resposta no relatório: nada gravado.'); return 0; }
	console.log(`Validação ${(relatorio.validacao || {}).id || '?'} (${relatorio.modo || (relatorio.validacao || {}).modo || 'PRODUCAO_RESTRITA'}): ${arquivos.length} amostra(s) em ${pasta}`);
	for (const a of arquivos) {
		console.log(`\n${a.api} (${a.passo}): ${a.documentos} documento(s) → ${a.arquivo}`);
		console.log(`  campos (${a.campos.length}): ${a.campos.join(', ')}`);
	}
	const c = anonimizador.contagem;
	console.log(`\nTrocados: ${c.cnpj} CNPJ, ${c.cpf} CPF, ${c.chave} chave(s), ${c.darf} número(s) de DARF, ${c.barras} código(s) de barras, ${c.nome} nome(s), ${c.pix} PIX.`);
	console.log('Confira as amostras antes de levar ao git (test/fixtures/receita_cbs/<api>/). O relatório bruto não entra no git.');
	return 0;
}

module.exports = { criarAnonimizador, gerar, campos, documentos, cnpjComDv, cpfComDv, dvChave, cnpjValido, cpfValido, chaveValida, EMPRESA_RAIZ };

if (require.main === module) process.exitCode = main(process.argv.slice(2));

/*
 * Leitor de XML mínimo para a NF-e (nfeProc / NFe): elementos, atributos e texto, sem DTD nem namespaces. Suficiente
 * para os XMLs que a SEFAZ autoriza (UTF-8, sem CDATA em campos do DANFE). Sem dependências.
 *
 *   const raiz = ler(xml);            // { nome, atributos, filhos: [...], texto }
 *   primeiro(raiz, 'infNFe')          // primeiro elemento com esse nome em qualquer nível
 *   filho(no, 'ide')                  // filho direto
 *   todos(no, 'det')                  // filhos diretos com esse nome
 *   valor(no, 'ide/nNF')              // texto de um caminho a partir do nó ('' quando não existe)
 */

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodificar(texto) {
	return String(texto).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
		if (e[0] === '#') {
			const codigo = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(codigo) ? String.fromCodePoint(codigo) : m;
		}
		return ENTIDADES[e.toLowerCase()] ?? m;
	});
}

const semPrefixo = (nome) => nome.slice(nome.indexOf(':') + 1);

/** Lê o XML e devolve o elemento raiz. Lança Error se o XML estiver malformado. */
function ler(xml) {
	const texto = String(xml || '').replace(/^﻿/, '');
	const raiz = { nome: '#documento', atributos: {}, filhos: [], texto: '' };
	const pilha = [raiz];
	const padrao = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
	let m;
	while ((m = padrao.exec(texto))) {
		const atual = pilha[pilha.length - 1];
		if (m[1] !== undefined) { atual.texto += m[1]; continue; }
		if (m[2]) {
			if (pilha.length < 2 || pilha[pilha.length - 1].nome !== semPrefixo(m[2])) throw new Error(`XML malformado: </${m[2]}> fora de lugar`);
			pilha.pop();
			continue;
		}
		if (m[3]) {
			const atributos = {};
			(m[4] || '').replace(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (x, nome, y, aspas, apostrofo) => { atributos[semPrefixo(nome)] = decodificar(aspas ?? apostrofo); });
			const no = { nome: semPrefixo(m[3]), atributos, filhos: [], texto: '' };
			atual.filhos.push(no);
			if (!m[5]) pilha.push(no);
			continue;
		}
		if (m[6] !== undefined && pilha.length > 1) atual.texto += decodificar(m[6]);
	}
	if (pilha.length !== 1) throw new Error(`XML malformado: <${pilha[pilha.length - 1].nome}> sem fechamento`);
	if (!raiz.filhos.length) throw new Error('XML vazio');
	return raiz.filhos[0];
}

const filho = (no, nome) => (no ? no.filhos.find((f) => f.nome === nome) || null : null);
const todos = (no, nome) => (no ? no.filhos.filter((f) => f.nome === nome) : []);

function primeiro(no, nome) {
	if (!no) return null;
	if (no.nome === nome) return no;
	for (const f of no.filhos) {
		const achado = primeiro(f, nome);
		if (achado) return achado;
	}
	return null;
}

/** Nó de um caminho "a/b/c" a partir de `no` (null quando não existe). */
function caminho(no, rota) {
	return String(rota).split('/').filter(Boolean).reduce((atual, parte) => filho(atual, parte), no);
}

/** Texto de um caminho, sem espaços nas pontas ('' quando não existe). */
const valor = (no, rota) => { const x = caminho(no, rota); return x ? x.texto.trim() : ''; };

module.exports = { ler, filho, todos, primeiro, caminho, valor };

/*
 * Modelos de documentos: leitura do HTML do editor em árvore, já limpa (lista de permissões), e escrita de volta.
 *
 * Nada do que vem da tela passa adiante como veio: cada marca é refeita a partir da árvore, só com as marcas, atributos
 * e propriedades de estilo que o Dompdf reproduz e que não executam nada.
 *
 *   analisar(html)       árvore { tipo: 'raiz', filhos } com nós { tipo: 'elemento', tag, attrs, filhos } e
 *                        { tipo: 'texto', texto } (texto já sem entidades: "&amp;" vira "&")
 *   serializar(no)       HTML da árvore (texto e atributos escapados)
 *   limpar(html)         analisar + serializar
 *   escapar(texto)       & < > " escapados
 *
 * Removidos com o conteúdo: script, style, título, iframe, objetos, formulários e o <head>. Desembrulhados (fica o
 * conteúdo): html, body, font, center, section, label e qualquer outra marca fora da lista. Imagens só embutidas
 * (data:image/png|jpeg|gif;base64) ou uma variável de imagem ({{empresa.logo}}). Links só http(s) e mailto.
 */

const PERMITIDAS = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'span', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
	'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col', 'img', 'hr', 'blockquote',
	'sub', 'sup', 'small', 'big', 'a', 'pre', 'code']);
const VAZIAS = new Set(['br', 'hr', 'img', 'col', 'meta', 'link', 'input', 'area', 'base', 'wbr', 'source', 'param', 'embed', 'basefont']);
const REMOVER_COM_CONTEUDO = new Set(['script', 'style', 'title', 'head', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'noscript',
	'template', 'svg', 'math', 'textarea', 'select', 'button', 'input', 'meta', 'link', 'base', 'canvas', 'video', 'audio', 'xml']);
// Conteúdo lido como texto puro até o fechamento (o tokenizador não procura marcas dentro)
const TEXTO_BRUTO = new Set(['script', 'style', 'title', 'textarea', 'xmp']);
const BLOCOS = new Set(['p', 'div', 'table', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'hr']);

const OPERADORES = ['preenchido', 'vazio', 'igual', 'diferente', 'maior', 'menor'];

const PROPRIEDADES = new Set(['color', 'background-color', 'background', 'font-size', 'font-weight', 'font-style', 'font-family', 'text-decoration',
	'text-align', 'vertical-align', 'width', 'min-width', 'max-width', 'height', 'min-height', 'max-height', 'line-height', 'letter-spacing',
	'text-indent', 'text-transform', 'white-space', 'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-color',
	'border-style', 'border-width', 'border-collapse', 'border-spacing', 'border-radius', 'padding', 'padding-top', 'padding-right',
	'padding-bottom', 'padding-left', 'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'page-break-before',
	'page-break-after', 'page-break-inside', 'list-style-type', 'float', 'clear', 'display']);
const DISPLAY = new Set(['block', 'inline', 'inline-block', 'none', 'table', 'table-row', 'table-cell', 'list-item']);

// Entidades com nome mais comuns (inclui as de latin1 usadas nos modelos antigos do desktop)
const ENTIDADES = {
	amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', deg: '°', ordm: 'º', ordf: 'ª', sect: '§',
	middot: '·', laquo: '«', raquo: '»', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', bull: '•',
	euro: '€', cent: '¢', pound: '£', times: '×', divide: '÷', plusmn: '±', sup1: '¹', sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾',
	iexcl: '¡', iquest: '¿', shy: '\u00ad', micro: 'µ', para: '¶', trade: '™',
};
const ACENTOS = { Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å', AElig: 'Æ', Ccedil: 'Ç', Egrave: 'È', Eacute: 'É',
	Ecirc: 'Ê', Euml: 'Ë', Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï', Ntilde: 'Ñ', Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ',
	Ouml: 'Ö', Oslash: 'Ø', Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü', Yacute: 'Ý', szlig: 'ß' };
for (const [nome, letra] of Object.entries(ACENTOS)) {
	ENTIDADES[nome] = letra;
	if (nome !== 'szlig') ENTIDADES[nome[0].toLowerCase() + nome.slice(1)] = letra.toLowerCase();
}
ENTIDADES.yuml = 'ÿ';

function decodificar(texto) {
	return String(texto).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,10});/gi, (inteiro, corpo) => {
		if (corpo[0] === '#') {
			const codigo = corpo[1] === 'x' || corpo[1] === 'X' ? parseInt(corpo.slice(2), 16) : parseInt(corpo.slice(1), 10);
			if (!codigo || codigo > 0x10ffff || (codigo >= 0xd800 && codigo <= 0xdfff)) return '';
			return String.fromCodePoint(codigo);
		}
		return Object.prototype.hasOwnProperty.call(ENTIDADES, corpo) ? ENTIDADES[corpo] : inteiro;
	});
}

const escapar = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const escaparTexto = (v) => String(v ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\u00a0/g, '&nbsp;');

// --------------------------------------------------------------------------------------------- atributos

const MEDIDA = /^\d{1,4}(\.\d{1,2})?(%|px|pt|mm|cm)?$/;
const VARIAVEL_IMAGEM = /^\{\{\s*[a-z_]+\.[a-z0-9_]+\s*\}\}$/;
const IMAGEM_EMBUTIDA = /^data:image\/(png|jpe?g|gif);base64,[a-z0-9+/=\s]+$/i;

/** style="..." só com as propriedades permitidas e valores sem nada que carregue ou execute. */
function limparEstilo(valor) {
	const partes = [];
	for (const declaracao of String(valor || '').split(';')) {
		const i = declaracao.indexOf(':');
		if (i < 0) continue;
		const prop = declaracao.slice(0, i).trim().toLowerCase();
		const val = declaracao.slice(i + 1).trim().replace(/\s+/g, ' ');
		if (!PROPRIEDADES.has(prop) || !val || val.length > 200) continue;
		if (/url\s*\(|expression|javascript|vbscript|behavior|@import|[\\<>{}`]|\/\*/i.test(val)) continue;
		if (!/^[#\w\s.,%()'"+-]+$/.test(val)) continue;
		if (prop === 'display' && !DISPLAY.has(val.toLowerCase())) continue;
		// Fonte: só o nome (o PDF usa as fontes do Dompdf)
		partes.push(`${prop}: ${prop === 'font-family' ? val.replace(/["]/g, "'") : val}`);
	}
	return partes.join('; ');
}

function limparAtributos(tag, brutos) {
	const attrs = {};
	for (const [nomeBruto, valorBruto] of brutos) {
		const nome = nomeBruto.toLowerCase();
		const valor = decodificar(valorBruto ?? '').trim();
		if (nome === 'style') {
			const estilo = limparEstilo(valor);
			if (estilo) attrs.style = estilo;
		} else if (nome === 'class') {
			const classes = valor.split(/\s+/).filter((c) => /^doc-[a-z0-9-]{1,40}$/.test(c));
			if (classes.length) attrs.class = classes.join(' ');
		} else if (['align'].includes(nome) && /^(left|right|center|justify)$/i.test(valor)) {
			attrs.align = valor.toLowerCase();
		} else if (nome === 'valign' && /^(top|middle|bottom|baseline)$/i.test(valor) && ['td', 'th', 'tr', 'tbody', 'thead', 'tfoot', 'img'].includes(tag)) {
			attrs.valign = valor.toLowerCase();
		} else if (['width', 'height'].includes(nome) && ['table', 'td', 'th', 'img', 'col', 'tr'].includes(tag) && MEDIDA.test(valor)) {
			attrs[nome] = valor;
		} else if (['colspan', 'rowspan', 'span'].includes(nome) && ['td', 'th', 'col', 'colgroup'].includes(tag) && /^\d{1,3}$/.test(valor)) {
			attrs[nome] = valor;
		} else if (['border', 'cellpadding', 'cellspacing'].includes(nome) && tag === 'table' && /^\d{1,2}$/.test(valor)) {
			attrs[nome] = valor;
		} else if (nome === 'bgcolor' && ['table', 'tr', 'td', 'th'].includes(tag) && /^#?[0-9a-z]{3,20}$/i.test(valor)) {
			attrs.bgcolor = valor;
		} else if (nome === 'src' && tag === 'img' && (IMAGEM_EMBUTIDA.test(valor) || VARIAVEL_IMAGEM.test(valor))) {
			attrs.src = valor.replace(/\s+/g, '');
		} else if (nome === 'alt' && tag === 'img') {
			attrs.alt = valor.slice(0, 200);
		} else if (nome === 'href' && tag === 'a' && /^(https?:\/\/|mailto:)[^\s"'<>`]+$/i.test(valor)) {
			attrs.href = valor;
		} else if (nome === 'data-repetir' && /^[a-z_]{1,30}$/.test(valor)) {
			attrs['data-repetir'] = valor;
		} else if (nome === 'data-se' && /^[a-z_]+\.[a-z0-9_]+$/.test(valor)) {
			attrs['data-se'] = valor;
		} else if (nome === 'data-se-op' && OPERADORES.includes(valor)) {
			attrs['data-se-op'] = valor;
		} else if (nome === 'data-se-valor') {
			attrs['data-se-valor'] = valor.slice(0, 200);
		} else if (nome === 'data-revisar') {
			attrs['data-revisar'] = valor.slice(0, 60);
		} else if (nome === 'data-var' && /^[a-z_]+\.[a-z0-9_]+(\|[a-z_]+)?$/.test(valor)) {
			attrs['data-var'] = valor;
		}
	}
	return attrs;
}

// -------------------------------------------------------------------------------------------- tokenizador

const ATRIBUTO = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function* tokens(html) {
	const s = String(html || '');
	let i = 0;
	while (i < s.length) {
		const lt = s.indexOf('<', i);
		if (lt < 0) { yield { t: 'texto', v: s.slice(i) }; return; }
		if (lt > i) yield { t: 'texto', v: s.slice(i, lt) };
		if (s.startsWith('<!--', lt)) {
			const fim = s.indexOf('-->', lt + 4);
			i = fim < 0 ? s.length : fim + 3;
			continue;
		}
		if (s[lt + 1] === '!' || s[lt + 1] === '?') {
			const fim = s.indexOf('>', lt);
			i = fim < 0 ? s.length : fim + 1;
			continue;
		}
		const fechamento = s[lt + 1] === '/';
		const m = /^[a-zA-Z][a-zA-Z0-9:-]*/.exec(s.slice(lt + (fechamento ? 2 : 1), lt + 40));
		if (!m) { yield { t: 'texto', v: '<' }; i = lt + 1; continue; }
		const tag = m[0].toLowerCase();
		// Fim da marca, respeitando aspas nos atributos
		let j = lt + (fechamento ? 2 : 1) + m[0].length;
		let aspas = null;
		while (j < s.length) {
			const c = s[j];
			if (aspas) { if (c === aspas) aspas = null; } else if (c === '"' || c === "'") aspas = c; else if (c === '>') break;
			j++;
		}
		const corpo = s.slice(lt + (fechamento ? 2 : 1) + m[0].length, j);
		i = j + 1;
		if (fechamento) { yield { t: 'fecha', tag }; continue; }
		const attrs = [];
		let a;
		ATRIBUTO.lastIndex = 0;
		while ((a = ATRIBUTO.exec(corpo))) attrs.push([a[1], a[2] ?? a[3] ?? a[4] ?? '']);
		yield { t: 'abre', tag, attrs, autoFecha: /\/\s*$/.test(corpo) };
		if (TEXTO_BRUTO.has(tag)) {
			const fim = s.toLowerCase().indexOf(`</${tag}`, i);
			const conteudo = fim < 0 ? s.slice(i) : s.slice(i, fim);
			yield { t: 'bruto', v: conteudo };
			i = fim < 0 ? s.length : (s.indexOf('>', fim) + 1 || s.length);
			yield { t: 'fecha', tag };
		}
	}
}

// ------------------------------------------------------------------------------------------------- árvore

const elemento = (tag, attrs = {}, filhos = []) => ({ tipo: 'elemento', tag, attrs, filhos });

/** font/center viram span/div com o estilo equivalente (modelos antigos do desktop). */
function converterAntigo(tag, brutos) {
	const mapa = Object.fromEntries(brutos.map(([k, v]) => [k.toLowerCase(), decodificar(v || '')]));
	if (tag === 'center') return { tag: 'div', estilo: 'text-align: center' };
	if (tag === 'font') {
		const estilo = [];
		if (/^#?[0-9a-z]{3,20}$/i.test(mapa.color || '')) estilo.push(`color: ${mapa.color}`);
		const tamanhos = { 1: '7pt', 2: '9pt', 3: '10pt', 4: '12pt', 5: '15pt', 6: '20pt', 7: '28pt' };
		if (tamanhos[String(mapa.size || '').trim()]) estilo.push(`font-size: ${tamanhos[String(mapa.size).trim()]}`);
		return estilo.length ? { tag: 'span', estilo: estilo.join('; ') } : null;
	}
	return null;
}

/** Marcas que se fecham sozinhas quando outra abre (como o navegador faz com HTML incompleto). */
function fecharImplicitos(pilha, tag) {
	const topo = () => pilha[pilha.length - 1];
	const fecharAte = (alvos, limites) => {
		for (let k = pilha.length - 1; k > 0; k--) {
			const t = pilha[k].tag;
			if (limites.includes(t)) return;
			if (alvos.includes(t)) { pilha.length = k; return; }
		}
	};
	// Estrutura da tabela: o que estiver aberto entre a tabela/linha e a célula nova é fechado (HTML antigo põe
	// <small>, <font> e <p> soltos entre as células)
	const voltarAte = (alvos, limite) => {
		for (let k = pilha.length - 1; k > 0; k--) {
			if (alvos.includes(pilha[k].tag)) { pilha.length = k + 1; return true; }
			if (limite.includes(pilha[k].tag)) return false;
		}
		return false;
	};
	if (tag === 'tr') voltarAte(['table', 'thead', 'tbody', 'tfoot'], []);
	else if (tag === 'td' || tag === 'th') voltarAte(['tr'], ['table']);
	else if (['thead', 'tbody', 'tfoot', 'caption', 'colgroup'].includes(tag)) voltarAte(['table'], []);
	else if (tag === 'li') fecharAte(['li'], ['ul', 'ol']);
	if (BLOCOS.has(tag) || tag === 'p' || tag === 'li') {
		// Um bloco fecha o <p> aberto (dentro da mesma célula/item)
		for (let k = pilha.length - 1; k > 0; k--) {
			const t = pilha[k].tag;
			if (['td', 'th', 'li', 'div', 'blockquote', 'table'].includes(t)) break;
			if (t === 'p') { pilha.length = k; break; }
		}
	}
	return topo();
}

function analisar(html) {
	const raiz = { tipo: 'raiz', tag: '#raiz', attrs: {}, filhos: [] };
	const pilha = [raiz];
	let ignorando = 0; // dentro de uma marca removida com o conteúdo
	const pilhaIgnorada = [];
	for (const tk of tokens(html)) {
		if (ignorando && pilhaIgnorada[pilhaIgnorada.length - 1] === 'head' && tk.t === 'abre' && tk.tag === 'body') {
			// <head> sem fechamento (HTML antigo): o <body> encerra
			ignorando = 0;
			pilhaIgnorada.pop();
		}
		if (ignorando) {
			if (tk.t === 'abre' && !VAZIAS.has(tk.tag) && !tk.autoFecha && !TEXTO_BRUTO.has(tk.tag) && tk.tag === pilhaIgnorada[pilhaIgnorada.length - 1]) { ignorando++; }
			if (tk.t === 'fecha' && tk.tag === pilhaIgnorada[pilhaIgnorada.length - 1]) { ignorando--; if (!ignorando) pilhaIgnorada.pop(); }
			continue;
		}
		if (tk.t === 'texto' || tk.t === 'bruto') {
			const texto = tk.t === 'texto' ? decodificar(tk.v) : '';
			if (texto) pilha[pilha.length - 1].filhos.push({ tipo: 'texto', texto });
			continue;
		}
		if (tk.t === 'abre') {
			if (REMOVER_COM_CONTEUDO.has(tk.tag)) {
				if (!VAZIAS.has(tk.tag) && !tk.autoFecha) { ignorando = 1; pilhaIgnorada.push(tk.tag); }
				continue;
			}
			const antigo = converterAntigo(tk.tag, tk.attrs);
			const tag = antigo ? antigo.tag : tk.tag;
			if (!PERMITIDAS.has(tag)) continue; // desembrulha: os filhos vão para o pai
			const pai = fecharImplicitos(pilha, tag);
			const attrs = antigo ? (antigo.estilo ? { style: antigo.estilo } : {}) : limparAtributos(tag, tk.attrs);
			if (tag === 'img' && !attrs.src) continue;
			const no = elemento(tag, attrs);
			no.origem = tk.tag;
			pai.filhos.push(no);
			if (!VAZIAS.has(tag) && !tk.autoFecha) pilha.push(no);
			continue;
		}
		if (tk.t === 'fecha') {
			const tag = tk.tag;
			for (let k = pilha.length - 1; k > 0; k--) {
				if (pilha[k].origem === tag) { pilha.length = k; break; }
				// Não fecha uma célula/tabela de fora por causa de uma marca de dentro sem par
				if (['table', 'td', 'th'].includes(pilha[k].tag) && !['table', 'td', 'th', 'tr', 'tbody', 'thead', 'tfoot'].includes(tag)) break;
			}
		}
	}
	arrumarTabelas(raiz);
	return raiz;
}

const FILHOS_TABELA = { table: ['thead', 'tbody', 'tfoot', 'tr', 'caption', 'colgroup'], thead: ['tr'], tbody: ['tr'], tfoot: ['tr'], tr: ['td', 'th'], colgroup: ['col'] };

/**
 * O que estiver solto dentro da estrutura da tabela (texto ou marca fora de célula) vai para antes da tabela, como o
 * navegador faz; espaços em branco e marcas vazias somem.
 */
function arrumarTabelas(no, antes = null) {
	if (!no.filhos) return;
	const permitidos = FILHOS_TABELA[no.tag];
	if (permitidos) {
		const ficam = [];
		for (const f of no.filhos) {
			if (f.tipo === 'elemento' && permitidos.includes(f.tag)) ficam.push(f);
			else if (f.tipo === 'texto' ? f.texto.trim() : (f.filhos && f.filhos.length) || (f.tipo === 'elemento' && VAZIAS.has(f.tag) && f.tag !== 'br')) {
				if (antes) antes.push(f);
			}
		}
		no.filhos = ficam;
	}
	const novos = [];
	for (const f of no.filhos) {
		const soltos = [];
		arrumarTabelas(f, f.tag === 'table' ? soltos : (permitidos ? antes : soltos));
		if (f.tag === 'table' || !permitidos) novos.push(...soltos);
		novos.push(f);
	}
	no.filhos = novos;
}

// ------------------------------------------------------------------------------------------------ escrita

function abertura(no) {
	const attrs = Object.entries(no.attrs || {}).map(([k, v]) => ` ${k}="${escapar(v)}"`).join('');
	return `<${no.tag}${attrs}>`;
}

function serializar(no) {
	if (!no) return '';
	if (no.tipo === 'texto') return escaparTexto(no.texto);
	if (no.tipo === 'html') return no.html; // trecho já pronto (gerado pelo motor)
	const filhos = (no.filhos || []).map(serializar).join('');
	if (no.tipo === 'raiz') return filhos;
	if (VAZIAS.has(no.tag)) return abertura(no);
	return `${abertura(no)}${filhos}</${no.tag}>`;
}

const limpar = (html) => serializar(analisar(html));

/** Visita todos os nós (pré-ordem) com a lista dos ancestrais. */
function percorrer(no, visitar, ancestrais = []) {
	visitar(no, ancestrais);
	if (no.filhos) for (const f of no.filhos) percorrer(f, visitar, [...ancestrais, no]);
}

/** Texto puro do HTML (para busca e resumo). */
function textoPuro(html) {
	const partes = [];
	percorrer(analisar(html), (no) => { if (no.tipo === 'texto') partes.push(no.texto); if (no.tag && BLOCOS.has(no.tag)) partes.push(' '); });
	return partes.join('').replace(/\s+/g, ' ').trim();
}

module.exports = { analisar, serializar, limpar, escapar, escaparTexto, decodificar, percorrer, textoPuro, limparEstilo, OPERADORES, VAZIAS };

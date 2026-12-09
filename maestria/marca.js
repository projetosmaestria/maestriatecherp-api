/*
 * Regras da marca MaestriaTech aplicadas ao que vem do SaxWeb (sincronizar.js).
 *
 * Levantadas dos commits que fizeram a troca de nome à mão (front adff0b2a; api 9f78c342, 885ca041 e 11c15ac7):
 *  - front: troca em todos os arquivos de texto (telas, scripts, estilos e comentários), menos "SAX desktop" e
 *    "SAX Separação", que continuam com o nome (são os sistemas da Xkey que o código cita);
 *  - api: troca só nas linhas de código (mensagens, textos e URLs), não nos comentários, nem na marca 'SAX Web' gravada
 *    no log do desktop, nem no ambiente demo; o .env.example troca por inteiro.
 *
 * Cada regra: [expressão, troca]. A ordem importa (as mais longas primeiro). `manter` são trechos que nunca mudam.
 * `layout` são arquivos em que vale sempre a versão do MaestriaTech (logos, ícones e banner): o que vier do SaxWeb
 * para eles é descartado.
 */

const TEXTO = /\.(js|mjs|cjs|ts|json|php|phtml|html?|css|scss|less|txt|xml|svg|sql|sh|yml|yaml|env|example|ini|conf)$/i;

// Cores do tema (hex e rgb), as mesmas nos dois repositórios
const CORES = [
	[/#?375265\b/gi, (m) => (m.startsWith('#') ? '#1e1d3f' : '1e1d3f')],
	[/#?758da6\b/gi, (m) => (m.startsWith('#') ? '#06afa8' : '06afa8')],
	[/#?2b3a4a\b/gi, (m) => (m.startsWith('#') ? '#1e1d3f' : '1e1d3f')],
	[/#?e8eef4\b/gi, (m) => (m.startsWith('#') ? '#e3f5f4' : 'e3f5f4')],
	[/#?2e4556\b/gi, (m) => (m.startsWith('#') ? '#2d2a5a' : '2d2a5a')],
	[/#?1d6fb8\b/gi, (m) => (m.startsWith('#') ? '#06918b' : '06918b')],
	[/#?9fb3c6\b/gi, (m) => (m.startsWith('#') ? '#a9b3d6' : 'a9b3d6')],
	[/#?9ec3e6\b/gi, (m) => (m.startsWith('#') ? '#9cd7d4' : '9cd7d4')],
	[/#?243241\b/gi, (m) => (m.startsWith('#') ? '#17162f' : '17162f')],
	[/#?1f2c39\b/gi, (m) => (m.startsWith('#') ? '#141329' : '141329')],
	[/\b55,\s*82,\s*101\b/g, '30, 29, 63'],
	[/\b43,\s*58,\s*74\b/g, '30, 29, 63'],
	[/\b29,\s*111,\s*184\b/g, '6, 175, 168'],
];

// Endereços, contatos e imagens
const CONTATOS = [
	[/https?:\/\/app\.xkeysti\.com\.br\/v2\/saxweb_app/g, 'https://app.maestriatech.com.br/maestriaerp_app'],
	[/https?:\/\/(www\.)?xkeysti\.com\.br\/?/g, 'https://maestriatech.com.br/'],
	[/www\.xkeysti\.com\.br/g, 'maestriatech.com.br'],
	[/\b(contato|suporte)@xkeysti\.com\.br/g, '$1@maestriatech.com.br'],
	[/\(44\) 3026-0038/g, '(43) 99669-6667'],
	[/\b554430260038\b|\b554431234653\b/g, '5543996696667'],
	// Ícone: o branco na barra lateral (brand-image), o colorido nos demais lugares
	[/^.*$/, (l) => (/brand-image/.test(l) ? l.replace(/\/?dist\/img\/xkey-05\.png/g, '/dist/img/maestriatech-icone-branco.png') : l)],
	[/\/?dist\/img\/xkey-05\.png/g, (m) => (m.startsWith('/') ? '/maestriatech-icone.png' : 'maestriatech-icone.png')],
	[/\bxkey-05\.png/g, 'maestriatech-icone.png'],
	[/\bimgs\/xkey-01\.png/g, 'imgs/maestriatech-logo.png'],
];

// Nomes. `produto` é o nome do sistema em cada repositório (front: "Maestria ERP"; api: "MaestriaTech").
const nomes = (produto, extras = []) => [
	...extras,
	[/\bXKEY Soluções em Tecnologia da Informação\b/g, 'MaestriaTech'],
	[/\bSAX Web · XKEY Sistemas\b/g, `${produto} · MaestriaTech`],
	// "Xkeychat" (só a primeira maiúscula) é nome de classe/arquivo e fica igual
	[/\bXKEY ?CHAT\b|\bXKEYchat\b/g, 'MaestriaTech Chat'],
	[/\bXKEY CONCILIAÇÃO\b/g, 'MaestriaTech Conciliação'],
	[/\bXKEY MARKETPLACE\b/g, 'MaestriaTech Marketplace'],
	// "XKEYSTI" junto é o usuário do suporte e fica igual
	[/\bXKEY STI\b|\bXkey STI\b/g, 'MaestriaTech'],
	[/\bSAX ERP\b/g, produto.includes('ERP') ? produto : `${produto} ERP`],
	[/\bSAX ?WEB\b|\bSAX Web\b|\bSax ?Web\b|\bSaxWeb\b|\bSAX Web\b/g, produto],
	[/\bSAX\b/g, produto],
	[/\bXKEY\b|\bXkey\b/g, 'MaestriaTech'],
];

module.exports = {
	front: {
		// Arquivos tratados (caminho relativo ao repositório)
		incluir: (caminho) => TEXTO.test(caminho) && !/^(vendor|writable|builds?)\//.test(caminho),
		manter: [/https?:\/\/(www\.)?xkeysti\.com\.br\/wiki[^\s'"<)]*/g, /\bSAX desktop\b/g, /\bSAX Separação\b/g, /\bSAX SEPARAÇÃO\b/g],
		linha: () => true,
		regras: [...CORES, ...CONTATOS, ...nomes('Maestria ERP')],
		layout: [
			/^public\/favicon\.ico$/,
			/^public\/maestriatech-/,
			/^public\/imgs\/maestriatech-/,
			/^public\/dist\/img\/maestriatech-/,
			/^writable\/banner_xkey\.json$/,
		],
	},
	api: {
		incluir: (caminho) => (/\.js$/.test(caminho) && !/^(demo|node_modules|maestria)\//.test(caminho)) || caminho === '.env.example',
		// Em .js só os textos entre aspas mudam (mensagens, rótulos e URLs), nunca nomes de variáveis, chaves nem
		// comentários; textos que são códigos (só maiúsculas, números e _, como 'XKEYCHAT' ou 'SAXWEB', gravados no
		// banco) também ficam iguais. O .env.example muda por inteiro.
		textos: true,
		// 'SAX Web' entre aspas simples dentro de SQL é a origem gravada no log do desktop (fica igual)
		// SAXWEB junto é código gravado no banco (ex.: preferência de grid 'SAXWEB:tela') e também fica igual
		manter: [/https?:\/\/(www\.)?xkeysti\.com\.br\/wiki[^\s'"<)]*/g, /'SAX Web'/g, /\bSAXWEB\b/g],
		linha: () => true,
		regras: [...CONTATOS, ...nomes('MaestriaTech', [
			[/\bSAX SEPARAÇÃO\b/g, 'MaestriaTech Separação'],
			[/\bAPI SAX\b/g, 'MaestriaTech API'],
			[/\bsaxweb_app\//g, 'maestriaerp_app/'],
		])],
		layout: [/^ssl\//, /^\.env\.bkp$/],
	},
};

/** Aplica as regras do repositório a uma linha (sem o \r), protegendo os trechos de `manter`. */
module.exports.aplicarLinha = function aplicarLinha(cfg, texto, caminho) {
	if (!cfg.linha(texto, caminho)) return texto;
	const guardados = [];
	let t = texto;
	for (const m of cfg.manter) t = t.replace(m, (x) => { guardados.push(x); return `\u0000${guardados.length - 1}\u0000`; });
	for (const [re, troca] of cfg.regras) t = t.replace(re, troca);
	return t.replace(/\u0000(\d+)\u0000/g, (_, n) => guardados[Number(n)]);
};

/** Aplica as regras a um arquivo inteiro (mantém \r\n ou \n). */
module.exports.aplicarArquivo = function aplicarArquivo(cfg, conteudo, caminho) {
	if (cfg.textos && caminho.endsWith('.js')) return aplicarTextosJs(cfg, conteudo, caminho);
	return conteudo.split('\n').map((l) => {
		const cr = l.endsWith('\r');
		const t = module.exports.aplicarLinha(cfg, cr ? l.slice(0, -1) : l, caminho);
		return cr ? t + '\r' : t;
	}).join('\n');
};

/*
 * Percorre o JavaScript e aplica as regras só dentro dos textos ('...', "..." e `...`, sem o que está em ${...}).
 * Comentários, código e expressões regulares ficam iguais.
 */
function aplicarTextosJs(cfg, src, caminho) {
	let out = '';
	let i = 0;
	const n = src.length;
	const pilha = []; // chaves abertas: 'codigo' ou 'template' (${ de um template)
	let ultimo = ''; // último caractere de código não branco (para saber se / começa uma expressão regular)
	const texto = (t) => (/^[A-Z0-9_]+$/.test(t) ? t : t.split('\n').map((l) => {
		const cr = l.endsWith('\r');
		const r = module.exports.aplicarLinha(cfg, cr ? l.slice(0, -1) : l, caminho);
		return cr ? r + '\r' : r;
	}).join('\n'));
	const lerTemplate = () => { // a partir do caractere depois de ` ou de }
		let buf = '';
		while (i < n) {
			const c = src[i];
			if (c === '\\') { buf += c + (src[i + 1] || ''); i += 2; continue; }
			if (c === '`') { out += texto(buf) + c; i++; ultimo = '`'; return; }
			if (c === '$' && src[i + 1] === '{') { out += texto(buf) + '${'; i += 2; pilha.push('template'); ultimo = '{'; return; }
			buf += c; i++;
		}
		out += texto(buf);
	};
	while (i < n) {
		const c = src[i];
		const d = src[i + 1];
		if (c === '/' && d === '/') { const f = src.indexOf('\n', i); const e = f < 0 ? n : f; out += src.slice(i, e); i = e; continue; }
		if (c === '/' && d === '*') { const f = src.indexOf('*/', i + 2); const e = f < 0 ? n : f + 2; out += src.slice(i, e); i = e; continue; }
		if (c === '/' && (ultimo === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(ultimo) || /\b(return|typeof|case|in|of)$/.test(out.trimEnd()))) {
			// expressão regular: copia até a barra final (fora de [...])
			let j = i + 1; let classe = false;
			while (j < n && src[j] !== '\n') {
				if (src[j] === '\\') { j += 2; continue; }
				if (src[j] === '[') classe = true; else if (src[j] === ']') classe = false; else if (src[j] === '/' && !classe) break;
				j++;
			}
			if (src[j] === '/') { j++; while (/[a-z]/.test(src[j] || '')) j++; out += src.slice(i, j); i = j; ultimo = '/'; continue; }
		}
		if (c === "'" || c === '"') {
			let j = i + 1; let buf = '';
			while (j < n && src[j] !== c && src[j] !== '\n') { if (src[j] === '\\') { buf += src[j] + (src[j + 1] || ''); j += 2; continue; } buf += src[j]; j++; }
			out += c + texto(buf) + (src[j] === c ? c : ''); i = src[j] === c ? j + 1 : j; ultimo = c; continue;
		}
		if (c === '`') { out += c; i++; lerTemplate(); continue; }
		if (c === '{') { pilha.push('codigo'); out += c; i++; ultimo = c; continue; }
		if (c === '}') { const p = pilha.pop(); out += c; i++; if (p === 'template') lerTemplate(); else ultimo = c; continue; }
		out += c; i++;
		if (!/\s/.test(c)) ultimo = c;
	}
	return out;
}

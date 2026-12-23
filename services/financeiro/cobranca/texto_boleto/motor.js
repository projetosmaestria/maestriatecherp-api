const { porCodigo } = require('./catalogo');

/*
 * Troca das variáveis do texto do boleto, com a mesma regra do SAX desktop (FindReplace e EncSubst), e a quebra do resultado
 * nas linhas que cabem no recibo do pagador. Sem banco: recebe os valores já prontos (valores.js).
 *
 * Diferenças intencionais em relação ao desktop: as variáveis são trocadas numa passada só (o valor de uma nunca é lido como
 * outra) e a largura de uma variável não apaga a variável ou a formatação que vem depois dela.
 */

// Área livre do recibo do pagador, em Courier 7 (ver boleto_pdf.js)
const COLUNAS = 126;
const LINHAS = 15;

const SEM_CONFIGURACAO = ['Sem configuração!!!', '[SEM CONFIGURAR]'];
/** Texto gravado no tipo de recebimento ('' para o texto padrão do desktop). */
function limpar(texto) {
	const s = String(texto === undefined || texto === null ? '' : texto).replace(/\r\n?/g, '\n');
	return !s.trim() || SEM_CONFIGURACAO.includes(s.trim()) ? '' : s;
}

// "<" e "&" dos valores não podem virar formatação: viajam como marcas e voltam no fim
const PROTEGIDOS = [['<', '\u0001'], ['&', '\u0002']];
const proteger = (s) => PROTEGIDOS.reduce((a, [c, m]) => a.split(c).join(m), String(s === undefined || s === null ? '' : s).replace(/[\r\n]+/g, ' '));
const devolver = (s) => PROTEGIDOS.reduce((a, [c, m]) => a.split(m).join(c), s);

const ajustar = (s, tamanho, alinhar) => (alinhar === 'D' ? s.padStart(tamanho) : s.padEnd(tamanho)).slice(0, tamanho);

// ------------------------------------------------------------------------------------------- recebimento
const REC = new RegExp([...porCodigo.RECEBIMENTO.keys()].join('|'), 'g');

function trocarRecebimento(linha, valores, usadas) {
	let saida = '';
	let pos = 0;
	REC.lastIndex = 0;
	for (let m = REC.exec(linha); m; m = REC.exec(linha)) {
		const variavel = porCodigo.RECEBIMENTO.get(m[0]);
		usadas.add(m[0]);
		saida += linha.slice(pos, m.index);
		// Ocupa a largura da variável, sem passar da próxima variável, de uma marcação ou do fim da linha
		const depois = linha.slice(m.index + 2, m.index + variavel.tamanho);
		const limite = depois.search(new RegExp(`<|${REC.source}`));
		const ocupado = 2 + (limite < 0 ? depois.length : limite);
		const valor = proteger(valores[m[0]]);
		saida += variavel.inteira ? valor : ajustar(valor, variavel.tamanho, variavel.alinhar);
		pos = m.index + ocupado;
		REC.lastIndex = pos;
	}
	return saida + linha.slice(pos);
}

// ------------------------------------------------------------------------------------------- faturamento
const FAT = /»([A-ZÁÂÊ]\d{2}|[A-ZÁÂÊ]\d|CD)\[(\d{0,3})\]?/g;
const BLOCO = /»(PROD|SERV|PARC|FATU|VEND)\[(\d)/;
const BLOCOS_WEB = { PROD: 'produtos', SERV: 'servicos', PARC: 'parcelas' };

function trocarFaturamento(linha, valores, usadas) {
	let saida = '';
	let pos = 0;
	FAT.lastIndex = 0;
	for (let m = FAT.exec(linha); m; m = FAT.exec(linha)) {
		usadas.add(m[1]);
		const variavel = porCodigo.FATURAMENTO.get(m[1]) || {};
		const tamanho = Number(m[2]) || 0;
		const valor = proteger(valores[m[1]]);
		saida += linha.slice(pos, m.index) + (tamanho ? ajustar(valor, tamanho, variavel.alinhar) : valor);
		pos = m.index + m[0].length;
		// Com tamanho maior que o código, o desktop também usa o espaço que vem depois dele (menos nos códigos de 3 posições)
		if (m[1].length === 2 && m[2].length === 3 && tamanho > m[0].length && tamanho < 100) {
			const depois = linha.slice(pos, m.index + tamanho);
			const limite = depois.search(/[<»]/);
			pos += limite < 0 ? depois.length : limite;
		}
		FAT.lastIndex = pos;
	}
	return saida + linha.slice(pos);
}

function montarFaturamento(linhas, dados, usadas) {
	const saida = [];
	for (let i = 0; i < linhas.length; i += 1) {
		const bloco = linhas[i].match(BLOCO);
		if (!bloco) { saida.push(trocarFaturamento(linhas[i], dados.geral || {}, usadas)); continue; }
		const n = Number(bloco[2]);
		if (!BLOCOS_WEB[bloco[1]]) usadas.add(bloco[1]);
		const modelo = linhas.slice(i + 1, i + 1 + n);
		modelo.forEach((l) => trocarFaturamento(l, {}, usadas));
		(dados[BLOCOS_WEB[bloco[1]]] || []).forEach((item) => modelo.forEach((l) => {
			const texto = trocarFaturamento(l, { ...dados.geral, ...item }, usadas);
			if (texto !== '') saida.push(texto);
		}));
		i += n;
	}
	return saida;
}

/** Texto com as variáveis trocadas. Em usadas ficam os códigos encontrados. */
function trocar(origem, texto, dados, usadas = new Set()) {
	const linhas = limpar(texto).split('\n');
	const prontas = origem === 'FATURAMENTO' ? montarFaturamento(linhas, dados || {}, usadas) : linhas.map((l) => trocarRecebimento(l, (dados && dados.geral) || {}, usadas));
	return prontas.join('\n');
}

/** Variáveis do texto que só o SAX desktop preenche: [{ codigo, rotulo }]. */
function soNoDesktop(origem, texto) {
	const usadas = new Set();
	trocar(origem, texto, {}, usadas);
	return [...usadas].filter((c) => { const x = porCodigo[origem].get(c); return !x || x.web === false; })
		.map((c) => ({ codigo: c, rotulo: (porCodigo[origem].get(c) || {}).rotulo || 'Variável do MaestriaTech desktop' }));
}

// ------------------------------------------------------------------------------------------- HTML → linhas
const ENTIDADES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', atilde: 'ã', otilde: 'õ', acirc: 'â', ecirc: 'ê', ocirc: 'ô', agrave: 'à', ccedil: 'ç' };
const entidades = (s) => s.replace(/&(#\d{1,5}|[a-z]+);/gi, (tudo, e) => {
	if (e[0] === '#') return String.fromCharCode(Number(e.slice(1)));
	const achada = ENTIDADES[e.toLowerCase()];
	if (!achada) return tudo;
	return /^[A-Z][a-z]/.test(e) ? achada.toUpperCase() : achada;
});

/**
 * Linhas para impressão: cada linha é uma lista de trechos { t, b }. Só quebra de linha e negrito são aproveitados; o resto do
 * HTML é ignorado. Linha maior que a área é quebrada (de preferência num espaço). Volta também quantas linhas foram cortadas.
 */
function emLinhas(texto, { colunas = COLUNAS, linhas: maximo = LINHAS } = {}) {
	const limpo = String(texto || '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
		.replace(/(<br\s*\/?>|<\/(?:p|div|tr|li|h[1-6])\s*>)[ \t]*\n?/gi, '\n');
	let negrito = 0;
	const linhas = [[]];
	limpo.split(/(<\/?[a-z][^<>]*>|\n)/i).forEach((parte) => {
		if (!parte) return;
		if (parte === '\n') { linhas.push([]); return; }
		if (/^<\/?[a-z][^<>]*>$/i.test(parte)) {
			if (/^<(b|strong)(\s[^>]*)?>$/i.test(parte)) negrito += 1;
			else if (/^<\/(b|strong)\s*>$/i.test(parte)) negrito = Math.max(0, negrito - 1);
			return;
		}
		linhas[linhas.length - 1].push({ t: devolver(entidades(parte)).replace(/\t/g, '    '), b: negrito > 0 });
	});

	const quebradas = [];
	linhas.forEach((trechos) => {
		let letras = trechos.flatMap((x) => [...x.t].map((c) => ({ c, b: x.b })));
		while (letras.length && letras[letras.length - 1].c === ' ') letras.pop();
		do {
			let corte = letras.length;
			let pular = 0;
			if (letras.length > colunas) {
				corte = colunas;
				for (let k = colunas; k > colunas / 2; k -= 1) if (letras[k].c === ' ') { corte = k; pular = 1; break; }
			}
			quebradas.push(letras.slice(0, corte).reduce((acc, l) => {
				const ultimo = acc[acc.length - 1];
				if (ultimo && ultimo.b === l.b) ultimo.t += l.c; else acc.push({ t: l.c, b: l.b });
				return acc;
			}, []));
			letras = letras.slice(corte + pular);
		} while (letras.length);
	});
	while (quebradas.length && !quebradas[quebradas.length - 1].length) quebradas.pop();
	return { linhas: quebradas.slice(0, maximo), cortadas: Math.max(0, quebradas.length - maximo) };
}

// O banco guarda o texto em latin1 (cp1252 no MySQL)
const FORA_DO_LATIN1 = /[^\u0000-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu;
const caracteresInvalidos = (texto) => [...new Set(String(texto || '').match(FORA_DO_LATIN1) || [])];

module.exports = { COLUNAS, LINHAS, limpar, trocar, soNoDesktop, emLinhas, caracteresInvalidos };

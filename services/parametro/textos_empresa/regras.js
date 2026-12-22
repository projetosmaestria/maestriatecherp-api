/*
 * Regras puras dos textos com tags do SAX desktop (declaração, recibo, termo, holerite e notificação de tarefas).
 *
 * Gravação: o desktop guarda o texto num blob em Windows-1252, com '"' como '¤' e '\' como '¥'.
 *
 * Tags: »XX[nnn] (» = caractere 187; a notificação de tarefas usa três caracteres, »A00[nnn]). [000] troca pela
 * informação inteira; com nnn > 0 a informação ocupa exatamente nnn caracteres (cortada ou completada com espaços, à
 * esquerda nos valores e códigos). Nos textos de impressora matricial o usuário completa a tag com espaços até a largura
 * para manter o alinhamento, e esses espaços saem junto com a tag, como no desktop (TCAD.EncSubst). Quando eles não
 * existem, o desktop apagava o que vinha depois da tag; aqui o texto seguinte é preservado.
 */
const { escapar, desfazerEscape, paraCp1252, deCp1252 } = require('../../vendas/gestao_vendas/modelo_email_regras');
const html = require('../../documentos/html_seguro');

const FORMAS = { H: 'HTML', M: 'Texto (matricial)' };
/** Capacidade do campo blob do desktop. */
const LIMITE_BYTES = 65535;

// Comandos da impressora matricial (negrito, condensado, quebra...) não têm efeito no PDF
const COMANDOS_IMPRESSORA = /»»\[(?:QUEB|SEXT|OITA|LNEG|DNEG|LITA|DITA|LSUB|DSUB|LCON|DCON|LEXP|DEXP)\]/g;
const LINHA_ITEM = /^\s*»»\[ITEM\]/;
const RE_TAG = { 2: /»([A-Za-z][A-Za-z0-9])(?:\[(\d{1,3})\]( *))?/g, 3: /»([A-Za-z]\d{2})(?:\[(\d{1,3})\]( *))?/g };

const quebras = (texto) => String(texto ?? '').replace(/\r\n?/g, '\n');

/** Blob do banco → texto da tela. Há bancos com o texto gravado em UTF-8: vale o UTF-8 quando os bytes são válidos. */
function doBanco(valor) {
	if (valor === null || valor === undefined) return '';
	const bytes = Buffer.isBuffer(valor) ? valor : null;
	let texto = bytes ? deCp1252(bytes) : String(valor);
	if (bytes) {
		try {
			const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
			if (/[^\x00-\x7f]/.test(utf8)) texto = utf8;
		} catch (e) { /* não é UTF-8: Windows-1252 */ }
	}
	return quebras(desfazerEscape(texto));
}

/** Texto da tela → blob do desktop (o editor do desktop só reconhece a quebra de linha com CR LF). */
const paraBanco = (texto) => paraCp1252(escapar(quebras(texto).replace(/\n/g, '\r\n')));

/** Caracteres que não existem em Windows-1252 (emojis, por exemplo), que o banco trocaria por "?". */
const naoSuportados = (texto) => [...new Set([...String(texto ?? '')].filter((c) => c !== '?' && paraCp1252(c)[0] === 0x3F))];

/** Informação da tag na largura pedida: valores e códigos à direita, textos à esquerda. */
function ajustar(valor, largura, direita) {
	if (!largura) return valor;
	const cortado = valor.slice(0, largura);
	return direita ? cortado.padStart(largura, ' ') : cortado.padEnd(largura, ' ');
}

/**
 * Troca as tags pelos valores. valores: { código: texto }; opcoes: { forma: 'H' (valores escapados) ou 'M',
 * direita: Set de códigos alinhados à direita, tamanho: caracteres do código (2 ou 3) }. Tag sem valor fica como está.
 */
function aplicar(texto, valores, { forma = 'M', direita = new Set(), tamanho = 2 } = {}) {
	return String(texto ?? '').replace(RE_TAG[tamanho], (inteiro, bruto, larguraTexto, espacos = '') => {
		const codigo = bruto.toUpperCase();
		if (!Object.prototype.hasOwnProperty.call(valores, codigo)) return inteiro;
		const largura = Number(larguraTexto) || 0;
		const valor = ajustar(String(valores[codigo] ?? '').trim(), largura, direita.has(codigo));
		if (forma === 'H') return html.escapar(valor).replace(/\r?\n/g, '<br>') + espacos;
		const reservados = Math.max(largura - `»${bruto}[${larguraTexto}]`.length, 0);
		return valor + (espacos.length >= reservados ? espacos.slice(reservados) : espacos);
	});
}

/** Repete, para cada item, a linha seguinte a »»[ITEM] (holerite) e tira os comandos da impressora. */
function montar(texto, valores, { itens = [], ...opcoes } = {}) {
	const linhas = quebras(texto).split('\n');
	const saida = [];
	for (let i = 0; i < linhas.length; i += 1) {
		if (LINHA_ITEM.test(linhas[i])) {
			i += 1;
			const modelo = linhas[i] ?? '';
			itens.forEach((item) => saida.push(aplicar(modelo, { ...valores, ...item }, opcoes)));
		} else {
			saida.push(aplicar(linhas[i], valores, opcoes));
		}
	}
	return saida.join('\n').replace(COMANDOS_IMPRESSORA, '');
}

/** Tags do texto que não existem no documento (para avisar no editor). */
function desconhecidas(texto, codigos, tamanho = 2) {
	const conhecidas = new Set(codigos);
	return [...new Set([...String(texto ?? '').matchAll(RE_TAG[tamanho])].map((m) => m[1].toUpperCase()))].filter((c) => !conhecidas.has(c));
}

/** Problemas do texto e do formato antes de gravar. */
function problemas({ forma, texto }) {
	const lista = [];
	if (!FORMAS[forma]) lista.push('Escolha o formato: HTML ou Texto (matricial).');
	const estranhos = naoSuportados(texto);
	if (estranhos.length) lista.push(`O MaestriaTech não grava estes caracteres: ${estranhos.slice(0, 10).join(' ')}. Retire-os do texto.`);
	if (paraBanco(texto).length > LIMITE_BYTES) lista.push('O texto passou do limite de 64 KB do banco. Reduza o texto (as imagens embutidas são o que mais ocupa).');
	return lista;
}

module.exports = { FORMAS, LIMITE_BYTES, doBanco, paraBanco, naoSuportados, aplicar, montar, desconhecidas, problemas };

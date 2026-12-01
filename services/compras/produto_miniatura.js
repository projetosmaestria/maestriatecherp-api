const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

/*
 * Fotos de produto leves (aplicativo e listagens): miniatura redimensionada com cache em disco e ETag.
 *
 * - largura entre 48 e 1200 px (a foto nunca é ampliada); JPEG qualidade 75 — uma miniatura de 200 px fica com 10–20 KB;
 * - o ETag é o SHA-1 da imagem original + a largura: muda quando a foto é trocada (mesmo que o registro seja o mesmo);
 * - cache em disco por ETag (pasta temporária do servidor, MINIATURAS_PASTA no .env para outra), limpa as mais antigas
 *   quando passa de 2000 arquivos; o redimensionamento roda uma vez por foto e largura;
 * - responder(): 304 quando o aparelho já tem a versão (If-None-Match), senão a miniatura com Cache-Control privado.
 */

const PASTA = process.env.MINIATURAS_PASTA || path.join(os.tmpdir(), 'saxweb-miniaturas');
const LIMITE_ARQUIVOS = 2000;
let pastaPronta = false;

/** Largura pedida (?largura= ou ?w=) dentro dos limites; 0 = foto original. */
function largura(query) {
	const w = parseInt((query && (query.largura || query.w)) || 0, 10) || 0;
	if (!w) return 0;
	return Math.min(Math.max(w, 48), 1200);
}

function etagDe(buffer, w) {
	return `"${crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 20)}-${w || 0}"`;
}

function garantirPasta() {
	if (pastaPronta) return;
	fs.mkdirSync(PASTA, { recursive: true });
	pastaPronta = true;
}

function limparAntigas() {
	try {
		const arquivos = fs.readdirSync(PASTA).map((n) => ({ n, t: fs.statSync(path.join(PASTA, n)).mtimeMs }));
		if (arquivos.length <= LIMITE_ARQUIVOS) return;
		arquivos.sort((a, b) => a.t - b.t).slice(0, arquivos.length - LIMITE_ARQUIVOS).forEach((a) => fs.unlink(path.join(PASTA, a.n), () => {}));
	} catch (e) { /* cache é só otimização */ }
}

/** Miniatura JPEG da imagem (buffer) na largura pedida, do cache em disco ou gerada agora. */
async function miniatura(buffer, w, etag) {
	garantirPasta();
	const arquivo = path.join(PASTA, `${etag.replace(/"/g, '')}.jpg`);
	try { return fs.readFileSync(arquivo); } catch (e) { /* ainda não gerada */ }
	const sharp = require('sharp');
	const reduzida = await sharp(buffer, { failOn: 'none' }).rotate()
		.resize({ width: w, height: w, fit: 'inside', withoutEnlargement: true })
		.jpeg({ quality: 75, mozjpeg: true }).toBuffer();
	fs.writeFile(arquivo, reduzida, () => limparAntigas());
	return reduzida;
}

/**
 * Responde a imagem { buffer, mime } com ETag e cache: miniatura quando a requisição pede largura, original senão.
 * Imagem que o sharp não consegue ler (formato raro) vai original.
 */
async function responder(req, res, imagem) {
	const w = largura(req.query);
	const etag = etagDe(imagem.buffer, w);
	const cabecalhos = { ETag: etag, 'Cache-Control': 'private, max-age=86400' };
	if (String(req.headers['if-none-match'] || '') === etag) {
		res.writeHead(304, cabecalhos);
		return res.end();
	}
	if (w) {
		try {
			const reduzida = await miniatura(imagem.buffer, w, etag);
			res.writeHead(200, { ...cabecalhos, 'Content-Type': 'image/jpeg', 'Content-Length': reduzida.length });
			return res.end(reduzida);
		} catch (erro) {
			console.error('[Miniatura] Não foi possível reduzir a foto:', erro.message);
		}
	}
	res.writeHead(200, { ...cabecalhos, 'Content-Type': imagem.mime || 'image/jpeg', 'Content-Length': imagem.buffer.length });
	return res.end(imagem.buffer);
}

/** ?sem_padrao=1: sem foto responde 404 (o aplicativo mostra o ícone) em vez da imagem "sem foto". */
const semPadrao = (query) => ['1', 'S', 'TRUE'].includes(String((query && query.sem_padrao) || '').toUpperCase());

module.exports = { largura, responder, semPadrao, _internos: { etagDe, miniatura } };

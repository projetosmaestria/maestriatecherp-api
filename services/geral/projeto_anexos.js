const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Imagens e arquivos da linha do tempo das tarefas de projeto (decisão 9 de 08/12/2026,
 * docs/projetos/gestao_projetos_decisoes.md): gravados em disco no servidor da API, nunca no banco.
 *
 * - Pasta: PROJETOS_ARQUIVOS_PASTA no .env (padrão <pasta da API>/uploads/projetos), com uma subpasta por empresa
 *   (prefixo do banco) e outra por mês: <pasta>/<prefixo>/<AAAA-MM>/<nome aleatório>.<extensão>. O banco
 *   (publico.projeto_anexo) guarda o caminho relativo a <pasta>.
 * - Até 20 MB por arquivo e 10 arquivos por comentário; só as extensões de LISTA (imagens, PDF, Office, texto,
 *   compactados, desenho técnico).
 * - Imagem (JPG, PNG, WebP, GIF parado, HEIC quando o servidor lê): girada pela orientação da câmera, reduzida a até
 *   2560 px (JPEG 85; PNG com transparência continua PNG) e com miniatura de 480 px (JPEG 75). Imagem que o servidor
 *   não consegue ler é gravada como arquivo comum, sem miniatura.
 * - O download sai só pela API, com o token do usuário e o acesso à tarefa (controllers/geral/projeto_tarefa_comentario.js).
 */

const TAMANHO_MAX = 20 * 1024 * 1024;
const MAX_ARQUIVOS = 10;
const LADO_MAX = 2560;
const LADO_MINIATURA = 480;

const IMAGENS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif' };
const ARQUIVOS = {
	pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', xml: 'application/xml',
	doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
	zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
	dwg: 'application/acad', dxf: 'application/dxf', mp4: 'video/mp4', mov: 'video/quicktime',
};
const LISTA = { ...IMAGENS, ...ARQUIVOS };
const EXTENSOES_TEXTO = Object.keys(LISTA).map((e) => e.toUpperCase()).join(', ');

class ErroAnexo extends Error {
	constructor(message, status = 422) { super(message); this.status = status; }
}

function base() {
	return path.resolve(process.env.PROJETOS_ARQUIVOS_PASTA || path.join(__dirname, '..', '..', 'uploads', 'projetos'));
}

/** Caminho absoluto de um caminho relativo gravado no banco, sempre dentro da pasta de arquivos. */
function absoluto(relativo) {
	const raiz = base();
	const alvo = path.resolve(raiz, String(relativo || ''));
	if (!alvo.startsWith(raiz + path.sep)) throw new ErroAnexo('Caminho de arquivo inválido.', 400);
	return alvo;
}

const extensaoDe = (nome) => (String(nome || '').toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [])[1] || '';

/** Nome do arquivo como o usuário enviou, sem pastas nem caracteres de controle (até 255). */
function nomeLimpo(nome) {
	const n = path.basename(String(nome || 'arquivo')).replace(/[\u0000-\u001f\u007f"\\/<>:|?*]+/g, ' ').replace(/\s+/g, ' ').trim();
	return (n || 'arquivo').slice(-255);
}

/** Confere a lista de arquivos recebidos antes de gravar: devolve a lista de problemas (vazia se tudo certo). */
function conferir(arquivos) {
	const problemas = [];
	if (arquivos.length > MAX_ARQUIVOS) problemas.push(`Envie no máximo ${MAX_ARQUIVOS} arquivos por comentário.`);
	for (const a of arquivos) {
		const nome = nomeLimpo(a.originalFilename);
		const ext = extensaoDe(nome);
		if (!LISTA[ext]) problemas.push(`"${nome}": tipo de arquivo não aceito. Aceitos: ${EXTENSOES_TEXTO}.`);
		else if (Number(a.size) > TAMANHO_MAX) problemas.push(`"${nome}": passa de 20 MB.`);
		else if (!Number(a.size)) problemas.push(`"${nome}": arquivo vazio.`);
	}
	return problemas;
}

function pastaDoMes() {
	const mes = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
	const relativa = path.join(String(bancoEmpresa.prefixo() || 'sax'), mes);
	fs.mkdirSync(path.join(base(), relativa), { recursive: true });
	return relativa;
}

const aleatorio = () => crypto.randomBytes(16).toString('hex');

/**
 * Grava um arquivo recebido (formidable: filepath, originalFilename, size, mimetype) e devolve os dados para
 * projeto_anexo: { nome, mime, tamanho, arquivo, miniatura, largura, altura }. Apaga o temporário.
 */
async function gravar(recebido) {
	const nome = nomeLimpo(recebido.originalFilename);
	const ext = extensaoDe(nome);
	const pasta = pastaDoMes();
	const id = aleatorio();
	const gravados = [];
	try {
		if (IMAGENS[ext]) {
			const imagem = await gravarImagem(recebido.filepath, pasta, id, ext).catch(() => null);
			if (imagem) {
				gravados.push(imagem.arquivo, imagem.miniatura);
				return { nome, ...imagem };
			}
		}
		const arquivo = path.join(pasta, `${id}.${ext}`);
		fs.copyFileSync(recebido.filepath, absoluto(arquivo));
		gravados.push(arquivo);
		return { nome, mime: LISTA[ext] || 'application/octet-stream', tamanho: fs.statSync(absoluto(arquivo)).size, arquivo, miniatura: null, largura: null, altura: null };
	} catch (erro) {
		apagar(gravados);
		throw erro;
	} finally {
		fs.unlink(recebido.filepath, () => {});
	}
}

async function gravarImagem(origem, pasta, id, ext) {
	const sharp = require('sharp');
	const entrada = sharp(origem, { failOn: 'none', animated: false }).rotate();
	const meta = await sharp(origem, { failOn: 'none' }).metadata();
	const transparente = !!meta.hasAlpha && ext === 'png';
	const reduzida = entrada.resize({ width: LADO_MAX, height: LADO_MAX, fit: 'inside', withoutEnlargement: true });
	const saidaExt = transparente ? 'png' : 'jpg';
	const arquivo = path.join(pasta, `${id}.${saidaExt}`);
	const info = transparente
		? await reduzida.png({ compressionLevel: 9 }).toFile(absoluto(arquivo))
		: await reduzida.flatten({ background: '#ffffff' }).jpeg({ quality: 85, mozjpeg: true }).toFile(absoluto(arquivo));
	const miniatura = path.join(pasta, `${id}_m.jpg`);
	await sharp(absoluto(arquivo), { failOn: 'none' })
		.resize({ width: LADO_MINIATURA, height: LADO_MINIATURA, fit: 'inside', withoutEnlargement: true })
		.flatten({ background: '#ffffff' }).jpeg({ quality: 75, mozjpeg: true }).toFile(absoluto(miniatura));
	return {
		mime: transparente ? 'image/png' : 'image/jpeg', tamanho: info.size, arquivo, miniatura,
		largura: info.width || null, altura: info.height || null,
	};
}

/** Apaga os arquivos (caminhos relativos) sem interromper quem chamou. */
function apagar(relativos) {
	for (const r of relativos || []) {
		if (!r) continue;
		try { fs.unlink(absoluto(r), () => {}); } catch (e) { /* caminho inválido: nada a apagar */ }
	}
}

module.exports = {
	TAMANHO_MAX, MAX_ARQUIVOS, LISTA, EXTENSOES_TEXTO, ErroAnexo,
	base, absoluto, conferir, gravar, apagar, nomeLimpo, extensaoDe,
};

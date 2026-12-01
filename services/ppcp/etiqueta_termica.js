const net = require('net');
const path = require('path');

/*
 * Etiqueta da OP/produto em impressora térmica: monta os comandos (Zebra ZPL, Epson ESC/POS ou Argox PPLA) e envia por TCP
 * (porta 9100 por padrão) para a impressora de rede cadastrada na célula de trabalho do usuário.
 * A etiqueta é da OP, não da etapa: produto, cliente, OS e OP, o código de barras (ID da produção) e, quando vier de um
 * álbum da pasta de produção, o número do álbum ("Álbum <nome>") e, numa linha própria, o nome da imagem (sem a
 * extensão, com a fonte ajustada ao tamanho do nome para não cortar o final).
 * ZPL e ESC/POS: etiqueta de 60 x 30 mm a 203 dpi (480 x 240 pontos). PPLA (Argox): etiqueta de 90 x 25 mm.
 *
 * Campos da etiqueta: { cod_barras, produto, cliente, os, op, album?, arquivo? }
 */

const LINGUAGENS = ['ZPL', 'ESCPOS', 'PPLA'];
const LARGURA_PONTOS = 480;
const ALTURA_PONTOS = 240;

class ErroImpressora extends Error {
	constructor(mensagem, status = 502) {
		super(mensagem);
		this.status = status;
	}
}

/** "OS 126706   OP 282791" (só o que existir). */
const osOp = (e, separador = '   ') => [e.os ? `OS ${e.os}` : '', e.op ? `OP ${e.op}` : ''].filter(Boolean).join(separador);

/** Nome do arquivo sem a extensão ("IMG_0001.jpg" -> "IMG_0001"), cortado no tamanho com "~" no fim se não couber. */
function nomeCurto(nome, max) {
	const t = path.parse(String(nome || '')).name;
	return t.length <= max ? t : `${t.slice(0, Math.max(max - 1, 1))}~`;
}

/** Nome da imagem sem a extensão ("IMG_0001.jpg" -> "IMG_0001"); vazio quando a etiqueta não tem arquivo. */
const nomeArquivo = (e) => (e && e.arquivo ? path.parse(String(e.arquivo)).name.trim() : '');

/** "Álbum 001" (linha própria na etiqueta); vazio quando a etiqueta não é de álbum. */
const numeroAlbum = (e, palavra = 'Álbum') => (e && e.album ? `${palavra} ${e.album}` : '');

/**
 * Fonte do nome da imagem no ZPL: a maior que cabe em uma linha da largura toda (448 pontos); nomes maiores usam
 * 2 linhas na menor fonte; acima disso, cortado com "~". Largura média do caractere da fonte A0: ~0,6 da altura.
 */
const LARGURA_ARQUIVO_ZPL = 448;
function fonteArquivoZpl(nome) {
	for (const h of [28, 24, 20, 18]) {
		if (nome.length <= Math.floor(LARGURA_ARQUIVO_ZPL / (h * 0.6))) return { h, linhas: 1, texto: nome };
	}
	const max = Math.floor(LARGURA_ARQUIVO_ZPL / (18 * 0.6)) * 2;
	return { h: 18, linhas: 2, texto: nome.length <= max ? nome : `${nome.slice(0, max - 1)}~` };
}

/** "Álbum 001 | IMG_0001" (ou só "Álbum 001"), em até `max` caracteres; o nome do arquivo vai sem a extensão. Vazio quando a etiqueta não é de álbum. */
function linhaAlbum(e, max, palavra = 'Álbum') {
	if (!e.album) return '';
	const inicio = `${palavra} ${e.album}`;
	if (!e.arquivo) return inicio.slice(0, max);
	const prefixo = `${inicio} | `.slice(0, Math.max(max - 8, 8));
	return `${prefixo}${nomeCurto(e.arquivo, Math.max(max - prefixo.length, 6))}`.slice(0, max);
}

// ^ e ~ iniciam comandos no ZPL: não podem aparecer dentro de um campo de texto
const zplTexto = (t) => String(t || '').replace(/[\^~\r\n]/g, ' ').trim();

/**
 * ZPL (Zebra): texto à esquerda e QR Code com o COD_BARRAS à direita. Com álbum: "Álbum <nome>" numa linha e o nome da
 * imagem na linha de baixo, na largura toda da etiqueta (por baixo do QR Code, que fica com módulo 4 para não encostar).
 */
function zpl(e, copias = 1) {
	const album = numeroAlbum(e);
	const arquivo = nomeArquivo(e);
	const l = [
		'^XA', '^CI28', `^PW${LARGURA_PONTOS}`, `^LL${ALTURA_PONTOS}`, '^LH0,0',
		`^FO16,${album ? 10 : 14}^A0N,${album ? 24 : 26},${album ? 24 : 26}^FB290,2,0,L,0^FD${zplTexto(e.produto)}^FS`,
	];
	if (album) {
		if (e.cliente) l.push(`^FO16,60^A0N,20,20^FB290,2,0,L,0^FD${zplTexto(e.cliente)}^FS`);
		l.push(`^FO16,104^A0N,26,26^FB290,1,0,L,0^FD${zplTexto(album)}^FS`);
		if (arquivo) {
			const f = fonteArquivoZpl(zplTexto(arquivo));
			l.push(`^FO16,136^A0N,${f.h},${f.h}^FB${LARGURA_ARQUIVO_ZPL},${f.linhas},0,L,0^FD${f.texto}^FS`);
		}
	} else if (e.cliente) {
		l.push(`^FO16,72^A0N,20,20^FB290,2,0,L,0^FD${zplTexto(e.cliente)}^FS`);
	}
	if (osOp(e)) l.push(`^FO16,184^A0N,24,24^FD${zplTexto(osOp(e))}^FS`);
	l.push(`^FO325,20^BQN,2,${album ? 4 : 5}^FDMA,${zplTexto(e.cod_barras)}^FS`, `^FO325,190^A0N,18,18^FD${zplTexto(e.cod_barras)}^FS`, `^PQ${copias}`, '^XZ');
	return Buffer.from(l.join('\n') + '\n', 'utf8');
}

const latin1 = (t) => Buffer.from(String(t).split('').map((c) => (c.charCodeAt(0) < 256 ? c : '?')).join(''), 'latin1');

function quebrar(texto, largura) {
	const linhas = [];
	let atual = '';
	for (const p of String(texto || '').trim().split(/\s+/).filter(Boolean)) {
		if (!atual) atual = p;
		else if (atual.length + 1 + p.length <= largura) atual += ` ${p}`;
		else { linhas.push(atual); atual = p; }
	}
	if (atual) linhas.push(atual);
	return linhas;
}

/** ESC/POS (Epson): imprime em fluxo vertical, com o QR Code abaixo do texto, e corta ao final. */
function escpos(e, copias = 1) {
	const partes = [];
	const dado = Buffer.from(String(e.cod_barras).replace(/[^\x20-\x7E]/g, ''), 'latin1');
	const n = dado.length + 3;
	for (let i = 0; i < copias; i++) {
		partes.push(Buffer.from([0x1B, 0x40, 0x1B, 0x74, 0x10, 0x1B, 0x61, 0x00])); // init, WPC1252, esquerda
		partes.push(Buffer.from([0x1B, 0x45, 0x01]));
		quebrar(e.produto, 32).forEach((linha) => partes.push(latin1(`${linha}\n`)));
		partes.push(Buffer.from([0x1B, 0x45, 0x00]));
		quebrar(e.cliente, 42).forEach((linha) => partes.push(latin1(`${linha}\n`)));
		const album = numeroAlbum(e);
		if (album) {
			partes.push(Buffer.from([0x1B, 0x45, 0x01]), latin1(`${album}\n`), Buffer.from([0x1B, 0x45, 0x00]));
			quebrar(nomeArquivo(e), 42).forEach((linha) => partes.push(latin1(`${linha}\n`)));
		}
		if (osOp(e)) partes.push(latin1(`${osOp(e)}\n`));
		partes.push(Buffer.from([0x1D, 0x28, 0x6B, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00])); // QR modelo 2
		partes.push(Buffer.from([0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, 0x06])); // módulo 6
		partes.push(Buffer.from([0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, 0x31])); // correção M
		partes.push(Buffer.from([0x1D, 0x28, 0x6B, n & 0xFF, (n >> 8) & 0xFF, 0x31, 0x50, 0x30]), dado);
		partes.push(Buffer.from([0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30])); // imprime o QR
		partes.push(latin1(`\n${e.cod_barras}\n\n`));
		partes.push(Buffer.from([0x1D, 0x56, 0x42, 0x10])); // avança e corta
	}
	return Buffer.concat(partes);
}

// PPLA (Argox): só ASCII; tira os acentos e os caracteres de controle do texto
const pplaTexto = (t, max) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * PPLA (Argox, ex.: OS-214): etiqueta de 90 x 25 mm (largura 90, altura 25). Posições em décimos de milímetro (comando "m").
 * Linhas: produto, cliente e o nome da imagem (linha inteira, sem a extensão; fonte 1 quando passa de 48 caracteres);
 * embaixo o código de barras Code 128 (ID da produção) com "Album <nome>", "OS" e "OP" ao lado (a coluna depende do
 * tamanho do código) e o número do código abaixo.
 * Linha de texto: rotação(1) fonte(1) largura(1) altura(1) 000 linha(4) coluna(4) texto;
 * código de barras: rotação(1) tipo(1: E = Code 128) estreita(1) larga(1) altura(3) linha(4) coluna(4) dado.
 */
function ppla(e, copias = 1) {
	const CR = '\r';
	const texto = (linha, coluna, valor, fonte = 2) => (valor ? `1${fonte}11000${String(linha).padStart(4, '0')}${String(coluna).padStart(4, '0')}${valor}${CR}` : '');
	const q = String(Math.min(Math.max(Number(copias) || 1, 1), 9999)).padStart(4, '0');
	const codigo = pplaTexto(e.cod_barras, 40).replace(/ /g, '');
	// Coluna do OS/OP: depois do código de barras (largura no pior caso, Code 128 com 11 módulos por caractere de 0,25 mm) e uma folga
	const colunaOsOp = Math.min(20 + Math.round((codigo.length * 11 + 35) * 2.5) + 40, 700);
	const arquivo = pplaTexto(nomeArquivo(e), 72);
	const album = pplaTexto(numeroAlbum(e, 'Album'), 24);
	const comandos = [
		`\x02m${CR}`, `\x02L${CR}`, `D11${CR}`,
		texto(15, 20, pplaTexto(e.produto, 48)),
		texto(55, 20, pplaTexto(e.cliente, 48)),
		texto(95, 20, arquivo, arquivo.length <= 48 ? 2 : 1),
		codigo ? `1E22070${String(135).padStart(4, '0')}0020${codigo}${CR}` : '',
		texto(album ? 132 : 140, colunaOsOp, album),
		texto(album ? 167 : 140, colunaOsOp, e.os ? pplaTexto(`OS ${e.os}`, 24) : ''),
		texto(album ? 202 : 180, colunaOsOp, e.op ? pplaTexto(`OP ${e.op}`, 24) : ''),
		texto(222, 20, codigo, 1),
		`Q${q}${CR}`, `E${CR}`,
	];
	return Buffer.from(comandos.join(''), 'ascii');
}

function montar(linguagem, etiqueta, copias = 1) {
	if (linguagem === 'ESCPOS') return escpos(etiqueta, copias);
	if (linguagem === 'PPLA') return ppla(etiqueta, copias);
	return zpl(etiqueta, copias);
}

/** Aceita "192.168.0.60", "192.168.0.60:9100" ou "host:porta". */
function interpretarEndereco(endereco) {
	let t = String(endereco || '').trim().replace(/^[a-zA-Z]+:\/\//, '').split('/')[0];
	let porta = 9100;
	const i = t.lastIndexOf(':');
	if (i > 0) {
		const p = Number(t.slice(i + 1));
		if (Number.isInteger(p) && p > 0 && p < 65536) { porta = p; t = t.slice(0, i); }
	}
	return { host: t, porta };
}

/** Envia os bytes para a impressora e fecha a conexão. Rejeita com ErroImpressora (mensagem pronta para o usuário). */
function enviar(endereco, bytes, { timeoutMs = 6000 } = {}) {
	const { host, porta } = interpretarEndereco(endereco);
	if (!host) return Promise.reject(new ErroImpressora('O endereço da impressora da célula está vazio.', 422));
	return new Promise((resolve, reject) => {
		const socket = new net.Socket();
		let concluido = false;
		const fim = (erro) => {
			if (concluido) return;
			concluido = true;
			socket.destroy();
			if (erro) reject(erro); else resolve({ host, porta });
		};
		socket.setTimeout(timeoutMs, () => fim(new ErroImpressora(`A impressora ${host}:${porta} não respondeu. Confira se está ligada e acessível pelo servidor.`)));
		socket.on('error', (e) => fim(new ErroImpressora(`Não foi possível conectar na impressora ${host}:${porta} (${e.code || e.message}). Confira o endereço cadastrado na célula e se o servidor alcança a impressora.`)));
		socket.connect(porta, host, () => socket.end(bytes, () => fim(null)));
	});
}

module.exports = { LINGUAGENS, ErroImpressora, montar, zpl, escpos, ppla, linhaAlbum, nomeCurto, nomeArquivo, numeroAlbum, fonteArquivoZpl, interpretarEndereco, enviar };

const net = require('net');

/*
 * Etiqueta de operação em impressora térmica: monta os comandos (Zebra ZPL, Epson ESC/POS ou Argox PPLA) e envia por TCP
 * (porta 9100 por padrão) para a impressora de rede cadastrada na célula de trabalho do usuário.
 * ZPL e ESC/POS: etiqueta de 60 x 30 mm a 203 dpi (480 x 240 pontos). PPLA (Argox): etiqueta de 90 x 25 mm.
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

// ^ e ~ iniciam comandos no ZPL: não podem aparecer dentro de um campo de texto
const zplTexto = (t) => String(t || '').replace(/[\^~\r\n]/g, ' ').trim();

/** ZPL (Zebra): texto à esquerda e QR Code com o COD_BARRAS da operação à direita. */
function zpl(e, copias = 1) {
	const l = [
		'^XA', '^CI28', `^PW${LARGURA_PONTOS}`, `^LL${ALTURA_PONTOS}`, '^LH0,0',
		`^FO16,14^A0N,26,26^FB290,3,0,L,0^FD${zplTexto(e.produto)}^FS`,
	];
	if (e.os) l.push(`^FO16,108^A0N,22,22^FDOS ${zplTexto(e.os)}^FS`);
	if (e.producao) l.push(`^FO16,132^A0N,22,22^FD${zplTexto(e.producao)}^FS`);
	if (e.cliente) l.push(`^FO16,158^A0N,20,20^FB290,2,0,L,0^FD${zplTexto(e.cliente)}^FS`);
	if (e.operacao) l.push(`^FO16,210^A0N,18,18^FD${zplTexto(e.operacao)}^FS`);
	l.push(`^FO325,20^BQN,2,5^FDMA,${zplTexto(e.cod_barras)}^FS`, `^FO325,190^A0N,18,18^FD${zplTexto(e.cod_barras)}^FS`, `^PQ${copias}`, '^XZ');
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
		if (e.os) partes.push(latin1(`OS ${e.os}\n`));
		if (e.producao) partes.push(latin1(`${e.producao}\n`));
		quebrar(e.cliente, 42).forEach((linha) => partes.push(latin1(`${linha}\n`)));
		if (e.operacao) partes.push(latin1(`${e.operacao}\n`));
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
 * Linhas: produto, produção + operação, cliente; código de barras Code 128 do COD_BARRAS e o número embaixo.
 * Linha de texto: rotação(1) fonte(1) largura(1) altura(1) 000 linha(4) coluna(4) texto;
 * código de barras: rotação(1) tipo(1: E = Code 128) estreita(1) larga(1) altura(3) linha(4) coluna(4) dado.
 */
function ppla(e, copias = 1) {
	const CR = '\r';
	const texto = (linha, valor, fonte = 2) => (valor ? `1${fonte}11000${String(linha).padStart(4, '0')}0020${valor}${CR}` : '');
	const q = String(Math.min(Math.max(Number(copias) || 1, 1), 9999)).padStart(4, '0');
	const codigo = pplaTexto(e.cod_barras, 40).replace(/ /g, '');
	const comandos = [
		`\x02m${CR}`, `\x02L${CR}`, `D11${CR}`,
		texto(15, pplaTexto(e.produto, 48)),
		texto(55, pplaTexto([e.os ? `OS ${e.os}` : '', e.producao, e.operacao].filter(Boolean).join('  '), 48)),
		texto(95, pplaTexto(e.cliente, 48)),
		codigo ? `1E22070${String(135).padStart(4, '0')}0020${codigo}${CR}` : '',
		texto(222, codigo, 1),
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

module.exports = { LINGUAGENS, ErroImpressora, montar, zpl, escpos, ppla, interpretarEndereco, enviar };

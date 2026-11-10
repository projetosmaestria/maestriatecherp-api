const b = require('../../financeiro/baixa/banco');

/*
 * Etiquetas do produto (SAX desktop: _Shared/u_consultaImagem.pas e u_cadastroImagem.pas): imagens em publico.imagem
 * que os produtos recebem (publico.produto_imagem) e que a impressão de etiquetas de produto envia à impressora pelo
 * ACBrETQ (CarregarImagem, formato "bmp"). A impressora só aceita bitmap monocromático (1 bit por pixel).
 * Funções puras: conferência do arquivo BMP e do que a tela manda.
 */

const LIMITE_DESCRICAO = 250;
const LIMITE_NOME_ARQUIVO = 250;
// A coluna ARQUIVO é BLOB (até 65.535 bytes): o desktop gravava arquivos maiores cortados
const LIMITE_BYTES = 65535;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);

/**
 * Confere o BMP: assinatura "BM", cabeçalho BITMAPINFOHEADER, 1 bit por pixel, sem compressão e tamanho coerente.
 * Devolve { largura, altura, bytes } ou lança ErroBaixa(422) dizendo o que está errado.
 */
function conferirBmp(buffer) {
	if (!Buffer.isBuffer(buffer) || buffer.length < 62) throw erro(422, 'Envie a imagem da etiqueta.');
	if (buffer.length > LIMITE_BYTES) throw erro(422, `A imagem tem ${buffer.length.toLocaleString('pt-BR')} bytes; o limite é ${LIMITE_BYTES.toLocaleString('pt-BR')} (use uma imagem menor).`);
	if (buffer.toString('latin1', 0, 2) !== 'BM') throw erro(422, 'O arquivo não é um bitmap (BMP).');
	const cabecalho = buffer.readUInt32LE(14);
	const largura = buffer.readInt32LE(18);
	const altura = Math.abs(buffer.readInt32LE(22));
	const bits = buffer.readUInt16LE(28);
	const compressao = buffer.readUInt32LE(30);
	const inicio = buffer.readUInt32LE(10);
	if (cabecalho < 40) throw erro(422, 'Formato de bitmap não suportado.');
	if (bits !== 1) throw erro(422, `A imagem tem ${bits} bits por pixel: a impressora de etiquetas só aceita bitmap monocromático (1 bit).`);
	if (compressao !== 0) throw erro(422, 'O bitmap não pode ser compactado.');
	if (largura < 1 || altura < 1 || largura > 4000 || altura > 4000) throw erro(422, 'Dimensões da imagem inválidas.');
	const bytesPorLinha = Math.ceil(largura / 32) * 4;
	if (inicio + bytesPorLinha * altura > buffer.length) throw erro(422, 'O arquivo da imagem está incompleto.');
	return { largura, altura, bytes: buffer.length };
}

/** Lê a imagem enviada pela tela (data URI ou base64). */
function lerImagem(valor) {
	const texto = String(valor || '').replace(/^data:[^;]+;base64,/, '');
	if (!texto) return null;
	if (!/^[A-Za-z0-9+/=\s]+$/.test(texto)) throw erro(422, 'A imagem enviada não é válida.');
	return Buffer.from(texto, 'base64');
}

/**
 * Etiqueta conferida a partir do corpo da tela: { DESCRICAO, NOME_ARQUIVO, ARQUIVO?, medidas? }. Na alteração, sem
 * imagem nova fica a gravada. Lança ErroBaixa(422) com todos os problemas.
 */
function normalizar(d = {}, { novo }) {
	const problemas = [];
	const descricao = String(d.descricao ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > LIMITE_DESCRICAO) problemas.push(`A descrição vai até ${LIMITE_DESCRICAO} caracteres.`);
	let arquivo = null;
	let medidas = null;
	try {
		arquivo = lerImagem(d.imagem);
		if (arquivo) medidas = conferirBmp(arquivo);
		else if (novo) problemas.push('Envie a imagem da etiqueta.');
	} catch (e) {
		problemas.push(e.message);
	}
	const nome = String(d.nome_arquivo ?? '').trim().split(/[\\/]/).pop().slice(0, LIMITE_NOME_ARQUIVO) || (arquivo ? `${descricao || 'etiqueta'}.bmp` : '');
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return { colunas: { DESCRICAO: descricao, ...(arquivo ? { ARQUIVO: arquivo, NOME_ARQUIVO: nome } : {}) }, medidas };
}

/** Medidas do BMP gravado, sem lançar (cadastros antigos podem ter outros formatos). */
function medidasGravadas(buffer) {
	try {
		return { ...conferirBmp(buffer), monocromatica: true };
	} catch (e) {
		const bits = Buffer.isBuffer(buffer) && buffer.length >= 30 && buffer.toString('latin1', 0, 2) === 'BM' ? buffer.readUInt16LE(28) : null;
		return {
			largura: bits ? buffer.readInt32LE(18) : null, altura: bits ? Math.abs(buffer.readInt32LE(22)) : null, bytes: buffer ? buffer.length : 0,
			monocromatica: false, problema: e.message,
		};
	}
}

module.exports = { LIMITE_DESCRICAO, LIMITE_BYTES, erro, conferirBmp, lerImagem, normalizar, medidasGravadas };

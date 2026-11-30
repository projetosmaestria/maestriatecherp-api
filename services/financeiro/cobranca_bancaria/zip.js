const zlib = require('zlib');

/*
 * Leitor mínimo de ZIP (arquivos de movimentação do Sicoob vêm em ZIP + Base64): percorre o diretório central e
 * extrai cada arquivo guardado (método 0) ou comprimido com deflate (método 8). Devolve [{ nome, conteudo (Buffer) }].
 */
function ler(buffer) {
	const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
	// Fim do diretório central: assinatura 0x06054b50, procurada de trás para a frente (pode haver comentário)
	let fim = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
		if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
	}
	if (fim < 0) throw new Error('Arquivo ZIP inválido.');
	const total = buf.readUInt16LE(fim + 10);
	let p = buf.readUInt32LE(fim + 16);
	const arquivos = [];
	for (let k = 0; k < total; k++) {
		if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Diretório do ZIP inválido.');
		const metodo = buf.readUInt16LE(p + 10);
		const tamanho = buf.readUInt32LE(p + 20);
		const lenNome = buf.readUInt16LE(p + 28);
		const lenExtra = buf.readUInt16LE(p + 30);
		const lenComent = buf.readUInt16LE(p + 32);
		const local = buf.readUInt32LE(p + 42);
		const nome = buf.slice(p + 46, p + 46 + lenNome).toString('utf8');
		const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
		const dados = buf.slice(inicio, inicio + tamanho);
		if (!nome.endsWith('/')) {
			if (metodo === 0) arquivos.push({ nome, conteudo: dados });
			else if (metodo === 8) arquivos.push({ nome, conteudo: zlib.inflateRawSync(dados) });
			else throw new Error(`Compressão ${metodo} do ZIP não suportada.`);
		}
		p += 46 + lenNome + lenExtra + lenComent;
	}
	return arquivos;
}

module.exports = { ler };

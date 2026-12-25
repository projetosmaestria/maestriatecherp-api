const crypto = require('crypto');
const b = require('../fiscal/dfe/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const { tamanhoMaximo, maxPacote } = require('../vendas/anexos_venda');

/*
 * Arquivo do recibo de entrega do SPED Fiscal e do SPED PIS/COFINS (docs/contador/01_decisoes.md, etapa 5): um por arquivo
 * transmitido, opcional, além do número do recibo. Tabela sped_recibo_arquivo (script_sped_recibo_arquivo.sql).
 */

const TIPOS = {
	SPED_FISCAL: { tabela: 'sped_geracao', entidade: 'SPED Fiscal' },
	SPED_PIS_COFINS: { tabela: 'sped_contrib_geracao', entidade: 'SPED PIS/COFINS' },
};
const MIMES = { pdf: 'application/pdf', rec: 'application/octet-stream', txt: 'text/plain; charset=utf-8', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const LIMITE = 5 * 1024 * 1024;
const TABELA = () => `${bancoEmpresa.banco('principal')}.sped_recibo_arquivo`;
const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE/i.test(e.message);
const mb = (v) => `${(v / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;

class ErroRecibo extends Error {
	constructor(status, mensagem) { super(mensagem); this.status = status; }
}

/** Nome, tamanho e data do arquivo anexado; nulo sem ele (ou no banco sem a tabela). */
async function resumo(tipo, geracao) {
	try {
		const [l] = await b.consultar(`SELECT NOME nome, TAMANHO tamanho, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d %H:%i') data FROM ${TABELA()} WHERE TIPO = :tipo AND GERACAO_ID = :geracao`, { tipo, geracao: Number(geracao) });
		return l ? { nome: l.nome, tamanho: Number(l.tamanho), data: l.data } : null;
	} catch (e) {
		if (semTabela(e)) return null;
		throw e;
	}
}

/** Confere o arquivo enviado: { nome, conteudo (base64 ou data URL) }. */
function lerArquivo(corpo, limite = LIMITE) {
	const nome = String((corpo && corpo.nome) || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
	const extensao = ((nome.match(/\.([a-z0-9]{1,5})$/i) || [])[1] || '').toLowerCase();
	if (!Object.prototype.hasOwnProperty.call(MIMES, extensao)) throw new ErroRecibo(422, 'Escolha o recibo em PDF, .rec, texto ou imagem (JPG ou PNG).');
	const conteudo = Buffer.from(String((corpo && corpo.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64');
	if (!conteudo.length) throw new ErroRecibo(422, 'O arquivo do recibo está vazio.');
	if (conteudo.length > limite) throw new ErroRecibo(422, `O arquivo tem ${mb(conteudo.length)}; o limite é ${mb(limite)}.`);
	if (extensao === 'pdf' && !conteudo.slice(0, 1024).includes('%PDF')) throw new ErroRecibo(422, 'O arquivo não é um PDF válido.');
	return { nome: nome.length > 150 ? `${nome.slice(0, 149 - extensao.length)}.${extensao}` : nome, conteudo };
}

const registrar = (req, tipo, geracao, antes, depois, descricao) => auditoria.registrar(req, {
	...TIPOS[tipo], registroId: geracao, acao: 'A', descricao, rotulos: { recibo_arquivo: 'Arquivo do recibo' },
	antes: { recibo_arquivo: antes ? antes.nome : '' }, depois: { recibo_arquivo: depois ? depois.nome : '' },
});

/** Grava ou troca o arquivo. `transmitida`: só arquivo já transmitido tem recibo. */
async function gravar(req, { tipo, geracao, transmitida, descricao }, corpo) {
	if (!transmitida) throw new ErroRecibo(409, 'Marque o arquivo como transmitido antes de anexar o recibo.');
	const a = lerArquivo(corpo, Math.min(LIMITE, tamanhoMaximo(await maxPacote())));
	const antes = await resumo(tipo, geracao);
	try {
		await b.executar(`INSERT INTO ${TABELA()} (TIPO, GERACAO_ID, NOME, TAMANHO, SHA256, ARQUIVO, USUARIO_ID, DATA_CADASTRO) VALUES (:tipo, :geracao, :nome, :tamanho, :sha, :arquivo, :usuario, NOW())
			ON DUPLICATE KEY UPDATE NOME = VALUES(NOME), TAMANHO = VALUES(TAMANHO), SHA256 = VALUES(SHA256), ARQUIVO = VALUES(ARQUIVO), USUARIO_ID = VALUES(USUARIO_ID), DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
		{ tipo, geracao: Number(geracao), nome: a.nome, tamanho: a.conteudo.length, sha: crypto.createHash('sha256').update(a.conteudo).digest('hex'), arquivo: a.conteudo, usuario: Number(req.userId) || null });
	} catch (e) {
		if (semTabela(e)) throw new ErroRecibo(409, 'O banco de dados ainda não foi atualizado para guardar o arquivo do recibo. Avise o suporte.');
		throw e;
	}
	const depois = await resumo(tipo, geracao);
	await registrar(req, tipo, geracao, antes, depois, `${descricao}: recibo ${antes ? 'trocado' : 'anexado'}`);
	return depois;
}

/** O arquivo: { nome, mime, conteudo }. */
async function abrir(tipo, geracao) {
	let l;
	try {
		[l] = await b.consultar(`SELECT NOME nome, ARQUIVO arquivo FROM ${TABELA()} WHERE TIPO = :tipo AND GERACAO_ID = :geracao`, { tipo, geracao: Number(geracao) });
	} catch (e) { if (!semTabela(e)) throw e; }
	if (!l) throw new ErroRecibo(404, 'Este arquivo não tem o recibo anexado.');
	return { nome: l.nome, mime: MIMES[l.nome.split('.').pop().toLowerCase()] || 'application/octet-stream', conteudo: Buffer.from(l.arquivo) };
}

async function remover(req, { tipo, geracao, descricao }) {
	const antes = await resumo(tipo, geracao);
	if (!antes) throw new ErroRecibo(404, 'Este arquivo não tem o recibo anexado.');
	await b.executar(`DELETE FROM ${TABELA()} WHERE TIPO = :tipo AND GERACAO_ID = :geracao`, { tipo, geracao: Number(geracao) });
	await registrar(req, tipo, geracao, antes, null, `${descricao}: recibo removido`);
}

function enviar(res, a) {
	res.setHeader('Content-Type', a.mime);
	res.setHeader('X-Content-Type-Options', 'nosniff');
	res.setHeader('Content-Disposition', `attachment; filename="${a.nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
	res.send(a.conteudo);
}

module.exports = { resumo, gravar, abrir, remover, enviar, lerArquivo, ErroRecibo, LIMITE };

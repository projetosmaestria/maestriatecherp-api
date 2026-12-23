const fs = require('fs');
const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const fotosProduto = require('../../controllers/compra/produto_fotos');
const fotosCadastro = require('../geral/fotos_cadastro');

/*
 * Imagens da ordem de produção (publico.fotos_producao: PRODUCAO, SEQ, DESCRICAO, EXT 'JPG'/'PDF', FOTO), como a aba
 * Imagens do cadastro de produção do SAX desktop (CadProducao.pas: ListaFotos 1559, gravação 2030).
 *
 * O SAX Web grava sempre no banco (decisão 5 de 22/12/2026): JPG, PNG ou WEBP viram JPG (o desktop lê com TJPEGImage),
 * com a rotação corrigida e até 1600 px; PDF fica como foi enviado. Até 5 MB cada e 10 por ordem. Com o parâmetro "Como
 * gravar as fotos" em arquivo na pasta (GRAVAR_FOTO diferente de 'I'), o desktop trata FOTO como caminho de arquivo e
 * não exibe as incluídas aqui: a tela avisa. Na leitura vale o conteúdo: imagem ou PDF no banco, ou o caminho que o
 * desktop gravou, procurado na pasta de fotos quando a API a enxerga.
 */

const MAXIMO = 10;

class ErroImagem extends Error {
	constructor(status, mensagem) { super(mensagem); this.status = status; }
}

const TABELA = () => `${bancoEmpresa.banco('publico')}.fotos_producao`;
const consultar = (sql, replacements = {}, transaction = null) => dbProducao.query(sql, { replacements, type: QueryTypes.SELECT, ...(transaction ? { transaction } : {}) });
const executar = (sql, replacements = {}, transaction = null) => dbProducao.query(sql, { replacements, ...(transaction ? { transaction } : {}) });

const ehPdf = (b) => Buffer.isBuffer(b) && b.length > 4 && b.slice(0, 5).toString('latin1') === '%PDF-';

/** Conteúdo de FOTO: { tipo: 'imagem' | 'pdf' | 'arquivo' | 'vazia', buffer, mime, nome }. */
function conteudo(valor) {
	if (ehPdf(valor)) return { tipo: 'pdf', mime: 'application/pdf', buffer: valor };
	return fotosProduto.conteudoFoto(valor);
}

const nomeDoCaminho = (n) => String(n || '').split(/[\\/]/).pop();

async function situacao() {
	const cfg = await fotosProduto.configuracao();
	return cfg.modo === 'I'
		? { texto: '', aviso: '' }
		: { texto: '', aviso: 'As imagens incluídas aqui ficam no banco de dados. Com o parâmetro "Como gravar as fotos" em arquivo na pasta (Parâmetros > Parâmetros do sistema), o MaestriaTech desktop não as exibe.' };
}

async function listar(producao, transaction = null) {
	const linhas = await consultar(`SELECT CODIGO codigo, SEQ seq, TRIM(DESCRICAO) descricao, UPPER(TRIM(EXT)) ext, LENGTH(FOTO) tamanho, IF(LENGTH(FOTO) <= 255, FOTO, NULL) curto
		FROM ${TABELA()} WHERE PRODUCAO = :producao ORDER BY SEQ, CODIGO`, { producao }, transaction);
	return linhas.map((l) => {
		const c = fotosProduto.conteudoFoto(l.curto);
		return { codigo: Number(l.codigo), seq: Number(l.seq), descricao: l.descricao || '', tipo: l.ext === 'PDF' ? 'PDF' : 'JPG', tamanho: Number(l.tamanho) || 0, arquivo: c.tipo === 'arquivo' ? nomeDoCaminho(c.nome) : '' };
	});
}

/** Conteúdo de uma imagem da OP, para a tela e o relatório: { buffer, mime } ou ErroImagem 404. */
async function abrir(producao, codigo) {
	const [l] = await consultar(`SELECT FOTO foto FROM ${TABELA()} WHERE CODIGO = :codigo AND PRODUCAO = :producao`, { codigo: Number(codigo) || 0, producao });
	if (!l) throw new ErroImagem(404, 'Imagem não encontrada.');
	const c = conteudo(l.foto);
	if (c.tipo === 'imagem' || c.tipo === 'pdf') return { buffer: c.buffer, mime: c.mime };
	if (c.tipo === 'arquivo') {
		const img = await fotosProduto.lerArquivo(nomeDoCaminho(c.nome));
		if (img) return img;
		throw new ErroImagem(404, `A imagem está numa pasta do MaestriaTech desktop (${nomeDoCaminho(c.nome)}) e o servidor do MaestriaTech não tem acesso a ela.`);
	}
	throw new ErroImagem(404, 'Imagem sem conteúdo.');
}

/** Confere e prepara o arquivo enviado: { ext, buffer }. PDF fica como está; imagem vira JPG. */
async function preparar(original) {
	if (ehPdf(original)) return { ext: 'PDF', buffer: original };
	if (!['image/jpeg', 'image/png', 'image/webp'].includes(fotosProduto.tipoImagem(original))) throw new ErroImagem(422, 'Envie a imagem em JPG ou PNG, ou um PDF.');
	try {
		return { ext: 'JPG', buffer: await fotosCadastro.paraJpeg(original) };
	} catch (e) {
		throw new ErroImagem(422, 'Não foi possível ler a imagem. Envie outro arquivo em JPG, PNG ou PDF.');
	}
}

/** Trava a OP durante a gravação (duas inclusões ao mesmo tempo não repetem a sequência nem passam do máximo). */
async function travarAberta(producao, t) {
	const [op] = await consultar('SELECT SITUACAO situacao FROM producoes WHERE CODIGO = :producao FOR UPDATE', { producao }, t);
	if (!op) throw new ErroImagem(404, `Ordem de produção ${producao} não encontrada.`);
	if (op.situacao === 'E') throw new ErroImagem(409, 'A ordem está encerrada: as imagens não podem ser alteradas (estorne o encerramento antes).');
}

const registrar = (req, producao, antes, depois, rotulos) => auditoria.registrar(req, {
	tabela: 'producoes', entidade: 'Ordem de produção', registroId: producao, acao: 'A', antes, depois, rotulos,
});

async function incluir(req, producao) {
	const { campos, arquivo } = await fotosCadastro.lerFormulario(req, 'foto');
	try {
		if (!arquivo) throw new ErroImagem(422, 'Escolha a imagem.');
		const { descricao, erro } = fotosCadastro.descricaoFoto(fotosCadastro.campo(campos, 'descricao'), arquivo.originalFilename);
		if (erro) throw new ErroImagem(422, erro);
		const { ext, buffer } = await preparar(fs.readFileSync(arquivo.filepath));
		await dbProducao.transaction(async (t) => {
			await travarAberta(producao, t);
			const [r] = await consultar(`SELECT COUNT(*) qtd, COALESCE(MAX(SEQ), 0) + 1 seq FROM ${TABELA()} WHERE PRODUCAO = :producao`, { producao }, t);
			if (Number(r.qtd) >= MAXIMO) throw new ErroImagem(422, `A ordem já tem ${r.qtd} imagens (o máximo é ${MAXIMO}). Remova uma para incluir outra.`);
			const [igual] = await consultar(`SELECT SEQ seq FROM ${TABELA()} WHERE PRODUCAO = :producao AND LENGTH(FOTO) = :tamanho AND FOTO = :foto LIMIT 1`, { producao, tamanho: buffer.length, foto: buffer }, t);
			if (igual) throw new ErroImagem(409, `Este arquivo já está incluído na ordem (item ${String(igual.seq).padStart(3, '0')}).`);
			await executar(`INSERT INTO ${TABELA()} (PRODUCAO, SEQ, DESCRICAO, EXT, FOTO) VALUES (:producao, :seq, :descricao, :ext, :foto)`, { producao, seq: Number(r.seq), descricao, ext, foto: buffer }, t);
		});
		await registrar(req, producao, { imagem: '' }, { imagem: `${descricao} (${ext})` }, { imagem: 'Imagem incluída' });
		return { message: ext === 'PDF' ? 'PDF incluído.' : 'Imagem incluída.', itens: await listar(producao) };
	} finally {
		if (arquivo && arquivo.filepath) fs.unlink(arquivo.filepath, () => {});
	}
}

async function achar(producao, codigo, t) {
	const item = (await listar(producao, t)).find((x) => x.codigo === (Number(codigo) || 0));
	if (!item) throw new ErroImagem(404, 'Imagem não encontrada.');
	return item;
}

async function alterar(req, producao, codigo, digitada) {
	const descricao = String(digitada ?? '').trim();
	if (descricao.length > 50) throw new ErroImagem(422, 'Descrição: até 50 caracteres.');
	let item;
	await dbProducao.transaction(async (t) => {
		await travarAberta(producao, t);
		item = await achar(producao, codigo, t);
		await executar(`UPDATE ${TABELA()} SET DESCRICAO = :descricao WHERE CODIGO = :codigo`, { descricao, codigo: item.codigo }, t);
	});
	await registrar(req, producao, { imagem: item.descricao }, { imagem: descricao }, { imagem: `Imagem ${String(item.seq).padStart(3, '0')}: descrição` });
	return { message: 'Descrição alterada.', itens: await listar(producao) };
}

/** Remove e renumera 1, 2, 3... (o desktop grava a sequência da lista e abre o PDF por ela). */
async function remover(req, producao, codigo) {
	let item;
	await dbProducao.transaction(async (t) => {
		await travarAberta(producao, t);
		item = await achar(producao, codigo, t);
		await executar(`DELETE FROM ${TABELA()} WHERE CODIGO = :codigo`, { codigo: item.codigo }, t);
		const restantes = await listar(producao, t);
		for (const [i, x] of restantes.entries()) if (x.seq !== i + 1) await executar(`UPDATE ${TABELA()} SET SEQ = :seq WHERE CODIGO = :codigo`, { seq: i + 1, codigo: x.codigo }, t);
	});
	await registrar(req, producao, { imagem: `${item.descricao || `Imagem ${item.seq}`} (${item.tipo})` }, { imagem: '' }, { imagem: 'Imagem removida' });
	return { message: item.tipo === 'PDF' ? 'PDF removido.' : 'Imagem removida.', itens: await listar(producao) };
}

/** Imagens para o PDF da ordem: as JPG reduzidas em base64; o PDF anexado (ou a imagem sem acesso) vai só com o nome. */
async function paraRelatorio(producao) {
	const itens = await listar(producao);
	const saida = [];
	for (const x of itens) {
		const item = { seq: x.seq, descricao: x.descricao, tipo: x.tipo, imagem: null };
		if (x.tipo !== 'PDF') {
			try {
				const { buffer, mime } = await abrir(producao, x.codigo);
				if (/^image\//.test(mime)) {
					const jpg = await require('sharp')(buffer, { failOn: 'none' }).rotate().resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
					item.imagem = `data:image/jpeg;base64,${jpg.toString('base64')}`;
				}
			} catch (e) {
				if (!(e instanceof ErroImagem)) console.error(`Relatório da OP ${producao}: imagem ${x.codigo}:`, e.message);
			}
		}
		saida.push(item);
	}
	return saida;
}

/** Exclusão das OPs: apaga as imagens delas na transação de quem chama (a tabela não tem cascata). */
const excluirDasOrdens = (ids, transaction) => executar(`DELETE FROM ${TABELA()} WHERE PRODUCAO IN (:ids)`, { ids }, transaction);

module.exports = { MAXIMO, ErroImagem, conteudo, preparar, situacao, listar, abrir, incluir, alterar, remover, paraRelatorio, excluirDasOrdens };

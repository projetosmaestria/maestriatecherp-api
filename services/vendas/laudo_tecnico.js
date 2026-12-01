const fs = require('fs');
const path = require('path');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const fotosProduto = require('../../controllers/compra/produto_fotos');
const { caminhoDentro } = require('./padronizado/fotos');

/*
 * Laudo técnico da ordem de serviço (laudo_orca) e as fotos do laudo (fotos_laudo), como o SAX desktop
 * (VENDAS/LaudoTecnico.pas, "Laudo técnico" no menu da consulta de OS):
 *
 *   laudo_orca   um laudo por registro (CODIGO = código da OS, único com FILIAL): técnico (cad_vend), data, hora e
 *                descrição (blob em latin1, NOT NULL). O desktop apaga e insere de novo ao gravar; aqui o laudo é
 *                alterado no lugar (o ID fica o mesmo) ou incluído quando não existe.
 *   fotos_laudo  LAUDO = código da OS, SEQ único por laudo (1, 2, 3...), DESCRICAO até 50 caracteres e FOTO conforme o
 *                parâmetro GRAVAR_FOTO, com as mesmas regras das fotos do produto (controllers/compra/produto_fotos.js):
 *                'I' a imagem fica no banco (o desktop mostra só JPG); 'C' o arquivo vai para a pasta de fotos do
 *                desktop (parametros.FOTOS) e FOTO guarda o caminho relativo a ela. O desktop guarda o caminho do
 *                arquivo escolhido (ex.: "FOTOS\1.JPG"); o SAX Web grava os seus como LAUDO-<OS>-<seq>.<ext> e só
 *                renomeia ou apaga os que têm esse nome. Sem acesso à pasta, a foto vai para o banco, com o aviso na tela.
 *
 * As fotos entram na hora (não esperam o "Gravar" do laudo) e exigem o laudo gravado antes.
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { replacements, transaction });

const DESCRICAO_FOTO_MAX = 50;
const EXTENSOES = { 'image/jpeg': '.jpg', 'image/png': '.png' };
const MIME_EXTENSAO = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.bmp': 'image/bmp', '.webp': 'image/webp' };

class ErroLaudo extends Error {
	constructor(status, mensagem) {
		super(mensagem);
		this.status = status;
	}
}
const erro = (status, mensagem) => new ErroLaudo(status, mensagem);

const nomeArquivo = (os, seq, extensao) => `LAUDO-${Number(os)}-${String(Number(seq)).padStart(3, '0')}${extensao}`;
const doSaxWeb = (nome, os) => new RegExp(`^LAUDO-${Number(os)}-\\d+\\.[A-Za-z0-9]{2,5}$`).test(String(nome || ''));
const limpo = (t) => String(t ?? '').replace(/\0/g, '').trim();

/** Laudo gravado do registro (ou null). */
async function ler(os, transaction = null) {
	const [l] = await consultar(`
		SELECT l.ID id, l.CODIGO os, l.FILIAL filial, l.TECNICO_LAUDO tecnico, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) tecnico_nome,
		       IF(l.DATA_LAUDO > '1900-01-01', DATE_FORMAT(l.DATA_LAUDO, '%Y-%m-%d'), NULL) data, TIME_FORMAT(l.HORA_LAUDO, '%H:%i') hora,
		       CONVERT(l.DESCR_LAUDO USING latin1) descricao
		  FROM ${PRI()}.laudo_orca l LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = l.TECNICO_LAUDO AND l.TECNICO_LAUDO > 0
		 WHERE l.CODIGO = :os ORDER BY l.ID LIMIT 1`, { os: Number(os) || 0 }, transaction);
	if (!l) return null;
	return { ...l, tecnico: Number(l.tecnico) || null, tecnico_nome: l.tecnico_nome || '', descricao: limpo(l.descricao) };
}

/** Fotos do laudo, sem o conteúdo. */
async function fotos(os, transaction = null) {
	const linhas = await consultar(`
		SELECT CODIGO codigo, SEQ seq, TRIM(DESCRICAO) descricao, IF(LENGTH(FOTO) <= 255, FOTO, NULL) curto, LENGTH(FOTO) tamanho
		  FROM ${PRI()}.fotos_laudo WHERE LAUDO = :os ORDER BY SEQ, CODIGO`, { os: Number(os) || 0 }, transaction);
	return linhas.map((l) => {
		const c = fotosProduto.conteudoFoto(l.curto);
		return { codigo: Number(l.codigo), seq: Number(l.seq), descricao: l.descricao || '', arquivo: c.tipo === 'arquivo' ? c.nome : '', no_banco: c.tipo !== 'arquivo' && Number(l.tamanho) > 0 };
	});
}

/** Onde as fotos ficam e o aviso quando o desktop não vai enxergá-las (o mesmo texto das fotos do produto). */
async function situacaoFotos() {
	return fotosProduto.situacao(await fotosProduto.configuracao());
}

/** Técnico válido (cad_vend) ou erro 422. */
async function tecnicoValido(codigo, transaction) {
	const [v] = codigo ? await consultar(`SELECT CODIGO c, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo }, transaction) : [];
	if (!v) throw erro(422, 'Escolha o técnico do laudo.');
	return v;
}

/**
 * Grava o laudo { tecnico, data, hora, descricao } do registro r (codigo, filial). Devolve { antes, depois }.
 * paraLatin1: troca os caracteres fora do latin1 (travessão, aspas curvas...) antes de gravar os bytes do blob.
 */
async function gravar(r, dados, paraLatin1) {
	const tecnico = Number(dados.tecnico) || 0;
	const data = String(dados.data || '').slice(0, 10);
	const hora = String(dados.hora || '').slice(0, 5);
	const descricao = String(dados.descricao ?? '').replace(/\r\n?/g, '\n');
	const problemas = [];
	if (!tecnico) problemas.push('Escolha o técnico do laudo.');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(Date.parse(data))) problemas.push('Informe a data do laudo.');
	if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) problemas.push('Informe a hora do laudo (hh:mm).');
	if (descricao.length > 60000) problemas.push('A descrição do laudo é grande demais (até 60.000 caracteres).');
	if (problemas.length) { const e = erro(422, problemas.join(' ')); e.erros = problemas; throw e; }

	return db_principal.transaction(async (t) => {
		const v = await tecnicoValido(tecnico, t);
		const antes = await ler(r.codigo, t);
		const valores = { os: r.codigo, filial: Number(r.filial) || 0, tecnico, data, hora: `${hora}:00`, // DESCR_LAUDO é blob: grava os bytes em latin1, como o desktop (a leitura converte com USING latin1)
		descricao: Buffer.from(paraLatin1(descricao), 'latin1') };
		if (antes) {
			await executar(`UPDATE ${PRI()}.laudo_orca SET TECNICO_LAUDO = :tecnico, DATA_LAUDO = :data, HORA_LAUDO = :hora, DESCR_LAUDO = :descricao WHERE ID = :id`,
				{ ...valores, id: antes.id }, t);
		} else {
			await executar(`INSERT INTO ${PRI()}.laudo_orca (CODIGO, FILIAL, TECNICO_LAUDO, DATA_LAUDO, HORA_LAUDO, DESCR_LAUDO) VALUES (:os, :filial, :tecnico, :data, :hora, :descricao)`, valores, t);
		}
		const depois = await ler(r.codigo, t);
		return { antes, depois: { ...depois, tecnico_nome: depois.tecnico_nome || v.nome } };
	});
}

/** Imagem de uma foto do laudo da OS: do banco ou do arquivo na pasta. null quando não há imagem. */
async function imagem(os, id) {
	const [f] = await consultar(`SELECT FOTO foto FROM ${PRI()}.fotos_laudo WHERE CODIGO = :id AND LAUDO = :os`, { id: Number(id) || 0, os: Number(os) || 0 });
	if (!f) return null;
	const c = fotosProduto.conteudoFoto(f.foto);
	if (c.tipo === 'imagem') return { buffer: c.buffer, mime: c.mime };
	if (c.tipo !== 'arquivo') return null;
	const cfg = await fotosProduto.configuracao();
	const alvo = cfg.acessivel ? caminhoDentro(cfg.pasta, c.nome) : null;
	if (!alvo) return null;
	try {
		const buffer = fs.readFileSync(alvo);
		const mime = fotosProduto.tipoImagem(buffer) || MIME_EXTENSAO[path.extname(alvo).toLowerCase()];
		return mime ? { buffer, mime } : null;
	} catch (e) {
		return null;
	}
}

async function exigirLaudo(t, os) {
	// Trava o laudo enquanto mexe nas fotos (sequência única)
	const [l] = await consultar(`SELECT ID id FROM ${PRI()}.laudo_orca WHERE CODIGO = :os ORDER BY ID LIMIT 1 FOR UPDATE`, { os }, t);
	if (!l) throw erro(409, 'Grave o laudo antes de incluir fotos.');
	return l;
}

/** Renumera as fotos (1, 2, 3...) na ordem pedida; os arquivos com o nome do SAX Web acompanham a sequência. */
async function renumerar(t, os, ordem) {
	const cfg = await fotosProduto.configuracao(t);
	await executar(`UPDATE ${PRI()}.fotos_laudo SET SEQ = SEQ + 100000 WHERE LAUDO = :os`, { os }, t);
	for (const [i, id] of ordem.entries()) await executar(`UPDATE ${PRI()}.fotos_laudo SET SEQ = :seq WHERE CODIGO = :id AND LAUDO = :os`, { seq: i + 1, id, os }, t);
	if (!cfg.acessivel) return;
	for (const f of await fotos(os, t)) {
		if (!doSaxWeb(f.arquivo, os)) continue;
		const novo = nomeArquivo(os, f.seq, path.extname(f.arquivo));
		const de = caminhoDentro(cfg.pasta, f.arquivo);
		const para = caminhoDentro(cfg.pasta, novo);
		if (novo === f.arquivo || !de || !para || !fs.existsSync(de)) continue;
		const temporario = `${para}.renomeando-${process.pid}-${Date.now()}`;
		fs.renameSync(de, temporario);
		fs.renameSync(temporario, para);
		await executar(`UPDATE ${PRI()}.fotos_laudo SET FOTO = :nome WHERE CODIGO = :id`, { nome: novo, id: f.codigo }, t);
	}
}

/** Inclui uma foto no laudo da OS. { buffer, nome } (nome do arquivo enviado vira a descrição). Devolve { foto, lista }. */
async function enviarFoto(os, { buffer, nome = '' }) {
	const cfg = await fotosProduto.configuracao();
	const mime = fotosProduto.tipoImagem(buffer);
	if (!mime) throw erro(422, 'O arquivo não é uma imagem JPG ou PNG.');
	if (!fotosProduto.formatosAceitos(cfg).includes(mime)) throw erro(422, fotosProduto.recusaFormato(cfg));
	let gravado = '';
	try {
		return await db_principal.transaction(async (t) => {
			await exigirLaudo(t, os);
			const [{ seq }] = await consultar(`SELECT COALESCE(MAX(SEQ), 0) + 1 seq FROM ${PRI()}.fotos_laudo WHERE LAUDO = :os`, { os }, t);
			let valor = buffer;
			if (cfg.modo === 'C' && cfg.acessivel) {
				gravado = nomeArquivo(os, seq, EXTENSOES[mime] || '.jpg');
				fs.writeFileSync(caminhoDentro(cfg.pasta, gravado), buffer);
				valor = gravado;
			}
			const descricao = String(nome || 'FOTO').replace(/\.[^.]+$/, '').trim().slice(0, DESCRICAO_FOTO_MAX) || 'FOTO';
			await executar(`INSERT INTO ${PRI()}.fotos_laudo (LAUDO, SEQ, DESCRICAO, FOTO) VALUES (:os, :seq, :descricao, :foto)`, { os, seq: Number(seq), descricao, foto: valor }, t);
			const lista = await fotos(os, t);
			return { foto: lista.find((f) => f.seq === Number(seq)), lista };
		});
	} catch (e) {
		// Gravação desfeita: o arquivo copiado para a pasta não fica solto
		if (gravado && cfg.acessivel) fs.unlink(caminhoDentro(cfg.pasta, gravado), () => {});
		throw e;
	}
}

/** Descrição de uma foto. Devolve { antes, depois, lista }. */
async function alterarFoto(os, id, descricaoNova) {
	const descricao = String(descricaoNova ?? '').trim();
	if (!descricao) throw erro(422, 'Escreva a descrição da foto.');
	if (descricao.length > DESCRICAO_FOTO_MAX) throw erro(422, `A descrição da foto deve ter até ${DESCRICAO_FOTO_MAX} caracteres.`);
	return db_principal.transaction(async (t) => {
		await exigirLaudo(t, os);
		const antes = (await fotos(os, t)).find((f) => f.codigo === Number(id));
		if (!antes) throw erro(404, 'Foto não encontrada.');
		await executar(`UPDATE ${PRI()}.fotos_laudo SET DESCRICAO = :descricao WHERE CODIGO = :id`, { descricao, id: antes.codigo }, t);
		const lista = await fotos(os, t);
		return { antes, depois: lista.find((f) => f.codigo === antes.codigo), lista };
	});
}

/** Nova ordem das fotos (códigos; as que faltarem vão para o fim). Devolve { lista }. */
async function ordenarFotos(os, ordemPedida) {
	return db_principal.transaction(async (t) => {
		await exigirLaudo(t, os);
		const atuais = await fotos(os, t);
		const ordem = (Array.isArray(ordemPedida) ? ordemPedida : []).map(Number).filter((id, i, a) => a.indexOf(id) === i && atuais.some((f) => f.codigo === id));
		atuais.forEach((f) => { if (!ordem.includes(f.codigo)) ordem.push(f.codigo); });
		await renumerar(t, os, ordem);
		return { lista: await fotos(os, t) };
	});
}

/** Remove uma foto (o arquivo do SAX Web também sai) e renumera as demais. Devolve { foto, lista }. */
async function removerFoto(os, id) {
	let arquivoRemovido = '';
	const r = await db_principal.transaction(async (t) => {
		await exigirLaudo(t, os);
		const atuais = await fotos(os, t);
		const foto = atuais.find((f) => f.codigo === Number(id));
		if (!foto) throw erro(404, 'Foto não encontrada.');
		await executar(`DELETE FROM ${PRI()}.fotos_laudo WHERE CODIGO = :id`, { id: foto.codigo }, t);
		if (doSaxWeb(foto.arquivo, os)) arquivoRemovido = foto.arquivo;
		await renumerar(t, os, atuais.filter((f) => f.codigo !== foto.codigo).map((f) => f.codigo));
		return { foto, lista: await fotos(os, t) };
	});
	if (arquivoRemovido) {
		fotosProduto.configuracao().then((cfg) => {
			const alvo = cfg.acessivel ? caminhoDentro(cfg.pasta, arquivoRemovido) : null;
			if (alvo) fs.unlink(alvo, () => {});
		}).catch(() => {});
	}
	return r;
}

module.exports = {
	ErroLaudo, ler, fotos, situacaoFotos, gravar, imagem, enviarFoto, alterarFoto, ordenarFotos, removerFoto, nomeArquivo, doSaxWeb, DESCRICAO_FOTO_MAX,
};

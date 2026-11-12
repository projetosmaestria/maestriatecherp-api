const fs = require('fs');
const path = require('path');
const b = require('../../financeiro/baixa/banco');
const fotosProduto = require('../../../controllers/compra/produto_fotos');
const regras = require('./regras');
const { PUB } = require('./catalogo');

/*
 * Fotos do padronizado (fotos_padronizados), com as mesmas regras de gravação das fotos do produto
 * (controllers/compra/produto_fotos.js, parâmetro GRAVAR_FOTO):
 *   'I' a imagem fica no banco (o desktop mostra só JPG);
 *   'C' o arquivo vai para a pasta de fotos do desktop e FOTO guarda o caminho relativo a ela. O desktop guarda o
 *       caminho do arquivo escolhido (pode ter subpasta: "FOTO INTEGRAÇÃO\LANTERNA1.JPG"); o SAX Web grava os seus como
 *       PADRONIZADO-<código>-<seq>.<ext> e só renomeia ou apaga os que têm esse nome. Sem acesso à pasta, a foto vai para
 *       o banco (o SAX Web mostra; o desktop no modo 'C' não), com o aviso na tela.
 * Cada foto tem descrição e as marcas "enviar para" Xkey Marketplace (PLUG4MARKET), API SAX e Wapstore.
 * As gravações de foto entram na hora (não esperam o Salvar do cadastro), como as fotos do produto no SAX Web.
 */

const nomeArquivo = (codigo, seq, extensao) => `PADRONIZADO-${Number(codigo)}-${String(Number(seq)).padStart(3, '0')}${extensao}`;
const doSaxWeb = (nome, codigo) => new RegExp(`^PADRONIZADO-${Number(codigo)}-\\d+\\.[A-Za-z0-9]{2,5}$`).test(String(nome || ''));
const EXTENSOES = { 'image/jpeg': '.jpg', 'image/png': '.png' };
const MIME_EXTENSAO = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.bmp': 'image/bmp', '.webp': 'image/webp' };

/** Caminho do arquivo dentro da pasta de fotos (aceita subpasta; nada fora da pasta). null quando inválido. */
function caminhoDentro(pasta, relativo) {
	const partes = String(relativo || '').split(/[\\/]+/).filter((p) => p && p !== '.');
	if (!partes.length || partes.includes('..')) return null;
	const alvo = path.resolve(pasta, ...partes);
	const rel = path.relative(path.resolve(pasta), alvo);
	return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? alvo : null;
}

const sn = (v) => (v === 'S' ? 'S' : 'N');
const linha = (l) => {
	const c = fotosProduto.conteudoFoto(l.curto);
	return {
		codigo: Number(l.codigo), seq: Number(l.seq), descricao: l.descricao || '', plug4market: sn(l.plug4market), api_sax: sn(l.api_sax), wapstore: sn(l.wapstore),
		arquivo: c.tipo === 'arquivo' ? c.nome : '', no_banco: c.tipo !== 'arquivo',
	};
};

async function listar(codigo, t = null) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, SEQ AS seq, DESCRICAO AS descricao, PLUG4MARKET AS plug4market, API_SAX AS api_sax, WAPSTORE AS wapstore,
			IF(LENGTH(FOTO) <= 255, FOTO, NULL) AS curto
		FROM ${PUB()}.fotos_padronizados WHERE PADRONIZADO = :codigo ORDER BY SEQ, CODIGO`, { codigo: Number(codigo) || 0 }, t);
	return linhas.map(linha);
}

/** Onde as fotos ficam e o aviso quando o desktop não vai enxergá-las (o mesmo texto das fotos do produto). */
async function situacao() {
	return fotosProduto.situacao(await fotosProduto.configuracao());
}

/** Imagem de uma foto: do banco ou do arquivo na pasta. null quando não há imagem. */
async function arquivo(id) {
	const [f] = await b.consultar(`SELECT FOTO AS foto FROM ${PUB()}.fotos_padronizados WHERE CODIGO = :id`, { id: Number(id) || 0 });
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

async function exigirPadronizado(t, codigo) {
	const [p] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao FROM ${PUB()}.cad_padr WHERE CODIGO = :codigo AND PROD_SERV = 'P' FOR UPDATE`, { codigo: Number(codigo) || 0 }, t);
	if (!p) throw regras.erro(404, 'Padronizado não encontrado.');
	return p;
}

/** Renumera as fotos (1, 2, 3...) na ordem pedida; os arquivos com o nome do SAX Web acompanham a sequência. */
async function renumerar(t, codigo, ordem) {
	const cfg = await fotosProduto.configuracao(t);
	await b.executar(`UPDATE ${PUB()}.fotos_padronizados SET SEQ = SEQ + 100000 WHERE PADRONIZADO = :codigo`, { codigo }, t);
	for (const [i, id] of ordem.entries()) await b.executar(`UPDATE ${PUB()}.fotos_padronizados SET SEQ = :seq WHERE CODIGO = :id AND PADRONIZADO = :codigo`, { seq: i + 1, id, codigo }, t);
	if (!cfg.acessivel) return;
	for (const f of await listar(codigo, t)) {
		if (!doSaxWeb(f.arquivo, codigo)) continue;
		const novo = nomeArquivo(codigo, f.seq, path.extname(f.arquivo));
		const de = caminhoDentro(cfg.pasta, f.arquivo);
		const para = caminhoDentro(cfg.pasta, novo);
		if (novo === f.arquivo || !de || !para || !fs.existsSync(de)) continue;
		const temporario = `${para}.renomeando-${process.pid}-${Date.now()}`;
		fs.renameSync(de, temporario);
		fs.renameSync(temporario, para);
		await b.executar(`UPDATE ${PUB()}.fotos_padronizados SET FOTO = :nome WHERE CODIGO = :id`, { nome: novo, id: f.codigo }, t);
	}
}

/** Inclui uma foto. { buffer, nome } (nome do arquivo enviado, vira a descrição). Devolve { padronizado, foto, lista }. */
async function enviar(codigo, { buffer, nome = '' }) {
	const cfg = await fotosProduto.configuracao();
	const mime = fotosProduto.tipoImagem(buffer);
	if (!mime) throw regras.erro(422, 'O arquivo não é uma imagem JPG ou PNG.');
	if (!fotosProduto.formatosAceitos(cfg).includes(mime)) throw regras.erro(422, fotosProduto.recusaFormato(cfg));
	let gravado = '';
	try {
		return await b.emTransacao(null, async (t) => {
			const p = await exigirPadronizado(t, codigo);
			const [{ seq }] = await b.consultar(`SELECT COALESCE(MAX(SEQ), 0) + 1 AS seq FROM ${PUB()}.fotos_padronizados WHERE PADRONIZADO = :codigo`, { codigo: p.codigo }, t);
			let valor = buffer;
			if (cfg.modo === 'C' && cfg.acessivel) {
				gravado = nomeArquivo(p.codigo, seq, EXTENSOES[mime] || '.jpg');
				fs.writeFileSync(caminhoDentro(cfg.pasta, gravado), buffer);
				valor = gravado;
			}
			const descricao = String(nome || 'FOTO').replace(/\.[^.]+$/, '').slice(0, 100);
			const id = await b.inserir(`INSERT INTO ${PUB()}.fotos_padronizados (PADRONIZADO, SEQ, DESCRICAO, FOTO, PLUG4MARKET, API_SAX, WAPSTORE)
				VALUES (:codigo, :seq, :descricao, :foto, 'N', 'N', 'N')`, { codigo: p.codigo, seq, descricao, foto: valor }, t);
			return { padronizado: p, foto: { codigo: Number(id), seq, descricao }, lista: await listar(p.codigo, t) };
		});
	} catch (erro) {
		// Gravação desfeita: o arquivo copiado para a pasta não fica solto
		if (gravado && cfg.acessivel) fs.unlink(caminhoDentro(cfg.pasta, gravado), () => {});
		throw erro;
	}
}

/** Descrição e marcas "enviar para" de uma foto. Devolve { padronizado, antes, lista }. */
async function alterar(codigo, id, dados) {
	return b.emTransacao(null, async (t) => {
		const p = await exigirPadronizado(t, codigo);
		const antes = (await listar(p.codigo, t)).find((f) => f.codigo === Number(id));
		if (!antes) throw regras.erro(404, 'Foto não encontrada.');
		const descricao = dados.descricao === undefined ? antes.descricao : String(dados.descricao || '').trim().slice(0, 100);
		const marca = (campo) => (dados[campo] === undefined ? antes[campo] : regras.sn(dados[campo]));
		await b.executar(`UPDATE ${PUB()}.fotos_padronizados SET DESCRICAO = :descricao, PLUG4MARKET = :plug4market, API_SAX = :api_sax, WAPSTORE = :wapstore WHERE CODIGO = :id`,
			{ descricao, plug4market: marca('plug4market'), api_sax: marca('api_sax'), wapstore: marca('wapstore'), id: antes.codigo }, t);
		return { padronizado: p, antes, lista: await listar(p.codigo, t) };
	});
}

/** Nova ordem das fotos (códigos; as que faltarem vão para o fim). Devolve { padronizado, lista }. */
async function ordenar(codigo, ordemPedida) {
	return b.emTransacao(null, async (t) => {
		const p = await exigirPadronizado(t, codigo);
		const atuais = await listar(p.codigo, t);
		const ordem = (Array.isArray(ordemPedida) ? ordemPedida : []).map(Number).filter((id) => atuais.some((f) => f.codigo === id));
		atuais.forEach((f) => { if (!ordem.includes(f.codigo)) ordem.push(f.codigo); });
		await renumerar(t, p.codigo, ordem);
		return { padronizado: p, lista: await listar(p.codigo, t) };
	});
}

/** Remove uma foto (o arquivo do SAX Web também sai) e renumera as demais. Devolve { padronizado, foto, lista }. */
async function remover(codigo, id) {
	let arquivoRemovido = '';
	const r = await b.emTransacao(null, async (t) => {
		const p = await exigirPadronizado(t, codigo);
		const atuais = await listar(p.codigo, t);
		const foto = atuais.find((f) => f.codigo === Number(id));
		if (!foto) throw regras.erro(404, 'Foto não encontrada.');
		await b.executar(`DELETE FROM ${PUB()}.fotos_padronizados WHERE CODIGO = :id`, { id: foto.codigo }, t);
		if (doSaxWeb(foto.arquivo, p.codigo)) arquivoRemovido = foto.arquivo;
		await renumerar(t, p.codigo, atuais.filter((f) => f.codigo !== foto.codigo).map((f) => f.codigo));
		return { padronizado: p, foto, lista: await listar(p.codigo, t) };
	});
	apagarArquivos([arquivoRemovido]);
	return r;
}

/** Exclusão do padronizado: apaga as fotos e devolve os arquivos do SAX Web para apagar depois do commit. */
async function removerTodas(t, codigo) {
	const atuais = await listar(codigo, t);
	await b.executar(`DELETE FROM ${PUB()}.fotos_padronizados WHERE PADRONIZADO = :codigo`, { codigo }, t);
	return atuais.filter((f) => doSaxWeb(f.arquivo, codigo)).map((f) => f.arquivo);
}

function apagarArquivos(nomes) {
	const lista = (nomes || []).filter(Boolean);
	if (!lista.length) return;
	fotosProduto.configuracao().then((cfg) => {
		if (!cfg.acessivel) return;
		for (const nome of lista) {
			const alvo = caminhoDentro(cfg.pasta, nome);
			if (alvo) fs.unlink(alvo, () => {});
		}
	}).catch(() => {});
}

module.exports = { listar, situacao, arquivo, enviar, alterar, ordenar, remover, removerTodas, apagarArquivos, caminhoDentro, nomeArquivo };

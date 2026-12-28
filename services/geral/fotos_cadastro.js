const fs = require('fs');
const path = require('path');
const { QueryTypes } = require('sequelize');
// Banco, fotos de produto e miniaturas carregados só no uso: as regras sem banco (nomes, descrição) servem aos testes
const sobDemanda = (caminho) => new Proxy({}, {
	get: (_, k) => {
		const modulo = require(caminho);
		const valor = modulo[k];
		return typeof valor === 'function' ? valor.bind(modulo) : valor;
	},
});
const publico = sobDemanda('../../databases/sq_publico');
const fotosProduto = sobDemanda('../../controllers/compra/produto_fotos');
const miniatura = sobDemanda('../compras/produto_miniatura');

/*
 * Fotos de um cadastro gravadas como o SAX desktop grava (uma tabela por cadastro, no banco público):
 *   - fotos_clie  (CLIENTE, SEQ, DESCRICAO, FOTO) — aba Fotos de _Shared/CADCLIENTES.pas;
 *   - fotos_marca (MARCA, SEQ, DESCRICAO, FOTO)   — aba Fotos de _Shared/CADPRODMARCAS.pas;
 *   - fotos_grupo (GRUPO, SEQ, DESCRICAO, FOTO)   — aba Fotos de _Shared/CadProdGrupos.pas.
 * Mesmas regras em todos: JPG, PNG ou WEBP até 5 MB, convertida para JPG (o desktop lê com TJPEGImage), rotação
 * corrigida e no máximo 1600 px; parâmetro GRAVAR_FOTO como nas fotos de produto (controllers/compra/produto_fotos.js):
 * 'I' no banco, 'C' arquivo na pasta de fotos quando a API a enxerga (senão fica no banco, com aviso na tela);
 * a mesma foto não entra duas vezes no mesmo registro (409); ao remover, a sequência é renumerada 1, 2, 3...
 * (como o Renumerar do desktop); miniatura pelo ?largura= (services/compras/produto_miniatura.js).
 *
 * criar({ tabela, coluna, prefixo, noRegistro, log }) devolve os tratadores; quem chama confere a permissão e
 * o acesso ao registro e passa o código (dono) e a função de auditoria. Regras sem banco testadas em
 * test/geral/fotos_cadastro.test.js.
 */

const TAMANHO_MAXIMO = 5 * 1024 * 1024;

const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, transaction });

const limparNome = (t) => String(t || '').replace(/[\\/:*?"<>|\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim();

/** Nome do arquivo das fotos gravadas pelo SAX Web na pasta de fotos (modo 'C'): <prefixo>-<código>-<marca>.jpg. */
function nomeArquivo(prefixo, dono, marca = Date.now()) {
	return `${prefixo}-${Number(dono)}-${marca}.jpg`;
}
/** Só as fotos com o nome dado pelo SAX Web são apagadas da pasta (as do desktop podem ser usadas por outro cadastro). */
function arquivoDoDono(prefixo, nome, dono) {
	return new RegExp(`^${prefixo}-${Number(dono)}-\\d+\\.jpg$`).test(String(nome || ''));
}

/** Descrição da foto: a digitada ou o nome do arquivo sem a extensão; { descricao, erro }. */
function descricaoFoto(digitada, nomeOriginal) {
	const texto = String(digitada ?? '').trim();
	if (texto.length > 50) return { descricao: '', erro: 'Descrição: até 50 caracteres.' };
	return { descricao: (texto || limparNome(String(nomeOriginal || 'Foto').replace(/\.[^.]+$/, ''))).slice(0, 50), erro: '' };
}

/** Onde as fotos ficam, para o aviso da tela (parâmetro GRAVAR_FOTO). */
function situacao(cfg) {
	if (cfg.modo === 'I') return { modo: 'I', texto: 'As fotos ficam gravadas no banco de dados, como no MaestriaTech desktop (convertidas para JPG, o formato que o desktop exibe).', aviso: '' };
	if (cfg.acessivel) return { modo: 'C', texto: 'As fotos são copiadas para a pasta de fotos do MaestriaTech desktop, como ele faz.', aviso: '' };
	return {
		modo: 'C', texto: '',
		aviso: 'Com as fotos gravadas como arquivo na pasta (Parâmetros > Parâmetros do sistema > Como gravar as fotos), o servidor do MaestriaTech não tem acesso à pasta de fotos: as fotos incluídas aqui ficam no banco de dados e o MaestriaTech desktop não as exibe. Para o desktop exibir, inclua a foto pelo MaestriaTech desktop ou peça ao suporte para dar acesso à pasta ao servidor do MaestriaTech.',
	};
}

/** Lê o multipart (um arquivo + campos) com o limite de tamanho; { campos, arquivo } ou lança { status, message }. */
function lerFormulario(req, nomeCampo) {
	return new Promise((resolve, reject) => {
		const formidable = require('formidable');
		const form = new formidable.IncomingForm({ maxFileSize: TAMANHO_MAXIMO, maxFiles: 1 });
		form.parse(req, (erro, campos, arquivos) => {
			if (erro) return reject({ status: 422, message: 'O arquivo deve ter até 5 MB.' });
			const arquivo = arquivos && (arquivos[nomeCampo] || Object.values(arquivos)[0]);
			resolve({ campos: campos || {}, arquivo: Array.isArray(arquivo) ? arquivo[0] : arquivo });
		});
	});
}
const campo = (campos, nome) => {
	const v = campos[nome];
	return String(Array.isArray(v) ? v[0] : (v ?? '')).trim();
};

/** Converte para JPG (o desktop lê as fotos com TJPEGImage), corrige a rotação e limita a 1600 px. */
async function paraJpeg(buffer) {
	const sharp = require('sharp');
	return sharp(buffer).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
}

const tratador = (res, log, onde) => (erro) => {
	if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
	console.error(`[${log}] ${onde}:`, erro);
	res.status(500).json({ message: `Erro ao ${onde}. Nada foi gravado.` });
};

/**
 * tabela/coluna: tabela das fotos e coluna do código do registro; prefixo: nome dos arquivos na pasta de fotos;
 * noRegistro: texto do 409 ("no cliente", "na marca"); log: prefixo das mensagens no console.
 */
function criar({ tabela, coluna, prefixo, noRegistro, log }) {
	async function listar(dono, transaction) {
		const linhas = await consultar(`SELECT CODIGO codigo, SEQ seq, DESCRICAO descricao, LENGTH(FOTO) tamanho, IF(LENGTH(FOTO) <= 255, FOTO, NULL) curto
			FROM ${tabela} WHERE ${coluna} = :dono ORDER BY SEQ`, { dono }, transaction);
		return linhas.map(({ curto, ...f }) => {
			const c = fotosProduto.conteudoFoto(curto);
			return { codigo: f.codigo, seq: f.seq, descricao: f.descricao || '', tamanho: Number(f.tamanho) || 0, arquivo: c.tipo === 'arquivo' ? c.nome : '' };
		});
	}

	/** Renumera 1, 2, 3... na ordem atual (o desktop regrava a sequência; único por registro + SEQ). */
	async function renumerar(dono, transaction) {
		const linhas = await consultar(`SELECT CODIGO codigo FROM ${tabela} WHERE ${coluna} = :dono ORDER BY SEQ`, { dono }, transaction);
		await executar(`UPDATE ${tabela} SET SEQ = SEQ + 100000 WHERE ${coluna} = :dono`, { dono }, transaction);
		for (const [i, l] of linhas.entries()) await executar(`UPDATE ${tabela} SET SEQ = :seq WHERE CODIGO = :codigo`, { seq: i + 1, codigo: l.codigo }, transaction);
	}

	/** Apaga da pasta os arquivos gravados pelo SAX Web (os do desktop ficam). */
	async function apagarArquivos(dono, nomes) {
		const nossos = nomes.filter((n) => n && arquivoDoDono(prefixo, n, dono));
		if (!nossos.length) return;
		const cfg = await fotosProduto.configuracao();
		if (cfg.acessivel) nossos.forEach((n) => fs.unlink(path.join(cfg.pasta, path.basename(n)), () => {}));
	}

	async function lista(res, dono) {
		try {
			res.json({ itens: await listar(dono), situacao: situacao(await fotosProduto.configuracao()) });
		} catch (e) { tratador(res, log, 'listar as fotos')(e); }
	}

	async function imagem(req, res, dono) {
		try {
			const [f] = await consultar(`SELECT FOTO foto FROM ${tabela} WHERE CODIGO = :id AND ${coluna} = :dono`, { id: Number(req.params.foto) || 0, dono });
			if (!f) return res.status(404).json({ message: 'Foto não encontrada.' });
			const c = fotosProduto.conteudoFoto(f.foto);
			let img = null;
			if (c.tipo === 'imagem') img = { buffer: c.buffer, mime: c.mime };
			else if (c.tipo === 'arquivo') img = await fotosProduto.lerArquivo(c.nome);
			if (!img) {
				return res.status(404).json({ message: c.tipo === 'arquivo' ? `A foto está na pasta de fotos do MaestriaTech desktop (${c.nome}) e o servidor do MaestriaTech não tem acesso a ela.` : 'Foto sem imagem.' });
			}
			return await miniatura.responder(req, res, img);
		} catch (e) { tratador(res, log, 'abrir a foto')(e); }
	}

	/** registrar(antes, depois, rotulos): auditoria no registro dono (não desfaz a gravação se falhar). */
	async function incluir(req, res, dono, registrar) {
		let arquivoGravado = '';
		let cfg = null;
		let temporario = null;
		try {
			const { campos, arquivo } = await lerFormulario(req, 'foto');
			temporario = arquivo;
			if (!arquivo) return res.status(422).json({ message: 'Escolha a foto.' });
			const original = fs.readFileSync(arquivo.filepath);
			if (!['image/jpeg', 'image/png', 'image/webp'].includes(fotosProduto.tipoImagem(original))) {
				return res.status(422).json({ message: 'Envie a foto em JPG, PNG ou WEBP.' });
			}
			const { descricao, erro } = descricaoFoto(campo(campos, 'descricao'), arquivo.originalFilename);
			if (erro) return res.status(422).json({ message: erro });
			let jpeg;
			try { jpeg = await paraJpeg(original); } catch (e) { return res.status(422).json({ message: 'Não foi possível ler a imagem. Envie outra foto em JPG, PNG ou WEBP.' }); }

			cfg = await fotosProduto.configuracao();
			// Mesma foto já incluída (o desktop confere a imagem na lista)
			if (!(cfg.modo === 'C' && cfg.acessivel)) {
				const [repetida] = await consultar(`SELECT SEQ seq FROM ${tabela} WHERE ${coluna} = :dono AND FOTO = :foto LIMIT 1`, { dono, foto: jpeg });
				if (repetida) return res.status(409).json({ message: `Esta foto já está incluída ${noRegistro} (item ${String(repetida.seq).padStart(3, '0')}).` });
			}
			let valor = jpeg;
			if (cfg.modo === 'C' && cfg.acessivel) {
				arquivoGravado = nomeArquivo(prefixo, dono);
				fs.writeFileSync(path.join(cfg.pasta, arquivoGravado), jpeg);
				valor = arquivoGravado;
			}
			await publico.transaction(async (t) => {
				const [{ seq }] = await consultar(`SELECT COALESCE(MAX(SEQ), 0) + 1 seq FROM ${tabela} WHERE ${coluna} = :dono FOR UPDATE`, { dono }, t);
				await executar(`INSERT INTO ${tabela} (${coluna}, SEQ, DESCRICAO, FOTO) VALUES (:dono, :seq, :descricao, :foto)`, { dono, seq, descricao, foto: valor }, t);
			});
			arquivoGravado = '';
			await registrar({ foto_incluida: '' }, { foto_incluida: descricao }, { foto_incluida: 'Foto incluída' });
			res.status(201).json({ message: 'Foto incluída.', itens: await listar(dono) });
		} catch (e) {
			if (arquivoGravado && cfg) fs.unlink(path.join(cfg.pasta, arquivoGravado), () => {});
			tratador(res, log, 'incluir a foto')(e);
		} finally {
			if (temporario && temporario.filepath) fs.unlink(temporario.filepath, () => {});
		}
	}

	async function alterar(req, res, dono, registrar) {
		try {
			const id = Number(req.params.foto) || 0;
			const [f] = await consultar(`SELECT DESCRICAO descricao, SEQ seq FROM ${tabela} WHERE CODIGO = :id AND ${coluna} = :dono`, { id, dono });
			if (!f) return res.status(404).json({ message: 'Foto não encontrada.' });
			const descricao = String((req.body && req.body.descricao) ?? '').trim();
			if (descricao.length > 50) return res.status(422).json({ message: 'Descrição: até 50 caracteres.' });
			await executar(`UPDATE ${tabela} SET DESCRICAO = :descricao WHERE CODIGO = :id`, { descricao, id });
			const rotulo = `Foto ${String(f.seq).padStart(3, '0')}: descrição`;
			await registrar({ foto_descricao: f.descricao }, { foto_descricao: descricao }, { foto_descricao: rotulo });
			res.json({ message: 'Descrição da foto alterada.', itens: await listar(dono) });
		} catch (e) { tratador(res, log, 'alterar a foto')(e); }
	}

	async function remover(req, res, dono, registrar) {
		try {
			const id = Number(req.params.foto) || 0;
			const foto = (await listar(dono)).find((f) => f.codigo === id);
			if (!foto) return res.status(404).json({ message: 'Foto não encontrada.' });
			await publico.transaction(async (t) => {
				await executar(`DELETE FROM ${tabela} WHERE CODIGO = :id AND ${coluna} = :dono`, { id, dono }, t);
				await renumerar(dono, t);
			});
			// Arquivo gravado pelo SAX Web na pasta de fotos sai junto; os do desktop ficam (podem ser usados em outro lugar)
			await apagarArquivos(dono, [foto.arquivo]);
			await registrar({ foto_removida: foto.descricao || `Foto ${foto.seq}` }, { foto_removida: '' }, { foto_removida: 'Foto removida' });
			res.json({ message: 'Foto removida.', itens: await listar(dono) });
		} catch (e) { tratador(res, log, 'remover a foto')(e); }
	}

	/**
	 * Exclusão do registro dono: apaga as fotos dele na transação de quem chama (a tabela de fotos não tem cascata).
	 * Devolve a função que apaga da pasta os arquivos do SAX Web, para chamar depois do commit.
	 */
	async function removerDoRegistro(dono, transaction) {
		const fotos = await listar(dono, transaction);
		if (fotos.length) await executar(`DELETE FROM ${tabela} WHERE ${coluna} = :dono`, { dono }, transaction);
		return () => apagarArquivos(dono, fotos.map((f) => f.arquivo)).catch(() => {});
	}

	return { listar, renumerar, lista, imagem, incluir, alterar, remover, removerDoRegistro };
}

module.exports = { TAMANHO_MAXIMO, criar, paraJpeg, nomeArquivo, arquivoDoDono, descricaoFoto, situacao, lerFormulario, campo, limparNome };

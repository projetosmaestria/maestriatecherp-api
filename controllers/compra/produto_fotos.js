const fs = require('fs');
const path = require('path');
const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Fotos do produto (fotos_prod) gravadas como o SAX desktop grava, conforme os parâmetros do sistema
 * (CadProdutos.pas: ListaFotos 3537-3603 lê; a gravação 6485-6555; Renumerar 2092-2110; exclusão do item 11702-11730):
 *
 *   GRAVAR_FOTO = 'I'  a imagem fica no banco (fotos_prod.FOTO). O desktop lê com TJPEGImage: só JPG aparece no desktop.
 *                      Com SALVAR_COPIA_IMAGEM_EM_DISCO = 'S' grava também uma cópia na pasta das fotos:
 *                      <produto>.JPG (a 1ª) e <produto>(1).JPG, <produto>(2).JPG... (as seguintes).
 *   outro valor ('C')  a imagem é copiada para a pasta das fotos com o nome <produto>-<seq com 3 dígitos><extensão>
 *                      (ex.: 4698-001.jpg) e fotos_prod.FOTO guarda só esse nome; o desktop abre parametros.FOTOS + nome.
 *
 * A pasta das fotos do desktop (parametros.FOTOS) costuma ser um caminho do Windows ("C:/XKEY-SAX/IMAGENSPRODUTOS/" ou
 * "\\servidor\fotos\"): a API só grava nela quando a enxerga. Pasta usada pela API, nesta ordem:
 *   1. CAMINHO_FOTOS do .env (EMPRESA_<PREFIXO>_CAMINHO_FOTOS por empresa): a mesma pasta montada no servidor da API;
 *   2. parametros.FOTOS, quando esse caminho existe no servidor da API (API instalada no mesmo servidor do desktop).
 * Sem pasta acessível: no modo 'C' a foto é gravada no banco (o SAX Web continua mostrando, mas o desktop nesse modo
 * não a encontra — limitação avisada na tela) e no modo 'I' a cópia em disco não é feita.
 *
 * Na leitura vale o conteúdo: imagem no banco é servida direto; nome de arquivo é lido na pasta (qualquer modo).
 */

const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

const EXTENSOES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp' };
const MIME_EXTENSAO = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };

/** Tipo da imagem pelos primeiros bytes (JPEG, PNG, GIF ou WebP); null quando não é imagem. */
function tipoImagem(buffer) {
	if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
	if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
	if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
	if (buffer.slice(0, 3).toString('latin1') === 'GIF') return 'image/gif';
	if (buffer.slice(0, 4).toString('latin1') === 'RIFF' && buffer.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
	return null;
}

/** Texto do parâmetro FOTOS (blob latin1, às vezes com \0 no fim). */
function textoParametro(valor) {
	if (valor === null || valor === undefined) return '';
	const t = Buffer.isBuffer(valor) ? valor.toString('latin1') : String(valor);
	return t.replace(/\0/g, '').trim();
}

/** Nome do arquivo no modo 'C', como o desktop: 4698-001.jpg. */
function nomeArquivo(produto, seq, extensao) {
	return `${Number(produto)}-${String(Number(seq)).padStart(3, '0')}${extensao}`;
}

/** Nome da cópia em disco do modo 'I', como o desktop: 4698.JPG, 4698(1).JPG, 4698(2).JPG... */
function nomeCopia(produto, seq) {
	return Number(seq) <= 1 ? `${Number(produto)}.JPG` : `${Number(produto)}(${Number(seq) - 1}).JPG`;
}

/** O arquivo segue o nome que o próprio cadastro dá (<produto>-<seq>.<ext>)? Só esses são renomeados ou apagados. */
function arquivoDoProduto(nome, produto) {
	return new RegExp(`^${Number(produto)}-\\d+\\.[A-Za-z0-9]{2,5}$`).test(String(nome || ''));
}

/** Conteúdo de fotos_prod.FOTO: imagem (Buffer + tipo) ou nome de arquivo do modo 'C'. */
function conteudoFoto(valor) {
	if (valor === null || valor === undefined) return { tipo: 'vazia' };
	const buffer = Buffer.isBuffer(valor) ? valor : Buffer.from(String(valor), 'latin1');
	const mime = tipoImagem(buffer);
	if (mime) return { tipo: 'imagem', mime, buffer };
	const nome = buffer.toString('latin1').replace(/\0/g, '').trim();
	// Nome de arquivo: curto, sem quebra de linha
	if (nome && nome.length <= 255 && !/[\r\n]/.test(nome)) return { tipo: 'arquivo', nome };
	return { tipo: 'vazia' };
}

/** Pasta que a API enxerga (CAMINHO_FOTOS ou parametros.FOTOS existente), ou '' quando nenhuma. */
function resolverPasta(fotosParametro) {
	const configurada = bancoEmpresa.config('CAMINHO_FOTOS');
	const candidatos = [];
	if (configurada) candidatos.push(path.resolve(path.dirname(require.main ? require.main.filename : process.cwd()), configurada));
	const doParametro = textoParametro(fotosParametro);
	if (doParametro && (path.isAbsolute(doParametro) || path.win32.isAbsolute(doParametro))) candidatos.push(doParametro);
	for (const pasta of candidatos) {
		try {
			if (fs.statSync(pasta).isDirectory()) return pasta;
		} catch (e) { /* pasta inexistente ou sem acesso */ }
	}
	return '';
}

/**
 * Configuração das fotos pelos parâmetros do sistema: { modo: 'I'|'C', copia, pastaDesktop, pasta (a da API ou ''), acessivel }.
 */
async function configuracao(transaction) {
	const PRI = `${bancoEmpresa.prefixo()}_principal`;
	let linha = null;
	try {
		[linha] = await consultar(`SELECT GRAVAR_FOTO g, FOTOS f, SALVAR_COPIA_IMAGEM_EM_DISCO c FROM ${PRI}.parametros LIMIT 1`, {}, transaction);
	} catch (e) {
		[linha] = await consultar(`SELECT GRAVAR_FOTO g, FOTOS f FROM ${PRI}.parametros LIMIT 1`, {}, transaction).catch(() => [null]);
	}
	const modo = String((linha && linha.g) || 'C').trim().toUpperCase() === 'I' ? 'I' : 'C';
	const pasta = resolverPasta(linha && linha.f);
	return {
		modo,
		copia: modo === 'I' && String((linha && linha.c) || 'N').toUpperCase() === 'S',
		pastaDesktop: textoParametro(linha && linha.f),
		pasta,
		acessivel: !!pasta,
	};
}

/** Formatos que o desktop abre em cada modo: no banco ele lê só JPG; na pasta, JPG e PNG (filtro do OpenPictureDialog1). */
function formatosAceitos(cfg) {
	return cfg.modo === 'I' ? ['image/jpeg'] : ['image/jpeg', 'image/png'];
}

/** Mensagem do 422 quando o formato não é lido pelo desktop no modo atual. */
function recusaFormato(cfg) {
	return cfg.modo === 'I'
		? 'Envie a foto em JPG: com as fotos gravadas no banco de dados (Parâmetros > Parâmetros do sistema > Como gravar as fotos dos produtos), o MaestriaTech desktop só exibe fotos JPG.'
		: 'Envie a foto em JPG ou PNG: são os formatos que o MaestriaTech desktop abre na pasta de fotos.';
}

/** Situação para a tela: onde a foto fica e o aviso quando o desktop não vai enxergá-la. */
function situacao(cfg) {
	const formatos = cfg.modo === 'I' ? 'JPG' : 'JPG ou PNG';
	if (cfg.modo === 'I') {
		return {
			modo: 'I', acessivel: cfg.acessivel, formatos, accept: 'image/jpeg',
			texto: `As fotos ficam gravadas no banco de dados, como no MaestriaTech desktop${cfg.copia ? (cfg.acessivel ? ', com uma cópia na pasta de fotos' : '') : ''}.`,
			aviso: cfg.copia && !cfg.acessivel ? 'O parâmetro "Salvar também uma cópia da foto na pasta" está ligado, mas o servidor do MaestriaTech não tem acesso à pasta de fotos: a cópia em disco só é feita quando a foto é gravada pelo MaestriaTech desktop.' : '',
		};
	}
	return {
		modo: 'C', acessivel: cfg.acessivel, formatos, accept: 'image/jpeg,image/png',
		texto: cfg.acessivel ? 'As fotos são copiadas para a pasta de fotos do MaestriaTech desktop, como ele faz.' : '',
		aviso: cfg.acessivel ? '' : 'Com as fotos gravadas como arquivo na pasta (Parâmetros > Parâmetros do sistema > Como gravar as fotos dos produtos), o servidor do MaestriaTech não tem acesso à pasta de fotos: as fotos incluídas aqui ficam gravadas no banco de dados e o MaestriaTech desktop não as exibe. Para o desktop exibir, inclua a foto pelo MaestriaTech desktop ou peça ao suporte para dar acesso à pasta ao servidor do MaestriaTech.',
	};
}

function caminhoSeguro(pasta, nome) {
	return path.join(pasta, path.basename(String(nome || '')));
}

/** Lê o arquivo de uma foto do modo 'C'; null quando não há pasta acessível ou o arquivo não existe. */
async function lerArquivo(nome, transaction) {
	const cfg = await configuracao(transaction);
	if (!cfg.acessivel || !nome) return null;
	try {
		const buffer = fs.readFileSync(caminhoSeguro(cfg.pasta, nome));
		const mime = tipoImagem(buffer) || MIME_EXTENSAO[path.extname(nome).toLowerCase()];
		return mime ? { buffer, mime } : null;
	} catch (e) {
		return null;
	}
}

/**
 * Valor de fotos_prod.FOTO para uma foto nova: no modo 'C' com pasta acessível grava o arquivo e devolve o nome;
 * senão devolve a própria imagem. { valor, arquivo, noBanco }.
 */
function gravarNova(cfg, { produto, seq, buffer, mime }) {
	if (cfg.modo === 'C' && cfg.acessivel) {
		const nome = nomeArquivo(produto, seq, EXTENSOES[mime] || '.jpg');
		fs.writeFileSync(caminhoSeguro(cfg.pasta, nome), buffer);
		return { valor: nome, arquivo: nome, noBanco: false };
	}
	return { valor: buffer, arquivo: '', noBanco: true };
}

/**
 * Renomeia os arquivos do modo 'C' para a sequência nova (como o Renumerar do desktop), em duas etapas para não
 * colidir. linhas: [{ codigo, seq (nova), foto (conteúdo atual) }]. Devolve [{ codigo, nome }] dos que mudaram.
 */
function renomearArquivos(cfg, produto, linhas) {
	if (!cfg.acessivel) return [];
	const mudancas = [];
	for (const l of linhas) {
		const c = conteudoFoto(l.foto);
		if (c.tipo !== 'arquivo' || !arquivoDoProduto(c.nome, produto)) continue;
		const novo = nomeArquivo(produto, l.seq, path.extname(c.nome));
		if (novo === c.nome || !fs.existsSync(caminhoSeguro(cfg.pasta, c.nome))) continue;
		mudancas.push({ codigo: l.codigo, de: c.nome, para: novo, temp: `${c.nome}.renomeando-${process.pid}-${Date.now()}` });
	}
	for (const m of mudancas) fs.renameSync(caminhoSeguro(cfg.pasta, m.de), caminhoSeguro(cfg.pasta, m.temp));
	for (const m of mudancas) fs.renameSync(caminhoSeguro(cfg.pasta, m.temp), caminhoSeguro(cfg.pasta, m.para));
	return mudancas.map((m) => ({ codigo: m.codigo, nome: m.para }));
}

/** Apaga o arquivo de uma foto removida (o desktop apaga ao excluir o item); só o que segue o nome do cadastro. */
function apagarArquivo(cfg, produto, foto) {
	const c = conteudoFoto(foto);
	if (!cfg.acessivel || c.tipo !== 'arquivo' || !arquivoDoProduto(c.nome, produto)) return false;
	try {
		fs.unlinkSync(caminhoSeguro(cfg.pasta, c.nome));
		return true;
	} catch (e) {
		return false;
	}
}

/**
 * Modo 'I' com SALVAR_COPIA_IMAGEM_EM_DISCO = 'S': grava a cópia de cada foto (na ordem atual) na pasta, como o desktop
 * ao gravar o produto. As cópias antigas que sobrarem ficam (o desktop também não as apaga). Falha só é registrada no log.
 */
async function gravarCopias(produto, transaction) {
	const cfg = await configuracao(transaction);
	if (!cfg.copia || !cfg.acessivel) return 0;
	const linhas = await consultar('SELECT SEQ seq, FOTO foto FROM fotos_prod WHERE PRODUTO = :produto ORDER BY SEQ', { produto }, transaction);
	let gravadas = 0;
	for (const l of linhas) {
		const c = conteudoFoto(l.foto);
		if (c.tipo !== 'imagem') continue;
		try {
			fs.writeFileSync(caminhoSeguro(cfg.pasta, nomeCopia(produto, l.seq)), c.buffer);
			gravadas++;
		} catch (erro) {
			console.error('[fotos] cópia em disco:', erro.message);
		}
	}
	return gravadas;
}

module.exports = {
	tipoImagem, conteudoFoto, configuracao, formatosAceitos, recusaFormato, situacao, lerArquivo, gravarNova, renomearArquivos,
	apagarArquivo, gravarCopias, nomeArquivo, nomeCopia, arquivoDoProduto, resolverPasta, textoParametro,
};

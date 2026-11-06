const fs = require('fs/promises');
const path = require('path');

/*
 * Álbuns da ordem de produção no disco do servidor da API:
 *
 *   <PRODUCAO_DIR>/<código do cliente>/<número da OS (cad_orca.CODIGO)>/<código da OP (producoes.CODIGO)>/<álbum>/<arquivos>
 *   ex.: /producao/6386/126663/282697/001/IMG_0001.jpg   (a pasta "PDF" não é álbum)
 *
 * - PRODUCAO_DIR vem do .env (padrão /producao; vazio desliga a função). Com várias empresas, o .env já aponta para a
 *   pasta certa: a estrutura acima começa depois dela.
 * - Álbum = subpasta da OP, menos "PDF" (qualquer caixa) e as ocultas. Arquivo = imagem JPG, JPEG ou PNG no primeiro
 *   nível do álbum (sem ocultos).
 * - O caminho é montado só com números (cliente, OS e OP) e conferido com realpath: nada fora da pasta da OP é lido.
 * - Os nomes de álbum e de arquivo que a tela envia nunca viram caminho: só valem se estiverem na listagem do disco.
 */

const EXTENSOES = new Set(['.jpg', '.jpeg', '.png']);
const ESPERA_MS = 20000; // o disco é de rede: não deixa a requisição presa
const comparar = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' }).compare;

class ErroAlbum extends Error {
	constructor(mensagem, status = 422) {
		super(mensagem);
		this.status = status;
	}
}

function raiz() {
	const valor = process.env.PRODUCAO_DIR === undefined ? '/producao' : String(process.env.PRODUCAO_DIR).trim();
	return valor.replace(/[\\/]+$/, '');
}

const inteiro = (v) => {
	const n = Number(v);
	return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
const oculto = (nome) => nome.startsWith('.');
const ehPdf = (nome) => nome.toUpperCase() === 'PDF';
const ehImagem = (nome) => EXTENSOES.has(path.extname(nome).toLowerCase());

function dentro(base, alvo) {
	const relativo = path.relative(base, alvo);
	return relativo !== '' && !relativo.startsWith('..') && !path.isAbsolute(relativo);
}

function comTempo(promessa) {
	let relogio;
	const limite = new Promise((_, rejeitar) => {
		relogio = setTimeout(() => rejeitar(new ErroAlbum('A pasta de produção demorou demais para responder. Tente de novo.', 504)), ESPERA_MS);
	});
	return Promise.race([promessa, limite]).finally(() => clearTimeout(relogio));
}

function traduzir(erro) {
	if (erro instanceof ErroAlbum) return erro;
	if (erro && (erro.code === 'EACCES' || erro.code === 'EPERM')) return new ErroAlbum('Sem permissão para ler a pasta de produção no servidor.', 503);
	return new ErroAlbum('Não foi possível ler a pasta de produção no servidor.', 503);
}

/** Pastas candidatas da OP: uma por OS de origem (cliente + OS), só com números válidos. */
function pastasDaOp(opId, pedidos) {
	const base = raiz();
	const vistas = new Set();
	const pastas = [];
	for (const p of pedidos || []) {
		const cliente = inteiro(p.cliente);
		const os = inteiro(p.pedido);
		if (!cliente || !os || !inteiro(opId)) continue;
		const pasta = path.join(base, String(cliente), String(os), String(inteiro(opId)));
		if (!vistas.has(pasta)) {
			vistas.add(pasta);
			pastas.push(pasta);
		}
	}
	return pastas;
}

async function listarPasta(pasta) {
	let baseReal;
	try {
		baseReal = await fs.realpath(pasta);
	} catch (erro) {
		if (erro && (erro.code === 'ENOENT' || erro.code === 'ENOTDIR')) return null;
		throw erro;
	}
	const entradas = await fs.readdir(baseReal, { withFileTypes: true });
	const albuns = [];
	for (const entrada of entradas) {
		if (!entrada.isDirectory() || oculto(entrada.name) || ehPdf(entrada.name)) continue;
		const pastaAlbum = path.join(baseReal, entrada.name);
		const albumReal = await fs.realpath(pastaAlbum);
		if (!dentro(baseReal, albumReal)) continue;
		const arquivos = (await fs.readdir(albumReal, { withFileTypes: true }))
			.filter((a) => a.isFile() && !oculto(a.name) && ehImagem(a.name))
			.map((a) => a.name)
			.sort(comparar);
		albuns.push({ nome: entrada.name, arquivos });
	}
	return albuns;
}

/**
 * Lista os álbuns da OP.
 * Devolve { configurada, existe, albuns: [{ nome, arquivos: [] }], total_arquivos }.
 * `existe` é falso quando nenhuma pasta da OP foi achada no disco.
 */
async function listar(opId, pedidos) {
	if (!raiz()) return { configurada: false, existe: false, albuns: [], total_arquivos: 0 };
	try {
		const listas = await comTempo(Promise.all(pastasDaOp(opId, pedidos).map(listarPasta)));
		const achadas = listas.filter((l) => l !== null);
		const porNome = new Map();
		for (const lista of achadas) {
			for (const album of lista) {
				const atual = porNome.get(album.nome) || { nome: album.nome, arquivos: [] };
				for (const arquivo of album.arquivos) if (!atual.arquivos.includes(arquivo)) atual.arquivos.push(arquivo);
				atual.arquivos.sort(comparar);
				porNome.set(album.nome, atual);
			}
		}
		const albuns = [...porNome.values()].sort((a, b) => comparar(a.nome, b.nome));
		return { configurada: true, existe: achadas.length > 0, albuns, total_arquivos: albuns.reduce((s, a) => s + a.arquivos.length, 0) };
	} catch (erro) {
		throw traduzir(erro);
	}
}

const MODOS = ['albuns', 'album', 'arquivos_album', 'arquivos_todos'];

/**
 * Etiquetas a imprimir a partir da listagem do disco:
 *   albuns          uma por álbum, de todos os álbuns
 *   album           uma só, do álbum informado
 *   arquivos_album  uma por arquivo do álbum informado
 *   arquivos_todos  uma por arquivo de todos os álbuns
 * Devolve [{ album, arquivo? }]. Sem limite de quantidade: é o que existe na pasta.
 */
function itens(listagem, modo, album) {
	if (!listagem.configurada) throw new ErroAlbum('A pasta de produção não está configurada no servidor (PRODUCAO_DIR no .env da API).');
	if (!listagem.existe) throw new ErroAlbum('A pasta desta ordem de produção não foi encontrada no servidor.', 404);
	if (!MODOS.includes(modo)) throw new ErroAlbum('Tipo de impressão por álbum inválido.');

	let escolhidos = listagem.albuns;
	if (modo === 'album' || modo === 'arquivos_album') {
		const nome = String(album === undefined || album === null ? '' : album);
		const achado = listagem.albuns.find((a) => a.nome === nome);
		if (!achado) throw new ErroAlbum(`O álbum "${nome.slice(0, 60)}" não existe nesta ordem de produção.`, 404);
		escolhidos = [achado];
	}
	if (!escolhidos.length) throw new ErroAlbum('Esta ordem de produção não tem álbuns.', 404);

	const lista = [];
	for (const a of escolhidos) {
		if (modo === 'albuns' || modo === 'album') lista.push({ album: a.nome });
		else for (const arquivo of a.arquivos) lista.push({ album: a.nome, arquivo });
	}
	if (!lista.length) {
		throw new ErroAlbum(modo === 'arquivos_album' ? `O álbum "${escolhidos[0].nome}" não tem arquivos JPG ou PNG.` : 'Os álbuns desta ordem de produção não têm arquivos JPG ou PNG.', 404);
	}
	return lista;
}

module.exports = { ErroAlbum, MODOS, raiz, pastasDaOp, listar, itens, ehImagem };

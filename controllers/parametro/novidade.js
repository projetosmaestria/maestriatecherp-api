const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const novidade = require('../../services/geral/novidade');
const filtros = require('./novidade_filtros');

/*
 * Parâmetros e Configurações > Novidades (tabelas novidade, novidade_imagem e novidade_visualizacao, banco público;
 * regras em services/geral/novidade.js).
 *
 * Cadastro (listagem, leitura, inclusão, alteração e exclusão): só supervisor e acesso restrito.
 * Modal (GET /novidade/pendentes, POST /novidade/vistas e os prints): qualquer usuário logado, sempre com o
 * "já visto" dele mesmo (req.userId).
 */

const LOG = {
	tabela: 'novidade',
	entidade: 'Novidade',
	rotulos: {
		titulo: 'Título', descricao: 'Descrição', link_wiki: 'Link da wiki', modulo: 'Módulo',
		data_inicio: 'Início', data_fim: 'Fim', ativo: 'Situação', imagens: 'Prints',
	},
};

const ORDENACOES = {
	codigo: 'n.ID', titulo: 'n.TITULO', modulo: 'n.MODULO', data_inicio: 'n.DATA_INICIO', data_fim: 'n.DATA_FIM',
	origem: 'n.ORIGEM', ativo: 'n.ATIVO', situacao: 'situacao', qtd_vistos: 'qtd_vistos', qtd_imagens: 'qtd_imagens',
};

/** Supervisor ou acesso restrito; senão responde 403. */
function barrarSemSupervisor(req, res, acao) {
	if (helper.ehSupervisor(req.supervisor) || req.restrito) return false;
	res.status(403).json({ message: `Somente um supervisor (ou o acesso restrito) pode ${acao} novidades.<br><br><small>Parâmetros e Configurações &gt; Novidades</small>` });
	return true;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof novidade.ErroNovidade) {
		return res.status(novidade.STATUS_DO_ERRO[erro.tipo] || 400).json({ message: erro.message, ...(erro.erros ? { erros: erro.erros } : {}) });
	}
	console.error(`Erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const codigoDe = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const escapar = (v) => publico.escape(v);

/** GET /novidade/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => {
	if (barrarSemSupervisor(req, res, 'consultar')) return;
	filtros.catalogo(req, res);
};

/** GET /novidade — listagem (texto, ativo, origem, situacao, modulo, avancado, colunas, ordem, offset, limit, somente_total). */
module.exports.index = async function (req, res) {
	if (barrarSemSupervisor(req, res, 'consultar')) return;
	try {
		const q = req.query;
		const where = [];
		const texto = String(q.texto || '').trim();
		if (texto) {
			const like = escapar(`%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
			const busca = [`n.TITULO LIKE ${like}`, `n.DESCRICAO LIKE ${like}`];
			if (/^\d{1,9}$/.test(texto)) busca.push(`n.ID = ${Number(texto)}`);
			where.push(`(${busca.join(' OR ')})`);
		}
		if (['S', 'N'].includes(q.ativo)) where.push(`n.ATIVO = ${escapar(q.ativo)}`);
		if (['M', 'X'].includes(q.origem)) where.push(`n.ORIGEM = ${escapar(q.origem)}`);
		if (['V', 'F', 'E', 'I'].includes(q.situacao)) where.push(`${novidade.sqlSituacao(novidade.hoje())} = ${escapar(q.situacao)}`);
		if (q.modulo !== undefined && q.modulo !== '' && /^\d{1,4}$/.test(String(q.modulo))) where.push(`n.MODULO = ${Number(q.modulo)}`);

		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
				if (compilado.sql) where.push(`(${sqlComValores(compilado, escapar)})`);
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}

		// Colunas escolhidas na grid que não vêm na listagem (devolvidas como col_<chave>)
		const catalogo = filtros.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];

		let ordem = 'n.DATA_INICIO DESC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}`;
			else if (pedida && extras.includes(pedida.campo)) ordem = `\`col_${pedida.campo}\` ${direcao}`;
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const resultado = await novidade.listar({
			where, ordem, extras: extras.map((c) => [catalogo[c].sql, `col_${c}`]),
			offset: parseInt(q.offset, 10) || 0, limit: Number.isFinite(limit) ? limit : 100, somenteTotal: q.somente_total === '1',
		});
		res.json(resultado);
	} catch (erro) {
		responderErro(res, erro, 'listar as novidades');
	}
};

/** GET /novidade/:id — a novidade com os prints (sem o binário). */
module.exports.read = async function (req, res) {
	if (barrarSemSupervisor(req, res, 'consultar')) return;
	try {
		const n = await novidade.detalhar(codigoDe(req.params.id));
		if (!n) return res.status(404).json({ message: 'Novidade não encontrada.' });
		res.json(n);
	} catch (erro) {
		responderErro(res, erro, 'ler a novidade');
	}
};

/** POST /novidade — { titulo, descricao, link_wiki, modulo, data_inicio, data_fim, ativo, imagens: [{ nome, conteudo }] }. */
module.exports.create = async function (req, res) {
	if (barrarSemSupervisor(req, res, 'cadastrar')) return;
	try {
		const { depois } = await novidade.gravar(req.body || {}, { usuario: req.userId });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'I', depois: novidade.paraLog(depois), descricao: depois.titulo });
		res.status(201).json(depois);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a novidade');
	}
};

/** PUT /novidade/:id — os mesmos campos; imagens = lista final na ordem ([{ id }] mantém, [{ nome, conteudo }] inclui). */
module.exports.update = async function (req, res) {
	if (barrarSemSupervisor(req, res, 'alterar')) return;
	try {
		const codigo = codigoDe(req.params.id);
		if (!codigo) return res.status(404).json({ message: 'Novidade não encontrada.' });
		const { antes, depois } = await novidade.gravar(req.body || {}, { codigo, usuario: req.userId });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: novidade.paraLog(antes), depois: novidade.paraLog(depois), descricao: depois.titulo });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a novidade');
	}
};

/** DELETE /novidade/:ids — um ou vários códigos separados por vírgula (tudo ou nada). */
module.exports.delete = async function (req, res) {
	if (barrarSemSupervisor(req, res, 'excluir')) return;
	try {
		const codigos = [...new Set(String(req.params.id).split(',').map(codigoDe).filter((c) => c > 0))];
		if (!codigos.length) return res.status(404).json({ message: 'Novidade(s) não encontrada(s).' });
		const excluidas = await novidade.excluir(codigos);
		for (const n of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: n.codigo, acao: 'E', antes: novidade.paraLog(n), descricao: n.titulo });
		}
		res.json({ message: `${excluidas.length} novidade(s) removida(s).` });
	} catch (erro) {
		responderErro(res, erro, 'excluir as novidades');
	}
};

/** GET /novidade/pendentes?modulo= — novidades no ar que o usuário ainda não viu no módulo (modal). */
module.exports.pendentes = async function (req, res) {
	try {
		const modulo = /^\d{1,4}$/.test(String(req.query.modulo ?? '')) ? Number(req.query.modulo) : 0;
		res.json({ data: await novidade.pendentes(req.userId, modulo) });
	} catch (erro) {
		// O modal nunca atrapalha a tela: sem as tabelas ou com erro, não há novidades
		console.error('Erro ao consultar as novidades do usuário:', erro.message || erro);
		res.json({ data: [] });
	}
};

/** POST /novidade/vistas — { codigos: [..] }: o usuário já viu (o modal não as mostra mais). */
module.exports.vistas = async function (req, res) {
	try {
		const corpo = req.body || {};
		const lista = Array.isArray(corpo.codigos) ? corpo.codigos : [];
		const marcadas = await novidade.marcarVistas(req.userId, lista.map(codigoDe));
		res.json({ marcadas });
	} catch (erro) {
		responderErro(res, erro, 'marcar as novidades como vistas');
	}
};

/** GET /novidade/:id/imagem/:imagem — o print (binário), para o modal e o cadastro. */
module.exports.imagem = async function (req, res) {
	try {
		const img = await novidade.imagem(codigoDe(req.params.id), Number(req.params.imagem) || 0);
		if (!img) return res.status(404).json({ message: 'Print não encontrado.' });
		res.set('Cache-Control', 'private, max-age=86400');
		res.set('X-Content-Type-Options', 'nosniff');
		res.set('Content-Disposition', `inline; filename="${encodeURIComponent(img.nome || 'print')}"`);
		res.type(img.tipo).send(img.conteudo);
	} catch (erro) {
		responderErro(res, erro, 'abrir o print da novidade');
	}
};

const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const visibilidade = require('../../utils/visibilidade_producao');
const servico = require('../../services/ppcp/imagens_producao');
const caracteristicas = require('../../services/ppcp/caracteristicas_producao');
const { mensagem } = require('../../middlewares/permissao_ppcp');

/*
 * Imagens (publico.fotos_producao) e características (producao.carac_prod) da ordem de produção, nas OPs que o usuário
 * vê (empresas liberadas e, sem 400.12, só as dele). As imagens gravam na hora; as características, com a ordem.
 *   GET    /ordens_producao/:id/caracteristicas   424.01
 *   GET    /ordens_producao/:id/imagens           424.01  relação, sem o conteúdo
 *   GET    /ordens_producao/:id/imagens/:foto     424.01  conteúdo (JPG ou PDF), só com o token
 *   POST   /ordens_producao/:id/imagens           424.03 ou, na ordem que o próprio usuário acabou de criar, 424.02
 *   PUT    /ordens_producao/:id/imagens/:foto     424.03  descrição
 *   DELETE /ordens_producao/:id/imagens/:foto     424.03
 */

async function idVisivel(req) {
	const id = Number(helper.verificarDecodificarPk(req.params.id));
	if (!Number.isInteger(id) || id <= 0 || !(await visibilidade.liberada(req, id, { proprias: true }))) throw new servico.ErroImagem(404, `Ordem de produção ${req.params.id} não encontrada.`);
	return id;
}

const tratar = (contexto, acao) => async (req, res) => {
	try {
		await acao(req, res, await idVisivel(req));
	} catch (erro) {
		// lerFormulario() rejeita com { status, message } simples
		if (erro && erro.status) return res.status(erro.status).json({ success: false, message: erro.message });
		console.error(`Ordem de produção (${contexto}):`, erro);
		res.status(500).json({ success: false, message: `Não foi possível ${contexto} agora. Tente novamente.` });
	}
};

/** Quem só tem 424.02 (Inserir) inclui as imagens da ordem que acabou de criar (o formulário envia logo após salvar). */
async function recemCriadaPeloUsuario(req, id) {
	const [r] = await dbProducao.query(`SELECT 1 ok FROM ${bancoEmpresa.banco('xlog')}.log_alteracao
		WHERE TABELA = 'producoes' AND REGISTRO_ID = :id AND ACAO = 'I' AND USUARIO_ID = :usuario AND DATA_HORA >= NOW() - INTERVAL 1 HOUR LIMIT 1`,
	{ replacements: { id: String(id), usuario: Number(req.userId) || 0 }, type: QueryTypes.SELECT });
	return !!r;
}

module.exports.listar = tratar('carregar as imagens', async (req, res, id) => {
	res.json({ itens: await servico.listar(id), situacao: await servico.situacao(), maximo: servico.MAXIMO });
});

module.exports.abrir = tratar('abrir a imagem', async (req, res, id) => {
	const img = await servico.abrir(id, req.params.foto);
	res.setHeader('X-Content-Type-Options', 'nosniff');
	if (/^image\//.test(img.mime)) return require('../../services/compras/produto_miniatura').responder(req, res, img);
	res.writeHead(200, { 'Content-Type': img.mime, 'Content-Length': img.buffer.length, 'Cache-Control': 'private, max-age=86400' });
	res.end(img.buffer);
});

module.exports.incluir = tratar('incluir a imagem', async (req, res, id) => {
	const pode = (await helper.verificarPermissao('424.03', req.userId))
		|| ((await helper.verificarPermissao('424.02', req.userId)) && (await recemCriadaPeloUsuario(req, id)));
	if (!pode) return res.status(403).json({ success: false, message: mensagem('424.03') });
	res.status(201).json(await servico.incluir(req, id));
});

module.exports.alterar = tratar('alterar a imagem', async (req, res, id) => {
	res.json(await servico.alterar(req, id, req.params.foto, req.body && req.body.descricao));
});

module.exports.remover = tratar('remover a imagem', async (req, res, id) => {
	res.json(await servico.remover(req, id, req.params.foto));
});

module.exports.caracteristicas = tratar('carregar as características', async (req, res, id) => {
	const data = await caracteristicas.daOrdem(id);
	res.json({ data, total: data.length });
});

module.exports.buscaCaracteristicas = async function (req, res) {
	try {
		res.json(await caracteristicas.buscar(req.query));
	} catch (erro) {
		console.error('Ordem de produção (buscar as características):', erro);
		res.status(500).json({ success: false, message: 'Não foi possível buscar as características agora.' });
	}
};

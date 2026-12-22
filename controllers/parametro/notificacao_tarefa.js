const permissao = require('../../utils/permissao_configuracoes');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/parametro/notificacao_tarefa');

/*
 * Parâmetros e Configurações > Notificação de tarefas (412.01 para tudo, como no desktop): modelos do e-mail enviado aos
 * envolvidos de um lote de tarefas.
 *   GET /notificacao_tarefa[?texto=]   lista          GET /notificacao_tarefa/opcoes   tags, formatos e texto sugerido
 *   GET /notificacao_tarefa/:id        com o texto    POST /notificacao_tarefa/previa  { forma, texto } com dados de exemplo
 *   POST, PUT /:id e DELETE /:id       { descricao, forma, texto }
 */

const LOG = { tabela: 'configuracao_notificacao_tarefa', entidade: 'Notificação de tarefas', rotulos: { descricao: 'Descrição', formato: 'Formato', texto: 'Texto' } };
const paraLog = (n) => (n ? { descricao: n.descricao, formato: n.forma === 'M' ? 'Texto (matricial)' : 'HTML', texto: n.texto } : null);
const registrar = (req, acao, antes, depois) => {
	const { id, descricao } = depois || antes;
	return auditoria.registrar(req, { ...LOG, registroId: id, acao, descricao, antes: paraLog(antes), depois: paraLog(depois) });
};

/** Rota com a permissão da tela e o tratamento dos erros. */
const rota = (acao, executar) => async (req, res) => {
	try {
		if (!(await permissao.exigir(req, res, permissao.NOTIFICACAO_TAREFA))) return undefined;
		return await executar(req, res);
	} catch (erro) {
		if (erro instanceof servico.ErroTexto) return res.status(erro.status).json({ message: erro.message, erros: erro.erros });
		console.error(`Notificação de tarefas: erro ao ${acao}:`, erro);
		return res.status(500).json({ message: `Não foi possível ${acao} agora.` });
	}
};

module.exports.index = rota('listar os modelos', async (req, res) => res.json({ data: await servico.listar(req.query) }));
module.exports.opcoes = rota('abrir a tela', async (req, res) => res.json(servico.editor()));
module.exports.previa = rota('montar a prévia', async (req, res) => res.json(servico.previa(req.body || {})));
module.exports.read = rota('carregar o modelo', async (req, res) => res.json(await servico.ler(req.params.id)));

module.exports.create = rota('gravar o modelo', async (req, res) => {
	const { depois } = await servico.salvar(null, req.body);
	await registrar(req, 'I', null, depois);
	return res.status(201).json({ ...depois, message: 'Modelo gravado.' });
});

module.exports.update = rota('gravar o modelo', async (req, res) => {
	const { antes, depois } = await servico.salvar(req.params.id, req.body);
	await registrar(req, 'A', antes, depois);
	return res.json({ ...depois, message: 'Modelo alterado.' });
});

module.exports.delete = rota('excluir o modelo', async (req, res) => {
	const antes = await servico.excluir(req.params.id);
	await registrar(req, 'E', antes, null);
	return res.json({ excluido: antes.id, message: 'Modelo excluído.' });
});

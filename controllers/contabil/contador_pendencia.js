const helper = require('../../utils/helper.util');
const pendencias = require('../../services/contabil/contador_pendencia');
const recibo = require('../../services/contabil/sped_recibo');
const filtros = require('./contador_pendencia_filtros');

/*
 * Contábil e Escrita > Pendências com o contador: só a parte HTTP. As regras, a gravação e o log ficam em
 * services/contabil/contador_pendencia. Permissão 1077: .01 Consultar, .02 Abrir e responder (também altera, conclui e reabre as
 * do próprio lado), .03 Excluir ou cancelar.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; Pendências e documentos (1077)';
const permissao = (codigo, funcao, acao) => ({ codigo, acao, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})` });
const PERMISSAO = {
	consultar: permissao('1077.01', 'Consultar', 'consultar as pendências com o contador'),
	responder: permissao('1077.02', 'Abrir e responder pendências', 'abrir e responder pendências com o contador'),
	excluir: permissao('1077.03', 'Excluir ou cancelar pendências', 'excluir ou cancelar pendências com o contador'),
};

const rota = (contexto, exigida, executar) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(exigida.codigo, req.userId))) {
			return void res.status(403).json({ message: `Você não tem permissão para ${exigida.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${exigida.caminho}</small>`, permissao: exigida.codigo });
		}
		await executar(req, res);
	} catch (erro) {
		if (erro instanceof pendencias.ErroPendencia) return void res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error(`Pendências do contador: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

const { consultar, responder, excluir } = PERMISSAO;
module.exports.index = rota('listar as pendências', consultar, async (req, res) => res.json(await pendencias.listar(req, req.query)));
module.exports.filtros = rota('carregar os filtros avançados', consultar, async (req, res) => res.json(await filtros.catalogo(req)));
module.exports.opcoes = rota('carregar as opções', consultar, async (req, res) => res.json(await pendencias.opcoes(req)));
module.exports.show = rota('abrir a pendência', consultar, async (req, res) => res.json(await pendencias.ler(req, req.params.id)));
module.exports.arquivo = rota('baixar o arquivo', consultar, async (req, res) => recibo.enviar(res, await pendencias.arquivo(req, req.params.id, req.params.arquivo)));
module.exports.store = rota('abrir a pendência', responder, async (req, res) => {
	res.status(201).json({ ...(await pendencias.abrir(req, req.body || {})), message: 'Pendência aberta.' });
});
module.exports.update = rota('alterar a pendência', responder, async (req, res) => {
	await pendencias.alterar(req, req.params.id, req.body || {});
	res.json({ message: 'Pendência alterada.' });
});
module.exports.responder = rota('enviar a mensagem', responder, async (req, res) => {
	res.status(201).json({ ...(await pendencias.responder(req, req.params.id, req.body || {})), message: 'Mensagem enviada.' });
});
module.exports.concluir = rota('concluir a pendência', responder, async (req, res) => {
	res.json({ ...(await pendencias.concluir(req, req.params.id)), message: 'Pendência concluída.' });
});
module.exports.reabrir = rota('reabrir a pendência', responder, async (req, res) => {
	res.json({ ...(await pendencias.reabrir(req, req.params.id, req.body || {})), message: 'Pendência reaberta.' });
});
module.exports.cancelar = rota('cancelar a pendência', excluir, async (req, res) => {
	res.json({ ...(await pendencias.cancelar(req, req.params.id, req.body || {})), message: 'Pendência cancelada.' });
});
module.exports.destroy = rota('excluir as pendências', excluir, async (req, res) => {
	const { excluidas } = await pendencias.excluir(req, (req.body || {}).codigos);
	res.json({ excluidas, message: excluidas === 1 ? 'Pendência excluída.' : `${excluidas} pendências excluídas.` });
});
module.exports.PERMISSAO = PERMISSAO;

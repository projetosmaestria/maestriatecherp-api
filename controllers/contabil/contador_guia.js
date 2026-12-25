const helper = require('../../utils/helper.util');
const guias = require('../../services/contabil/contador_guia');
const recibo = require('../../services/contabil/sped_recibo');
const filtros = require('./contador_guia_filtros');

/*
 * Contábil e Escrita > Escrita fiscal > Guias e impostos: só a parte HTTP. As regras, a gravação e o log ficam em
 * services/contabil/contador_guia. Permissão 1076: .01 Consultar, .02 Enviar (e substituir), .03 Excluir ou cancelar,
 * .04 Gerar conta a pagar (o contador nunca, mesmo com a permissão: utils/contador_rotas.js).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; Guias e impostos (1076)';
const permissao = (codigo, funcao, acao) => ({ codigo, acao, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})` });
const PERMISSAO = {
	consultar: permissao('1076.01', 'Consultar', 'consultar as guias de impostos'),
	enviar: permissao('1076.02', 'Enviar', 'enviar guias de impostos'),
	excluir: permissao('1076.03', 'Excluir ou cancelar', 'excluir ou cancelar guias de impostos'),
	conta: permissao('1076.04', 'Gerar conta a pagar', 'gerar a conta a pagar das guias de impostos'),
};
const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId).then((v) => !!v);

const rota = (contexto, exigida, executar) => async function (req, res) {
	try {
		if (!(await pode(req, exigida))) {
			return void res.status(403).json({ message: `Você não tem permissão para ${exigida.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${exigida.caminho}</small>`, permissao: exigida.codigo });
		}
		await executar(req, res);
	} catch (erro) {
		if (erro instanceof guias.ErroGuia) return void res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error(`Guias e impostos: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

module.exports.index = rota('listar as guias', PERMISSAO.consultar, async (req, res) => res.json(await guias.listar(req, req.query)));
module.exports.filtros = rota('carregar os filtros avançados', PERMISSAO.consultar, async (req, res) => res.json(await filtros.catalogo(req)));
module.exports.opcoes = rota('carregar as opções', PERMISSAO.consultar, async (req, res) => res.json(await guias.opcoes(req)));
module.exports.show = rota('abrir a guia', PERMISSAO.consultar, async (req, res) => res.json(await guias.ler(req, req.params.id)));
module.exports.arquivo = rota('abrir o arquivo da guia', PERMISSAO.consultar, async (req, res) => recibo.enviar(res, await guias.arquivo(req, req.params.id)));
module.exports.store = rota('enviar a guia', PERMISSAO.enviar, async (req, res) => {
	const { codigo } = await guias.enviar(req, req.body || {});
	res.status(201).json({ codigo, message: 'Guia enviada.' });
});
module.exports.destroy = rota('excluir as guias', PERMISSAO.excluir, async (req, res) => {
	const { excluidas } = await guias.excluir(req, (req.body || {}).codigos);
	res.json({ excluidas, message: excluidas === 1 ? 'Guia excluída.' : `${excluidas} guias excluídas.` });
});
module.exports.cancelar = rota('cancelar a guia', PERMISSAO.excluir, async (req, res) => {
	const r = await guias.cancelar(req, req.params.id, req.body, () => pode(req, PERMISSAO.conta));
	res.json({ ...r, message: `Guia cancelada.${r.titulo_excluido ? ` A conta a pagar ${r.titulo_excluido} foi excluída.` : ''}` });
});
module.exports.padroesDaConta = rota('carregar a sugestão da conta', PERMISSAO.conta, async (req, res) => res.json(await guias.padroesDaConta(req, req.params.id)));
module.exports.gerarConta = rota('gerar a conta a pagar', PERMISSAO.conta, async (req, res) => {
	const r = await guias.gerarConta(req, req.params.id, req.body || {});
	res.status(201).json({ ...r, message: `Conta a pagar ${r.titulo} gerada.` });
});
module.exports.PERMISSAO = PERMISSAO;

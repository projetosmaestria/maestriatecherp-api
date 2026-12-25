const helper = require('../../utils/helper.util');
const fechamento = require('../../services/contabil/fechamento_fiscal');

/*
 * Contábil e Escrita > SPED e arquivos > Conferência do mês: fechamento e reabertura do mês fiscal, só a parte HTTP. As regras
 * e a auditoria ficam em services/contabil/fechamento_fiscal. Permissão 1074: .01 Consultar, .02 Fechar, .03 Reabrir.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; Fechamento do mês fiscal (1074)';
const permissao = (codigo, funcao, acao) => ({ codigo, acao, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})` });
const PERMISSAO = {
	consultar: permissao('1074.01', 'Consultar', 'consultar o fechamento do mês fiscal'),
	fechar: permissao('1074.02', 'Fechar', 'fechar o mês fiscal'),
	reabrir: permissao('1074.03', 'Reabrir', 'reabrir o mês fiscal'),
};

const rota = (contexto, exigida, executar) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(exigida.codigo, req.userId))) {
			return void res.status(403).json({ message: `Você não tem permissão para ${exigida.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${exigida.caminho}</small>`, permissao: exigida.codigo });
		}
		res.json(await executar(req));
	} catch (erro) {
		if (erro instanceof fechamento.ErroFechamento || erro instanceof fechamento.ErroConferencia) return void res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error(`Fechamento do mês fiscal: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};
const pode = (req) => (codigo) => helper.verificarPermissao(codigo, req.userId).then((v) => !!v);

module.exports.index = rota('consultar o fechamento', PERMISSAO.consultar, async (req) => ({ data: await fechamento.situacao(req, req.query) }));
module.exports.alteracoes = rota('comparar as notas com o fechamento', PERMISSAO.consultar, (req) => fechamento.alteracoes(req, req.query));
module.exports.fechar = rota('fechar o mês', PERMISSAO.fechar, (req) => fechamento.fechar(req, req.body || {}, pode(req)));
module.exports.reabrir = rota('reabrir o mês', PERMISSAO.reabrir, (req) => fechamento.reabrir(req, req.body || {}));
module.exports.PERMISSAO = PERMISSAO;

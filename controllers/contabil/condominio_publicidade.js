const helper = require('../../utils/helper.util');
const condominio = require('../../services/contabil/condominio_publicidade');
const { acessoRecebimentos, condicaoAcesso } = require('../financeiro/contas_receber');

/*
 * Contábil > Condomínio e publicidade a receber: só a parte HTTP. O cálculo fica em
 * services/contabil/condominio_publicidade.js. Permissão 169.02, a mesma da Taxa de inadimplência; os títulos seguem
 * também as regras de Recebimentos (102.01 e as restrições de visualização).
 */

const INICIO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ';
const CAMINHO = `${INICIO}Aba Contábil e Escrita &gt; Contábil &gt; 169 - Previsão e Realização de receitas e despesas &gt; Marcar Relatórios (169.02)`;
const CAMINHO_RECEBIMENTOS = `${INICIO}Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Consultar (102.01)`;

const negar = (res, acao, caminho, permissao) => res.status(403).json({
	message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho}</small>`,
	permissao,
});

const rota = (contexto, acao) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao('169.02', req.userId))) return negar(res, 'ver o condomínio e publicidade a receber', CAMINHO, '169.02');
		await acao(req, res);
	} catch (erro) {
		if (erro instanceof condominio.ErroLote) return res.status(erro.tipo === 'nao_encontrado' ? 404 : 422).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error(`Condomínio e publicidade a receber: erro ao ${contexto}:`, erro);
		return res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

module.exports.index = rota('calcular os valores a receber', async (req, res) => res.json(await condominio.consultarPosicao(req, req.query)));
module.exports.opcoes = rota('carregar as empresas', async (req, res) => res.json(await condominio.opcoes(req)));
module.exports.titulos = rota('carregar os títulos', async (req, res) => {
	const acesso = await acessoRecebimentos(req);
	if (!acesso.permitido) return negar(res, 'ver os títulos a receber', CAMINHO_RECEBIMENTOS, '102.01');
	return res.json(await condominio.titulos(req, req.query, condicaoAcesso(acesso, 'cr')));
});

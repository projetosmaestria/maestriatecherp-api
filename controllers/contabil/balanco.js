const helper = require('../../utils/helper.util');
const balanco = require('../../services/contabil/balanco');
const lotes = require('../../services/contabil/lote');

/*
 * Contábil > Balanço patrimonial: só a parte HTTP. O cálculo fica em services/contabil/balanco.js.
 * Permissão: 167.04 (167 - Relatório Balancete > Balanço patrimonial), para consultar e exportar.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 167 - Relatório Balancete &gt; Marcar Balanço patrimonial (167.04)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

const rota = (contexto, acao) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao('167.04', req.userId))) {
			return res.status(403).json({
				message: `Você não tem permissão para emitir o balanço patrimonial.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
				permissao: '167.04',
			});
		}
		return res.json(await acao(req));
	} catch (erro) {
		if (erro instanceof lotes.ErroLote) {
			return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
		}
		console.error(`Balanço patrimonial: erro ao ${contexto}:`, erro);
		return res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

/** GET /contabil_balanco — o balanço (filial, exercicio, mes, nivel, zeradas). */
module.exports.index = rota('montar o balanço patrimonial', (req) => balanco.consultarBalanco(req, req.query));

/** GET /contabil_balanco/opcoes — empresas liberadas, empresa e competência iniciais e os níveis do plano. */
module.exports.opcoes = rota('carregar as opções do balanço patrimonial', (req) => balanco.opcoes(req));

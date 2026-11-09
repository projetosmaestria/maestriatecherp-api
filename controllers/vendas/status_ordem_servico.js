const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const matriz = require('../../services/vendas/status_ordem_servico');

/*
 * Parâmetros > Status da ordem de serviço: só a parte HTTP (permissão, resposta e auditoria).
 * As regras ficam em services/vendas/status_ordem_servico.js.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 488 - Parâmetros de Status
// de Ordem de Serviço (a 488 só tem "Acessar", que libera ver e gravar, como no desktop)
const PERMISSAO = { codigo: '488.01', funcao: 'Acessar (488.01)' };
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 488 - Parâmetros de Status de Ordem de Serviço';
const STATUS_DO_ERRO = { invalido: 422, conflito: 409, sem_tabela: 409 };
// Um único registro de log para a matriz inteira (cada status vira um campo do antes/depois)
const REGISTRO_LOG = 1;
const LOG = { tabela: 'movimento_status_ordem_servico', entidade: 'Status da ordem de serviço' };

async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para a parametrização de status da ordem de serviço.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${PERMISSAO.funcao}</small>`,
		permissao: PERMISSAO.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof matriz.ErroStatusOrdemServico) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Status da ordem de serviço: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const comHistorico = (dados) => ({ ...dados, historico_id: helper.verificarCodificarPk(REGISTRO_LOG) });

/** GET /status_ordem_servico — status, transições de cada um e a assinatura da matriz. */
module.exports.read = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		res.json(comHistorico(await matriz.ler()));
	} catch (erro) {
		responderErro(res, erro, 'carregar a parametrização de status');
	}
};

/** PUT /status_ordem_servico — grava a matriz inteira { transicoes, assinatura } numa transação. */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const resultado = await matriz.gravar(req.body);
		if (resultado.alterou) {
			const rotulos = Object.fromEntries(Object.keys(resultado.depois).map((k) => [k, k]));
			await auditoria.registrar(req, {
				...LOG, rotulos, registroId: helper.verificarCodificarPk(REGISTRO_LOG), acao: 'A', antes: resultado.antes, depois: resultado.depois,
				descricao: `${resultado.incluidas} incluída(s), ${resultado.retiradas} retirada(s)`,
			});
		}
		res.json(comHistorico({
			...resultado.matriz,
			alterou: resultado.alterou,
			message: resultado.alterou
				? `Parametrização gravada: ${resultado.incluidas} transição(ões) incluída(s) e ${resultado.retiradas} retirada(s).`
				: 'Nenhuma alteração para gravar.',
		}));
	} catch (erro) {
		responderErro(res, erro, 'gravar a parametrização de status');
	}
};

module.exports.PERMISSAO = PERMISSAO;

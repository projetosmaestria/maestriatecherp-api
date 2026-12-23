const helper = require('../../utils/helper.util');
const icmsRs = require('../../services/contabil/icms_rs');
const consulta = require('../../services/contabil/icms_rs/consulta');
const filtros = require('./icms_rs_filtros');

/*
 * Contábil e Escrita > SPED > Importação e antecipação (RS): só a parte HTTP. As contas, a gravação e a auditoria ficam em
 * services/contabil/icms_rs. Permissão 1068: .01 Consultar, .02 Incluir, .03 Alterar, .04 Excluir, .05 Relatórios
 * (exportação, conferida no front). Só empresas liberadas (404).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; 1068 - Importação e antecipação do RS';
const permissao = (codigo, funcao, acao) => ({ codigo, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})`, acao: `${acao} a importação e a antecipação do RS` });
const PERMISSAO = {
	consultar: permissao('1068.01', 'Consultar', 'consultar'),
	incluir: permissao('1068.02', 'Incluir', 'incluir notas em'),
	alterar: permissao('1068.03', 'Alterar', 'alterar'),
	excluir: permissao('1068.04', 'Excluir', 'excluir lançamentos de'),
};
PERMISSAO.incluir.acao = 'incluir notas na importação e na antecipação do RS';
PERMISSAO.excluir.acao = 'excluir lançamentos da importação e da antecipação do RS';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

/** Rota com permissão e tratamento de erro. */
const rota = (contexto, exigida, executar) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(exigida.codigo, req.userId))) {
			return void res.status(403).json({ message: `Você não tem permissão para ${exigida.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${exigida.caminho}</small>`, permissao: exigida.codigo });
		}
		await executar(req, res);
	} catch (erro) {
		if (erro instanceof icmsRs.ErroIcmsRs) return void res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message });
		if (erro && /UK_SPED_ICMS_RS_NOTA|Validation error/i.test(String(erro.message))) return void res.status(409).json({ message: 'Uma das notas acabou de ser lançada por outra pessoa. Busque as notas de novo.' });
		console.error(`Importação e antecipação do RS: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

module.exports.index = rota('carregar os lançamentos', PERMISSAO.consultar, async (req, res) => res.json(await consulta.listar(req, req.query)));
module.exports.filtros = rota('carregar os filtros avançados', PERMISSAO.consultar, async (req, res) => res.json(await filtros.catalogo(req)));
module.exports.opcoes = rota('carregar as empresas', PERMISSAO.consultar, async (req, res) => res.json(await consulta.opcoes(req)));
module.exports.read = rota('carregar o lançamento', PERMISSAO.consultar, async (req, res) => res.json(await consulta.ler(req, req.params.id)));
module.exports.notas = rota('buscar as notas do mês', PERMISSAO.incluir, async (req, res) => res.json(await icmsRs.candidatas(req, req.query)));
module.exports.create = rota('incluir as notas', PERMISSAO.incluir, async (req, res) => {
	const r = await icmsRs.incluir(req, req.body || {});
	res.status(201).json({ codigos: r.codigos, message: `${r.codigos.length === 1 ? 'Nota incluída.' : `${r.codigos.length} notas incluídas.`}${r.aviso}` });
});
module.exports.update = rota('gravar o lançamento', PERMISSAO.alterar, async (req, res) => { const r = await icmsRs.alterar(req, req.params.id, req.body || {}); res.json({ message: `Lançamento gravado.${r.aviso}` }); });
module.exports.delete = rota('excluir os lançamentos', PERMISSAO.excluir, async (req, res) => {
	const r = await icmsRs.excluir(req, req.params.id ? [req.params.id] : (req.body || {}).codigos);
	res.json({ excluidos: r.excluidos, message: `${r.excluidos === 1 ? 'Lançamento excluído.' : `${r.excluidos} lançamentos excluídos.`}${r.aviso}` });
});

module.exports.PERMISSAO = PERMISSAO;

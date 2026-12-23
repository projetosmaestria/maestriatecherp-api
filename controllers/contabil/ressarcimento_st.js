const helper = require('../../utils/helper.util');
const ressarcimento = require('../../services/contabil/ressarcimento_st');
const consulta = require('../../services/contabil/ressarcimento_st/consulta');
const filtros = require('./ressarcimento_st_filtros');

/*
 * Contábil e Escrita > SPED > Ressarcimento de ST: só a parte HTTP. O cálculo, a gravação e a auditoria ficam em
 * services/contabil/ressarcimento_st. Permissão 1066: .01 Consultar, .02 Apurar (e informar o valor das compras),
 * .03 Fechar e reabrir o mês, .04 Relatórios (exportação, conferida no front). Só empresas liberadas (404).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; 1066 - Ressarcimento de ST';
const permissao = (codigo, funcao, acao) => ({ codigo, acao, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})` });
const PERMISSAO = {
	consultar: permissao('1066.01', 'Consultar', 'consultar o ressarcimento de ST'),
	apurar: permissao('1066.02', 'Apurar', 'apurar o ressarcimento de ST'),
	fechar: permissao('1066.03', 'Fechar e reabrir o mês', 'fechar ou reabrir o mês do ressarcimento de ST'),
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

/** Rota com permissão e tratamento de erro. */
const rota = (contexto, exigida, executar) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(exigida.codigo, req.userId))) {
			return void res.status(403).json({ message: `Você não tem permissão para ${exigida.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${exigida.caminho}</small>`, permissao: exigida.codigo });
		}
		await executar(req, res);
	} catch (erro) {
		if (erro instanceof ressarcimento.ErroRessarcimento) return void res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message });
		console.error(`Ressarcimento de ST: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};
const mesAno = (r) => `${String(r.mes).padStart(2, '0')}/${r.ano}`;
const reais = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

module.exports.index = rota('carregar as apurações', PERMISSAO.consultar, async (req, res) => res.json(await consulta.listar(req, req.query)));
module.exports.filtros = rota('carregar os filtros avançados', PERMISSAO.consultar, async (req, res) => res.json(await filtros.catalogo(req)));
module.exports.opcoes = rota('carregar as empresas', PERMISSAO.consultar, async (req, res) => res.json(await consulta.opcoes(req)));
module.exports.read = rota('carregar a apuração', PERMISSAO.consultar, async (req, res) => res.json(await consulta.ler(req, req.params.id)));
module.exports.avisos = rota('conferir a apuração', PERMISSAO.consultar, async (req, res) => res.json(await consulta.avisos(req, req.params.id)));
module.exports.itens = rota('carregar os itens da apuração', PERMISSAO.consultar, async (req, res) => res.json(await consulta.itens(req, req.params.id, req.query)));
module.exports.compras = rota('carregar as compras da apuração', PERMISSAO.consultar, async (req, res) => res.json(await consulta.compras(req, req.params.id, req.query)));

module.exports.apurar = rota('apurar o mês', PERMISSAO.apurar, async (req, res) => {
	const { itens, ...r } = await ressarcimento.apurar(req, req.body || {});
	const resultado = itens.length
		? `${reais(r.VALOR_TOTAL)} a recuperar em ${r.ITENS} item(ns)${r.PENDENTES ? ` e ${r.PENDENTES} com pendência` : ''}.`
		: 'Nenhuma saída com direito a ressarcimento.';
	res.json({ codigo: r.id, itens: r.ITENS, pendentes: r.PENDENTES, valor_total: r.VALOR_TOTAL, avisos: r.avisos, message: `${mesAno(r)} apurado: ${resultado}` });
});
module.exports.informar = rota('gravar o valor da compra', PERMISSAO.apurar, async (req, res) => {
	const r = await ressarcimento.informar(req, req.params.id, req.body || {});
	res.json({ valor_icms: r.VALOR_ICMS, valor_st: r.VALOR_ST, valor_fcp_st: r.VALOR_FCP_ST, message: 'Valor gravado. Apure o mês de novo para usá-lo.' });
});
module.exports.fechar = rota('fechar o mês', PERMISSAO.fechar, async (req, res) => { await ressarcimento.fechar(req, req.params.id, req.body || {}); res.json({ message: 'Mês fechado.' }); });
module.exports.reabrir = rota('reabrir o mês', PERMISSAO.fechar, async (req, res) => { await ressarcimento.reabrir(req, req.params.id); res.json({ message: 'Mês reaberto.' }); });

module.exports.PERMISSAO = PERMISSAO;

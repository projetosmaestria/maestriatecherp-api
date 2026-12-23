const helper = require('../../utils/helper.util');
const estoque = require('../../services/contabil/estoque_sped');
const reclassificacao = require('../../services/contabil/estoque_sped/reclassificacao');
const consulta = require('../../services/contabil/estoque_sped/consulta');
const filtros = require('./estoque_sped_filtros');

/*
 * Contábil e Escrita > SPED > Estoque do bloco K: só a parte HTTP. O cálculo, a gravação e a auditoria ficam em
 * services/contabil/estoque_sped. Permissão 1067: .01 Consultar, .02 Apurar (e escolher as correções e informar as
 * reclassificações), .03 Fechar e reabrir o mês, .04 Relatórios (exportação, conferida no front). Só empresas liberadas (404).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; 1067 - Estoque do bloco K';
const permissao = (codigo, funcao, acao) => ({ codigo, acao, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})` });
const PERMISSAO = {
	consultar: permissao('1067.01', 'Consultar', 'consultar o estoque do bloco K'),
	apurar: permissao('1067.02', 'Apurar', 'apurar o estoque do bloco K'),
	fechar: permissao('1067.03', 'Fechar e reabrir o mês', 'fechar ou reabrir o mês do estoque do bloco K'),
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
		if (erro instanceof estoque.ErroEstoqueSped) return void res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message });
		console.error(`Estoque do bloco K: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};
const plural = (q, um, varios) => `${Number(q).toLocaleString('pt-BR')} ${q === 1 ? um : varios}`;

module.exports.index = rota('carregar as apurações', PERMISSAO.consultar, async (req, res) => res.json(await consulta.listar(req, req.query)));
module.exports.filtros = rota('carregar os filtros avançados', PERMISSAO.consultar, async (req, res) => res.json(await filtros.catalogo(req)));
module.exports.opcoes = rota('carregar as empresas', PERMISSAO.consultar, async (req, res) => res.json(await consulta.opcoes(req)));
module.exports.read = rota('carregar a apuração', PERMISSAO.consultar, async (req, res) => res.json(await consulta.ler(req, req.params.id)));
module.exports.saldos = rota('carregar os saldos', PERMISSAO.consultar, async (req, res) => res.json(await consulta.saldos(req, req.params.id, req.query)));
module.exports.correcoes = rota('carregar as correções', PERMISSAO.consultar, async (req, res) => res.json(await consulta.correcoes(req, req.params.id, req.query)));

module.exports.producao = rota('carregar a produção', PERMISSAO.consultar, async (req, res) => res.json(await consulta.producao(req, req.params.id, req.query)));
module.exports.reclassificacoes = rota('carregar as reclassificações', PERMISSAO.consultar, async (req, res) => res.json(await consulta.reclassificacoes(req, req.params.id)));

module.exports.apurar = rota('apurar o mês', PERMISSAO.apurar, async (req, res) => {
	const r = await estoque.apurar(req, req.body || {});
	const negativos = r.NEGATIVOS ? ` e ${plural(r.NEGATIVOS, 'negativo, que não vai', 'negativos, que não vão')} no arquivo` : '';
	res.json({
		codigo: r.id, itens: r.ITENS, negativos: r.NEGATIVOS, correcoes: r.CORRECOES, producoes: r.PRODUCOES, producoes_fora: r.PRODUCOES_FORA, avisos: r.avisos,
		message: `${String(r.mes).padStart(2, '0')}/${r.ano} apurado: ${r.ITENS || r.NEGATIVOS ? `${plural(r.ITENS, 'saldo para o arquivo', 'saldos para o arquivo')}${negativos}` : 'nenhum produto do bloco K com estoque'}${r.PRODUCOES ? ` e ${plural(r.PRODUCOES, 'ordem de produção', 'ordens de produção')}` : ''}.`,
	});
});
module.exports.incluir = rota('gravar as correções', PERMISSAO.apurar, async (req, res) => {
	const r = await estoque.incluir(req, req.params.id, req.body || {});
	res.json({ incluidas: r.INCLUIDAS, message: r.INCLUIDAS ? `${plural(r.INCLUIDAS, 'correção vai', 'correções vão')} no arquivo.` : 'Nenhuma correção vai no arquivo.' });
});
module.exports.reclassificar = rota('gravar a reclassificação', PERMISSAO.apurar, async (req, res) => { await reclassificacao.incluir(req, req.params.id, req.body || {}); res.json({ message: 'Reclassificação incluída.' }); });
module.exports.excluirReclassificacao = rota('excluir a reclassificação', PERMISSAO.apurar, async (req, res) => { await reclassificacao.excluir(req, req.params.id, req.params.linha); res.json({ message: 'Reclassificação excluída.' }); });
module.exports.fechar = rota('fechar o mês', PERMISSAO.fechar, async (req, res) => { await estoque.fechar(req, req.params.id); res.json({ message: 'Mês fechado.' }); });
module.exports.reabrir = rota('reabrir o mês', PERMISSAO.fechar, async (req, res) => { await estoque.reabrir(req, req.params.id); res.json({ message: 'Mês reaberto.' }); });

module.exports.PERMISSAO = PERMISSAO;

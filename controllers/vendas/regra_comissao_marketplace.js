const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/regra_comissao_marketplace');

/*
 * Vendas > Marketplace > Regras Comissão Marketplace (TFrmConsultaRegraComissaoMarketplace e
 * TFrmCadastroRegraComissaoMarketplace do desktop): só a parte HTTP. As regras ficam em
 * services/vendas/regra_comissao_marketplace.
 *
 *   GET    /regra_comissao_marketplace/opcoes          tipos, aplicações, dimensões, padrões e o que o usuário pode fazer
 *   GET    /regra_comissao_marketplace/filtros   campos do filtro avançado e os filtros prontos
 *   GET    /regra_comissao_marketplace                 lista (texto, tipo_regra, situacao, aplic_produto, ordem, offset, limit)
 *   GET    /regra_comissao_marketplace/busca/:dim      itens para as listas de aplicação (?lista=&texto=)
 *   GET    /regra_comissao_marketplace/:id             regra completa, com os itens e o uso
 *   POST   /regra_comissao_marketplace                 inclui (695.02)
 *   PUT    /regra_comissao_marketplace/:id             altera (695.03)
 *   DELETE /regra_comissao_marketplace/:id             exclui a regra sem comissões calculadas (695.04)
 * Todas exigem 695.01. Cada usuário vê as regras das empresas liberadas a ele (services/geral/regras_filiais.js).
 */

const { PERMISSOES, DIMENSOES, APLICACOES } = servico.tabelas;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 695 - Regras Comissão Marketplace';
const NOMES = { '695.01': 'Acessar', '695.02': 'Novo', '695.03': 'Alterar', '695.04': 'Excluir' };
const ROTULOS = {
	descricao: 'Descrição', tipo_regra: 'Tipo de regra', ativo: 'Ativa', perc_comissao: '% comissão', validade: 'Validade', opcoes: 'Opções', frete: 'Frete',
	coparticipacao_desconto: '% coparticipação desconto', condicional: 'Produtos (condicional)',
	...Object.fromEntries(DIMENSOES.map((d) => [d.chave, d.rotulo])),
};

const tela = criarTela({
	nome: 'Regras Comissão Marketplace', caminho: CAMINHO, permissoes: PERMISSOES, nomes: NOMES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }), acessar: 'consultar as regras de comissão marketplace',
});
const { rota } = tela;

const num = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '');
const sn = (v) => (v ? 'sim' : 'não');

/** Regra como aparece no histórico: uma linha por lista de aplicação ("Específica (produtos): 12 - FULANO, ..."). */
function paraLog(r) {
	if (!r) return null;
	const dims = Object.fromEntries(DIMENSOES.map((d) => {
		const a = r.aplicacao[d.chave];
		const def = d.listas[a.lista];
		const lista = d.sub && a.tipo === 'E' && def ? ` (${def.rotulo.toLowerCase()})` : '';
		const itens = a.itens.map((x) => `${x.grupo ? `${x.grupo}/` : ''}${x.codigo} - ${x.nome}${def && def.valor ? ` [${num(x.valor)}]` : ''}`).join(', ');
		return [d.chave, `${APLICACOES[a.tipo] || a.tipo}${lista}${itens ? `: ${itens}` : ''}`.slice(0, 2000)];
	}));
	const c = r.aplicacao.produtos.condicional || {};
	return {
		descricao: r.descricao, tipo_regra: r.tipo_regra_nome, ativo: r.ativo ? 'Sim' : 'Não', perc_comissao: num(r.perc_comissao),
		validade: `${dataBr(r.data_inicio)} a ${dataBr(r.data_fim)}`,
		opcoes: `considera cancelamento ${sn(r.considerar_cancelamento)}; base no frete ${sn(r.considerar_base_frete)}; aplicação conjunta ${sn(r.permitir_aplicacao_conjunta)}`,
		frete: r.tipo_regra === 'FRETE' ? `por conta: ${r.frete_por_conta_nome}${r.frete_por_conta === 'R' ? ` (${num(r.perc_rateio_frete)}%)` : ''}` : '',
		coparticipacao_desconto: num(r.coparticipacao_desconto),
		condicional: r.aplicacao.produtos.tipo === 'C' ? Object.entries(c).filter(([k, v]) => k !== 'nomes' && v).map(([k, v]) => `${k} ${v}`).join('; ') || 'todos' : '',
		...dims,
	};
}
const historico = (req, acao, r, antes, depois) => auditoria.registrar(req, {
	tabela: 'regra_comis_marketplace', entidade: 'Regra de comissão marketplace', registroId: r.id, acao,
	antes: paraLog(antes), depois: paraLog(depois), rotulos: ROTULOS, descricao: `${r.id} - ${r.descricao}`,
});

module.exports.opcoes = rota('carregar as opções', {}, async (req, res, usuario) => res.json({ ...servico.consulta.opcoes(), pode: usuario.pode }));
module.exports.filtros = rota('carregar o filtro avançado', {}, async (req, res) => res.json(await servico.consulta.filtros()));
module.exports.index = rota('consultar as regras de comissão marketplace', {}, async (req, res) => res.json(await servico.consulta.listar(req.query, { filiais: await filiais.permitidas(req) })));
module.exports.busca = rota('buscar os itens da lista', {}, async (req, res) => res.json(await servico.consulta.buscar(req.params.dimensao, req.query.lista, req.query, await filiais.permitidas(req))));
module.exports.read = rota('carregar a regra de comissão marketplace', {}, async (req, res) => {
	const r = await servico.consulta.ler(req.params.id, null, { filiais: await filiais.permitidas(req) });
	if (!r) return res.status(404).json({ message: 'Regra de comissão marketplace não encontrada.' });
	return res.json(r);
});

const gravar = (novo) => rota('gravar a regra de comissão marketplace', { exige: novo ? 'novo' : 'alterar', acao: novo ? 'incluir regras de comissão marketplace' : 'alterar regras de comissão marketplace' }, async (req, res) => {
	const r = await servico.gravacao.gravar(novo ? 0 : Number(req.params.id) || 0, req.body || {}, { filiais: await filiais.permitidas(req) });
	await historico(req, r.antes ? 'A' : 'I', r.depois, r.antes, r.depois);
	res.status(r.antes ? 200 : 201).json({ id: r.id, message: `Regra ${r.id} - ${r.depois.descricao} gravada.` });
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

module.exports.delete = rota('excluir a regra de comissão marketplace', { exige: 'excluir', acao: 'excluir regras de comissão marketplace' }, async (req, res) => {
	const r = await servico.gravacao.excluir(Number(req.params.id) || 0, { filiais: await filiais.permitidas(req) });
	await historico(req, 'E', r, r, null);
	res.json({ message: `Regra ${r.id} - ${r.descricao} excluída.` });
});

const auditoria = require('../../utils/auditoria');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/tipo_lancamento_comissao');

/*
 * Vendas > Marketplace > Tipos de Lançamento de Comissão Marketplace (TFrmConsultaTipoLancaComissaoMarketplace do
 * desktop): só a parte HTTP. As regras ficam em services/vendas/tipo_lancamento_comissao.
 *
 *   GET    /tipo_lancamento_comissao/opcoes   valores aceitos pelo banco, padrões e o que o usuário pode fazer
 *   GET    /tipo_lancamento_comissao/filtros   campos do filtro avançado e os filtros prontos
 *   GET    /tipo_lancamento_comissao          lista (texto, ativo, forma_lancamento, layout, ordem, offset, limit)
 *   GET    /tipo_lancamento_comissao/:id      tipo com os nomes dos cadastros e o uso
 *   POST   /tipo_lancamento_comissao          inclui (697.02)
 *   PUT    /tipo_lancamento_comissao/:id      altera (697.03; o desktop conferia a 697.04)
 *   DELETE /tipo_lancamento_comissao/:id      exclui o tipo sem uso (697.04)
 * Todas exigem 697.01.
 */

const { PERMISSOES } = servico.tabelas;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 697 - Tipo Lançamento comissão marketplace';
const NOMES = { '697.01': 'Acessar', '697.02': 'Novo', '697.03': 'Alterar', '697.04': 'Excluir' };
const ROTULOS = {
	descricao: 'Descrição', ativo: 'Ativo', tipo_valor: 'Débito/crédito', forma_lancamento: 'Forma de lançamento', layout: 'API de integração',
	tipo_conciliacao: 'Tipo de conciliação', tipo_comissao: 'Tipo de comissão', fornecedor: 'Fornecedor', plano_financeiro: 'Plano financeiro',
	centro_custo: 'Centro de custo', tipo_pagamento: 'Tipo de pagamento', conta: 'Conta',
};

const tela = criarTela({
	nome: 'Tipos de Lançamento de Comissão Marketplace', caminho: CAMINHO, permissoes: PERMISSOES, nomes: NOMES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }), acessar: 'consultar os tipos de lançamento de comissão marketplace',
});
const { rota } = tela;

const cadastro = (c, campo) => (c[campo] ? `${c[campo]} - ${c[`${campo}_nome`]}` : '');
const paraLog = (a) => (a ? {
	descricao: a.descricao, ativo: a.ativo ? 'Sim' : 'Não', tipo_valor: a.tipo_valor_nome, forma_lancamento: a.forma_lancamento_nome, layout: a.layout_nome,
	tipo_conciliacao: a.tipo_conciliacao_nome, tipo_comissao: a.tipo_comissao_nome, fornecedor: cadastro(a, 'fornecedor'), plano_financeiro: cadastro(a, 'plano_financeiro'),
	centro_custo: cadastro(a, 'centro_custo'), tipo_pagamento: cadastro(a, 'tipo_pagamento'), conta: cadastro(a, 'conta'),
} : null);
const historico = (req, acao, a, antes, depois) => auditoria.registrar(req, {
	tabela: 'tipo_lancamento_comis_marketplace', entidade: 'Tipo de lançamento de comissão marketplace', registroId: a.id, acao,
	antes: paraLog(antes), depois: paraLog(depois), rotulos: ROTULOS, descricao: a.descricao,
});

module.exports.opcoes = rota('carregar as opções', {}, async (req, res, usuario) => res.json({ ...(await servico.consulta.opcoes()), pode: usuario.pode }));
module.exports.filtros = rota('carregar o filtro avançado', {}, async (req, res) => res.json(await servico.consulta.filtros()));
module.exports.index = rota('consultar os tipos de lançamento', {}, async (req, res) => res.json(await servico.consulta.listar(req.query)));
module.exports.read = rota('carregar o tipo de lançamento', {}, async (req, res) => {
	const a = await servico.consulta.ler(req.params.id);
	if (!a) return res.status(404).json({ message: 'Tipo de lançamento não encontrado.' });
	return res.json(a);
});

const gravar = (novo) => rota('gravar o tipo de lançamento', { exige: novo ? 'novo' : 'alterar', acao: novo ? 'incluir tipos de lançamento' : 'alterar tipos de lançamento' }, async (req, res) => {
	const r = await servico.gravacao.gravar(novo ? 0 : Number(req.params.id) || 0, req.body || {});
	await historico(req, r.antes ? 'A' : 'I', r.depois, r.antes, r.depois);
	res.status(r.antes ? 200 : 201).json({ id: r.id, message: `Tipo de lançamento ${r.id} gravado.` });
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

module.exports.delete = rota('excluir o tipo de lançamento', { exige: 'excluir', acao: 'excluir tipos de lançamento' }, async (req, res) => {
	const a = await servico.gravacao.excluir(Number(req.params.id) || 0);
	await historico(req, 'E', a, a, null);
	res.json({ message: `Tipo de lançamento ${a.id} excluído.` });
});

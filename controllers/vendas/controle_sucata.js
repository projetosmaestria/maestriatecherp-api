const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const banco = require('../../services/financeiro/baixa/banco');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/controle_sucata');

/*
 * Venda e Faturamento > Vendas > Controle de Sucata (TFrmConsultaControleSucata do desktop): só a parte HTTP. As
 * regras ficam em services/vendas/controle_sucata.
 *
 *   GET    /controle_sucata/filtros           empresas, cotação, opções, o que o usuário pode fazer e o filtro avançado
 *   GET    /controle_sucata                   lista com saldo anterior, saldo corrido (quantidade) e totais (avancado, somente_total=1)
 *   GET    /controle_sucata/vendedores        vendedores para a busca (para=lancamento: todos)
 *   GET    /controle_sucata/cliente/:codigo   cliente e o vendedor dele (formulário)
 *   GET    /controle_sucata/:id               detalhe (itens, faturamento, notas referenciadas, títulos)
 *   POST   /controle_sucata                   inclui lançamento direto (718.02)
 *   PUT    /controle_sucata/:id               altera lançamento direto (718.03)
 *   DELETE /controle_sucata/:id               exclui lançamento direto não aceito (718.04)
 *   PUT    /controle_sucata/:id/vencimento    altera o vencimento (718.06)
 *   POST   /controle_sucata/acoes/:acao       aceitar | estornar_aceite (718.08) { ids }
 * Todas exigem 718.01. Ver lançamentos de outros vendedores: 464.10 (como o filtro do desktop).
 * Só as empresas liberadas ao usuário (Colaboradores > Liberação de filial): lançamento de outra empresa responde 404.
 */

const { PERMISSOES } = servico.tabelas;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 718 - Controle de Sucata';
const NOMES = { '718.01': 'Consulta', '718.02': 'Novo', '718.03': 'Alterar', '718.04': 'Excluir', '718.06': 'Alterar vencimento', '718.08': 'Aceitar lançamento' };
const ROTULOS = {
	empresa: 'Empresa', cliente: 'Cliente', vendedor: 'Vendedor', movimento: 'Débito/crédito', quantidade: 'Quantidade', valor: 'Valor',
	valor_cotacao: 'Cotação', utilizar_cotacao: 'Utilizar cotação', data: 'Data do lançamento', vencimento: 'Vencimento',
	descricao: 'Descrição', observacao: 'Observação', aceite: 'Aceite',
};

const tela = criarTela({
	nome: 'Controle de Sucata', caminho: CAMINHO, permissoes: PERMISSOES, nomes: NOMES, usuarioDaTela: servico.usuarioDaTela,
	acessar: 'consultar o controle de sucata',
});
// Toda rota recebe no usuário da tela as empresas liberadas (null = todas)
const rota = (contexto, opcoes, executar) => tela.rota(contexto, opcoes, async (req, res, usuario) => (
	executar(req, res, { ...usuario, filiais: await filiais.permitidas(req) })));
const historico = (req, acao, id, antes, depois) => auditoria.registrar(req, {
	tabela: 'lancamento_sucata', entidade: 'Lançamento de sucata', registroId: id, acao, antes, depois, rotulos: ROTULOS,
	ignorar: ['id', 'tipo_documento', 'titulos', 'titulos_baixados', 'vencimento_original'], descricao: (depois || antes || {}).descricao || '',
});

module.exports.filtros = rota('carregar as opções do controle de sucata', {}, async (req, res, usuario) => {
	const opcoesTela = await servico.opcoes(usuario);
	const listas = servico.catalogo.opcoes(opcoesTela.empresas);
	const campos = catalogoPublico(servico.catalogo.campos({ PRI: banco.PRI(), PUB: banco.PUB(), FIN: banco.FIN() }))
		.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c));
	res.json({ tela: opcoesTela, campos, atalhos: servico.catalogo.ATALHOS });
});

module.exports.index = rota('consultar o controle de sucata', {}, async (req, res, usuario) => {
	res.json(await servico.listar(req.query, usuario));
});

module.exports.vendedores = rota('buscar os vendedores', {}, async (req, res, usuario) => {
	res.json(await servico.vendedores(req.query, usuario));
});

module.exports.cliente = rota('carregar o cliente', {}, async (req, res) => {
	const c = await servico.cliente(req.params.codigo);
	if (!c) return res.status(404).json({ message: 'Cliente não encontrado.' });
	return res.json(c);
});

module.exports.ver = rota('carregar o lançamento', {}, async (req, res, usuario) => {
	res.json(await servico.detalhe(req.params.id, usuario));
});

module.exports.incluir = rota('incluir o lançamento direto', { exige: 'novo', acao: 'incluir lançamentos de sucata' }, async (req, res, usuario) => {
	const r = await servico.gravar(0, req.body, usuario);
	await tela.logsDesktop(req, r.logs);
	await historico(req, 'I', r.id, null, r.depois);
	res.status(201).json({ message: 'Lançamento direto incluído, ainda sem aceite.', id: r.id });
});

module.exports.alterar = rota('alterar o lançamento direto', { exige: 'alterar', acao: 'alterar lançamentos de sucata' }, async (req, res, usuario) => {
	const r = await servico.gravar(Number(req.params.id) || 0, req.body, usuario);
	await tela.logsDesktop(req, r.logs);
	await historico(req, 'A', r.id, r.antes, r.depois);
	res.json({ message: 'Lançamento direto alterado. Ele volta a ficar sem aceite.', id: r.id });
});

module.exports.excluir = rota('excluir o lançamento direto', { exige: 'excluir', acao: 'excluir lançamentos de sucata' }, async (req, res, usuario) => {
	const id = Number(req.params.id) || 0;
	const r = await servico.excluir(id, usuario);
	await tela.logsDesktop(req, r.logs);
	await historico(req, 'E', id, r.antes, null);
	res.json({ message: 'Lançamento direto excluído.' });
});

module.exports.vencimento = rota('alterar o vencimento', { exige: 'alterar_vencimento', acao: 'alterar o vencimento de lançamentos de sucata' }, async (req, res, usuario) => {
	const id = Number(req.params.id) || 0;
	const r = await servico.alterarVencimento(id, req.body && req.body.vencimento, usuario);
	await tela.logsDesktop(req, r.logs);
	await historico(req, 'A', id, r.antes, r.depois);
	res.json({ message: 'Vencimento alterado.' });
});

const NOMES_ACAO = {
	aceitar: ['aceitar lançamentos de sucata', 'aceito', 'aceitos'],
	estornar_aceite: ['estornar o aceite de lançamentos de sucata', 'com o aceite estornado', 'com o aceite estornado'],
};

module.exports.acao = async (req, res) => {
	const acao = req.params.acao;
	if (!NOMES_ACAO[acao]) return res.status(404).json({ message: 'Ação desconhecida.' });
	const [verbo, um, varios] = NOMES_ACAO[acao];
	return rota(verbo, { exige: 'aceitar', acao: verbo }, async (rq, rs, usuario) => {
		const r = await servico.aplicar(acao, rq.body && rq.body.ids, usuario);
		await tela.logsDesktop(rq, r.logs);
		for (const f of r.feitos) await historico(rq, 'A', f.id, f.antes, f.depois);
		const n = r.feitos.length;
		rs.json({
			message: n ? `${n} lançamento${n === 1 ? '' : 's'} ${n === 1 ? um : varios}.` : 'Nenhum lançamento selecionado permite esta ação.',
			feitos: r.feitos.map((f) => f.id), ignorados: r.ignorados,
		});
	})(req, res);
};

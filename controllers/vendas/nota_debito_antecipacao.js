const { catalogoPublico } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const banco = require('../../services/financeiro/baixa/banco');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/nota_debito_antecipacao');

/*
 * Venda e Faturamento > Vendas > Notas de débito de antecipações (permissão 1053, chamado 52508): só a parte HTTP. As
 * regras ficam em services/vendas/nota_debito_antecipacao.
 *
 *   GET  /nota_debito_antecipacao/filtros        empresas liberadas, o que o usuário pode, filtro avançado e colunas
 *   GET  /nota_debito_antecipacao                lista (filtros, avancado, colunas, somente_total=1; exportar=1 exige 1053.04)
 *   GET  /nota_debito_antecipacao/:id/resumo     resumo para a prévia lateral
 *   GET  /nota_debito_antecipacao/:id            detalhe com a prévia dos itens da nota de débito
 *   POST /nota_debito_antecipacao/:id/emitir     emite a nota de débito (1053.02)
 *   POST /nota_debito_antecipacao/:id/dispensar  { motivo } (1053.03)
 *   POST /nota_debito_antecipacao/:id/cancelar   { motivo } (1053.03)
 * Todas exigem 1053.01. Sem exclusão: a antecipação some só pelo estorno da baixa ou do crédito (fica CANCELADA).
 * Só as empresas liberadas ao usuário (Colaboradores > Liberação de filial): registro de outra empresa responde 404.
 */

const PERMISSOES = { acessar: '1053.01', emitir: '1053.02', dispensar: '1053.03', relatorios: '1053.04' };
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 1053 - Notas de débito de antecipações';
const NOMES = { '1053.01': 'Consultar', '1053.02': 'Emitir nota de débito', '1053.03': 'Dispensar e cancelar', '1053.04': 'Relatórios' };

const tela = criarTela({
	nome: 'Notas de débito de antecipações', caminho: CAMINHO, permissoes: PERMISSOES, nomes: NOMES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }), acessar: 'consultar as notas de débito de antecipações',
});

module.exports.filtros = tela.rota('carregar as opções das notas de débito', {}, async (req, res, usuario) => {
	const empresas = await servico.consulta.empresas(req);
	const listas = servico.catalogo.opcoes(empresas);
	const campos = catalogoPublico(servico.catalogo.campos({ PRI: banco.PRI(), PUB: banco.PUB(), FIN: banco.FIN() }))
		.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c))
		.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
	res.json({
		tela: {
			empresas, pode: usuario.pode, instalado: await servico.parametros.instalado(),
			situacoes: Object.entries(servico.regras.SITUACOES).map(([valor, texto]) => ({ valor, texto })),
			prazos: [{ valor: 'vencido', texto: 'Vencido' }, { valor: 'vencendo', texto: 'Vence hoje ou amanhã' }, { valor: 'no_prazo', texto: 'No prazo' }],
		},
		campos, atalhos: servico.catalogo.ATALHOS, colunas: colunasGrid.catalogoPublico(servico.catalogo.colunas()),
	});
});

module.exports.index = tela.rota('consultar as notas de débito de antecipações', {}, async (req, res, usuario) => {
	if (String(req.query.exportar) === '1' && !usuario.pode.relatorios) {
		return res.status(403).json({
			message: `Você não tem permissão para exportar as notas de débito de antecipações.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Relatórios (1053.04)</small>`,
			permissao: '1053.04',
		});
	}
	return res.json(await servico.consulta.listar(req.query, req));
});

module.exports.resumo = tela.rota('carregar o resumo da antecipação', {}, async (req, res) => {
	res.json(await servico.consulta.resumo(req.params.id, req));
});

module.exports.ver = tela.rota('carregar a antecipação', {}, async (req, res) => {
	res.json(await servico.consulta.detalhe(req.params.id, req));
});

module.exports.emitir = tela.rota('emitir a nota de débito', { exige: 'emitir', acao: 'emitir a nota de débito da antecipação' }, async (req, res) => {
	res.status(201).json(await servico.emissao.emitir(req.params.id, { req }));
});

module.exports.dispensar = tela.rota('dispensar a nota de débito', { exige: 'dispensar', acao: 'dispensar a nota de débito da antecipação' }, async (req, res) => {
	res.json(await servico.emissao.dispensar(req.params.id, { motivo: (req.body || {}).motivo, req }));
});

module.exports.cancelar = tela.rota('cancelar a antecipação', { exige: 'dispensar', acao: 'cancelar a antecipação' }, async (req, res) => {
	res.json(await servico.emissao.cancelar(req.params.id, { motivo: (req.body || {}).motivo, req }));
});

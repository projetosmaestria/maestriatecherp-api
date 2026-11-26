const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/ranqueamento_vendas');

/*
 * Venda e Faturamento > Vendas > Ranqueamento de Vendas (TFRM_DashboardRanqueamentoVendas do desktop): só a parte HTTP.
 * As regras ficam em services/vendas/ranqueamento_vendas. Só consulta.
 *
 *   GET /ranqueamento_vendas/opcoes   empresas, departamentos, parâmetros, permissões e o vendedor do usuário
 *   GET /ranqueamento_vendas          ranking (visao vendedor|departamento, de, ate, empresa, vendedor, departamento)
 * Permissões do desktop (394 - Dashboard de Vendas): .01 acessar; sem .02 só o próprio vendedor; sem .03 só o próprio
 * departamento; sem .04 sem os valores; sem .05 só o mês corrente. Valem na API, não só na tela.
 */

const { PERMISSOES, NOMES_PERMISSOES } = servico.tabelas;
const tela = criarTela({
	nome: 'Ranqueamento de Vendas',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Comissões &gt; 394 - Dashboard de Vendas',
	permissoes: PERMISSOES, nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ ...(await servico.consulta.lerUsuario(codigo)), pode }),
	acessar: 'ver o ranqueamento de vendas',
});

const contexto = async (req) => ({
	filiais: await filiais.condicao(req, 'CN.FILIAL'),
	filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL'),
	empresaLiberada: async (codigo) => { const l = await filiais.permitidas(req); return l === null || l.includes(Number(codigo)); },
});
const podeDe = (u) => ({ outros_vendedores: Boolean(u.pode.outros_vendedores), outros_departamentos: Boolean(u.pode.outros_departamentos), valores: Boolean(u.pode.valores), periodo: Boolean(u.pode.periodo) });

module.exports.opcoes = tela.rota('carregar as opções', {}, async (req, res, usuario) => {
	const { pode, ...dados } = usuario;
	res.json(await servico.consulta.opcoes({ ...(await contexto(req)), pode: podeDe(usuario), usuario: dados }));
});

module.exports.index = tela.rota('montar o ranqueamento', {}, async (req, res, usuario) => {
	const pode = podeDe(usuario);
	const f = servico.regras.normalizarFiltros(req.query, { pode, usuario });
	const r = await servico.consulta.ranking(f, await contexto(req));
	res.json({
		...r, linhas: pode.valores ? r.linhas : servico.regras.semValores(r.linhas), totais: pode.valores ? r.totais : { abaixo_minimo: r.totais.abaixo_minimo },
		valores: pode.valores,
	});
});

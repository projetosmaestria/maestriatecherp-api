const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/meta_venda');

/*
 * Venda e Faturamento > Cadastros > Metas de vendas (TFRM_ConsultaMetasVendas / TFRM_CadastroMetasVendas do desktop):
 * só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em services/vendas/meta_venda.
 *
 *   GET    /meta_venda                listagem (393.01)
 *   GET    /meta_venda/filtros        catálogo do filtro avançado e as empresas
 *   GET    /meta_venda/busca/:lista   vendedores, departamentos ou transações
 *   GET    /meta_venda/:id            meta completa (393.01)
 *   POST   /meta_venda                nova (393.02)
 *   PUT    /meta_venda/:id            alterar (393.03)
 *   PATCH  /meta_venda/:ids/situacao  ativar ou inativar (393.03)
 *   DELETE /meta_venda/:ids           excluir, tudo ou nada (393.04)
 *   GET    /meta_venda/dashboard/metas      metas para o seletor do dashboard (393.06)
 *   GET    /meta_venda/:id/dashboard        Dashboard de metas (393.06; sem 033.17 só o próprio vendedor)
 *   GET    /meta_venda/:id/dashboard/notas  notas que compõem o realizado (393.06)
 *   GET    /meta_venda/periodo              metas do Dashboard de vendedores (721.01 ou 393.06)
 */

const PERMISSOES = {
	consultar: ['393.01', 'Consultar', 'consultar as metas de vendas'],
	nova: ['393.02', 'Nova', 'cadastrar metas de vendas'],
	alterar: ['393.03', 'Alterar', 'alterar metas de vendas'],
	excluir: ['393.04', 'Excluir', 'excluir metas de vendas'],
	dashboard: ['393.06', 'Dashboard de Metas', 'ver o dashboard de metas'],
};
// Faturamento > Consultas > 033.17: sem ela o dashboard mostra só as vendas do próprio vendedor (como no desktop)
const VER_OUTROS_VENDEDORES = '033.17';
// Dashboard de vendedores (Dashboard gerencial > Vendedores, 721.01): as mesmas travas da tela
const DASHBOARD_VENDEDORES = '721.01';
const VER_TODOS_DEPARTAMENTOS = '017.83'; // qualquer departamento e vendedor
const VER_VENDEDORES_DO_DEPARTAMENTO = ['017.13', '001.18']; // outros vendedores do próprio departamento
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 393 - Metas de Vendas';

const ROTULOS = {
	descricao: 'Descrição', ativo: 'Ativa', periodo: 'Período', empresa: 'Empresa', calculo: 'Considera',
	vendedores: 'Vendedores', departamentos: 'Departamentos', transacoes: 'Transações',
};
const LOG = { tabela: 'metas', entidade: 'Meta de vendas', rotulos: ROTULOS };

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Metas de vendas: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const codigosDe = (v) => String(v).split(',').map(codigoDe).filter((n) => n > 0);
const moeda = (v) => `R$ ${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Meta como aparece no log: uma linha por parte (vendedores e departamentos com o valor). */
function paraLog(r) {
	if (!r) return null;
	const considera = [r.considerar_impostos === 'S' && 'impostos', r.considerar_devolucoes === 'S' && 'devoluções', r.considerar_fretes === 'S' && 'fretes'].filter(Boolean);
	return {
		descricao: r.descricao, ativo: r.ativo === 'S' ? 'Sim' : 'Não', periodo: r.periodo.texto, empresa: r.texto_empresa, calculo: considera.join(', ') || 'Nada além das vendas',
		vendedores: r.vendedores.map((x) => `${x.codigo} - ${x.nome}: ${moeda(x.valor)}`).join('; ').slice(0, 2000),
		departamentos: r.departamentos.map((x) => `${x.codigo} - ${x.nome}: ${moeda(x.valor)}`).join('; ').slice(0, 2000),
		transacoes: r.transacoes.length ? r.transacoes.map((x) => `${x.codigo}/${x.filial} - ${x.nome}`).join('; ').slice(0, 2000) : 'Todas',
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as metas de vendas');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const empresas = await servico.opcoesEmpresas().catch(() => []);
		const opcoes = servico.catalogo.opcoes(empresas);
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos, atalhos: servico.catalogo.ATALHOS, empresas });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.busca = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await servico.buscar(req.params.lista, req.query));
	} catch (erro) {
		responderErro(res, erro, 'buscar os itens da lista');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Meta de vendas não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a meta de vendas');
	}
};

async function gravar(req, res, id) {
	if (!await permitido(req, res, id ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(id, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Meta ${depois.codigo} - ${depois.descricao} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a meta de vendas');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.situacao = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const ativo = (req.body || {}).ativo === 'S' ? 'S' : 'N';
		const alteradas = await servico.alterarSituacao(codigosDe(req.params.id), ativo);
		for (const { antes, depois } of alteradas) {
			await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		}
		res.json({ message: `${alteradas.length} meta(s) ${ativo === 'S' ? 'ativada(s)' : 'inativada(s)'}.`, alteradas: alteradas.map((a) => a.depois.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'alterar a situação das metas');
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(codigosDe(req.params.id));
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} meta(s) de vendas excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as metas de vendas');
	}
};

/** Metas visíveis: as de todas as empresas e as das empresas liberadas. */
async function filiaisDaMeta(req) {
	const lista = await filiais.permitidas(req);
	if (lista === null) return '';
	return lista.length ? ` AND m.LIG_ID_FILIAL IN (0, ${lista.join(',')})` : ' AND m.LIG_ID_FILIAL = 0';
}

/* Dashboard de metas: empresas liberadas ao usuário e a trava da 033.17 valem na API, não só na tela. */
async function contextoDashboard(req) {
	return {
		restrito: !(await helper.verificarPermissao(VER_OUTROS_VENDEDORES, req.userId)), usuario: Number(req.userId) || 0,
		filiais: await filiais.condicao(req, 'CN.FILIAL'), filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL'),
		filiaisMeta: await filiaisDaMeta(req),
		empresaLiberada: (codigo) => filiais.liberada(req, codigo),
	};
}

module.exports.dashboard = async function (req, res) {
	if (!await permitido(req, res, 'dashboard')) return;
	try {
		const r = await servico.dashboard.painel(codigoDe(req.params.id), req.query, await contextoDashboard(req));
		if (!r) return res.status(404).json({ message: 'Meta de vendas não encontrada.' });
		res.json(r);
	} catch (erro) {
		responderErro(res, erro, 'montar o dashboard da meta');
	}
};

module.exports.dashboardNotas = async function (req, res) {
	if (!await permitido(req, res, 'dashboard')) return;
	try {
		const r = await servico.dashboard.notas(codigoDe(req.params.id), req.query, await contextoDashboard(req));
		if (!r) return res.status(404).json({ message: 'Meta de vendas não encontrada.' });
		res.json(r);
	} catch (erro) {
		responderErro(res, erro, 'carregar as notas da meta');
	}
};

module.exports.dashboardMetas = async function (req, res) {
	if (!await permitido(req, res, 'dashboard')) return;
	try {
		res.json(await servico.dashboard.metasDoDashboard(await contextoDashboard(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar as metas do dashboard');
	}
};

/*
 * Metas no Dashboard de vendedores: meta e realizado do mês e do ano com o cálculo do Dashboard de metas. Vale a
 * permissão do Dashboard de vendedores (721.01) ou a do Dashboard de metas (393.06); sem 017.83, 017.13 ou 001.18 só o
 * próprio vendedor; sem 017.83, só o departamento do usuário.
 */
module.exports.periodo = async function (req, res) {
	const pode = async (codigo) => helper.verificarPermissao(codigo, req.userId);
	if (!(await pode(DASHBOARD_VENDEDORES)) && !(await pode(PERMISSOES.dashboard[0]))) {
		return res.status(403).json({
			message: 'Você não tem permissão para ver as metas do Dashboard de vendedores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Dashboard Gerencial &gt; Vendedores &gt; Marcar Visualizar (721.01)</small>',
			permissao: DASHBOARD_VENDEDORES,
		});
	}
	try {
		const todos = await pode(VER_TODOS_DEPARTAMENTOS);
		let doDepartamento = todos;
		for (const c of VER_VENDEDORES_DO_DEPARTAMENTO) if (!doDepartamento) doDepartamento = await pode(c);
		const ctx = {
			usuario: Number(req.userId) || 0, vendedorRestrito: !doDepartamento, departamentoRestrito: !todos,
			filiais: await filiais.condicao(req, 'CN.FILIAL'), filiaisMeta: await filiaisDaMeta(req),
			empresaLiberada: (codigo) => filiais.liberada(req, codigo),
		};
		res.json(await servico.periodo.periodo(req.query, ctx));
	} catch (erro) {
		responderErro(res, erro, 'calcular as metas do período');
	}
};

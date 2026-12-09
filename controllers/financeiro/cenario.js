const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const parametros = require('../../utils/parametros_cliente');
const modulos = require('../../utils/modulos_cliente');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const b = require('../../services/financeiro/baixa/banco');
const cenarios = require('../../services/financeiro/cenario');

/*
 * Financeiro > Cenários (TFRM_ConsultaCenario do desktop): só a parte HTTP (permissão, leitura da requisição,
 * resposta e log). As regras ficam em services/financeiro/cenario.
 *
 *   GET    /cenario                         listagem (168.01)
 *   GET    /cenario/filtros                 catálogo do filtro avançado
 *   GET    /cenario/novo                    o que o cadastro precisa: empresas, centros, ano, parâmetros, módulo de projetos (168.01)
 *   GET    /cenario/:id                     cenário com a previsão mensal por conta e os totais (168.01)
 *   GET    /cenario/:id/resumo              prévia: totais por mês e maiores receitas e despesas (168.01)
 *   POST   /cenario                         novo; com duplicar_de, cópia de outro cenário com os valores (168.02)
 *   PUT    /cenario/:id                     altera os dados do cenário (168.03)
 *   PUT    /cenario/:id/previsao            lança os valores das contas analíticas (168.03)
 *   POST   /cenario/:id/atualizar_contas    inclui as contas do plano que faltam (168.03)
 *   DELETE /cenario/:id/conta/:conta        tira uma conta do cenário (168.03)
 *   DELETE /cenario/:ids                    exclui os cenários com a previsão, tudo ou nada (168.04)
 */

const PERMISSOES = {
	consultar: ['168.01', 'Consultar', 'consultar os cenários'],
	novo: ['168.02', 'Novo', 'cadastrar cenários'],
	alterar: ['168.03', 'Alterar', 'alterar cenários e lançar a previsão'],
	excluir: ['168.04', 'Excluir', 'excluir cenários'],
	relatorios: ['168.05', 'Relatórios', 'emitir relatórios e exportar os cenários'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; 168 - Cenários';

const MESES_NOMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const LOG = {
	tabela: 'cenarios', entidade: 'Cenário',
	rotulos: {
		nome: 'Descrição', ano: 'Ano', empresa: 'Empresa', centro: 'Centro de custo', projeto: 'Projeto', atividade: 'Atividade',
		teto_gastos: 'Teto de gastos', contas: 'Contas',
	},
};

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`,
		permissao: codigo,
	});
	return false;
}

async function acessoDe(req) {
	return { usuario: Number(req.userId) || 0, todos: helper.ehSupervisor(req.supervisor) || !!req.restrito, filiais: await filiais.permitidas(req) };
}

function responderErro(res, erro, contexto) {
	if (erro instanceof cenarios.ErroCenario) return res.status(erro.status).json({ message: erro.message, erros: erro.erros });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Cenários: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const codigosDe = (v) => String(v || '').split(',').map(codigoDe).filter((x) => x > 0);
const comProjetos = () => modulos.ativo('projeto').catch(() => false);

const paraLog = (c) => c && ({
	nome: c.nome, ano: String(c.ano), empresa: c.empresa, centro: c.centro_texto, projeto: c.projeto_texto, atividade: c.atividade_texto,
	teto_gastos: c.teto_gastos === 'S' ? 'Sim' : 'Não',
});
const rotulo = (c) => `${c.nome} - ${c.ano}`;

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const permitidoCatalogo = await cenarios.catalogo.permitido();
		const catalogo = cenarios.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas, permitidoCatalogo) : colunasGrid.colunasPadrao(catalogo, permitidoCatalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		res.json(await cenarios.listar(req.query, await acessoDe(req), { extras, permitido: permitidoCatalogo }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os cenários');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const c = cenarios.catalogo;
		const campos = catalogoPublico(c.campos(), await c.permitido());
		res.json({ campos, atalhos: c.ATALHOS });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

/** O que o cadastro precisa: empresas liberadas, empresa do login, centros de custo, ano atual, parâmetros e módulo de projetos. */
module.exports.novo = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const acesso = await acessoDe(req);
		const [empresa, sistema, projetos] = await Promise.all([parametros.empresaDoLogin().catch(() => null), parametros.sistema().catch(() => ({})), comProjetos()]);
		const filtroEmpresa = acesso.filiais ? (acesso.filiais.length ? `AND FILIAL IN (${acesso.filiais.map(Number).join(',')})` : 'AND 1 = 0') : '';
		const [empresas, centros] = await Promise.all([
			b.consultar(`SELECT FILIAL AS filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(NOME_REDUZ)) AS nome FROM ${b.PRI()}.empresas
				WHERE IFNULL(ATIVO, 'S') = 'S' ${filtroEmpresa} ORDER BY FILIAL`),
			b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.centro_custo WHERE CODIGO > 0 ORDER BY NOME`),
		]);
		const filialLogin = empresa ? Number(empresa.filial) || 0 : 0;
		const exigirEmpresa = String(sistema.EXIGIR_EMPRESA || '').toUpperCase() === 'S';
		res.json({
			ano: new Date().getFullYear(), empresas, centros, com_projetos: projetos,
			filial_login: empresas.some((e) => Number(e.filial) === filialLogin) ? filialLogin : 0,
			exigir_empresa: exigirEmpresa,
			somente_resultado: String(sistema.EXIBIR_CONTASRESULTADOCENARIO || '').toUpperCase() === 'S',
			teto_ativo: String(sistema.ATIVAR_TETO_GASTOS || '').toUpperCase() === 'S',
			todas_empresas: !acesso.filiais,
		});
	} catch (erro) {
		responderErro(res, erro, 'preparar o cadastro do cenário');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const sistema = await parametros.sistema().catch(() => ({}));
		const cenario = await cenarios.ler(codigoDe(req.params.id), await acessoDe(req), { somenteResultado: String(sistema.EXIBIR_CONTASRESULTADOCENARIO || '').toUpperCase() === 'S' });
		if (!cenario) return res.status(404).json({ message: 'Cenário não encontrado.' });
		res.json({ ...cenario, com_projetos: await comProjetos() });
	} catch (erro) {
		responderErro(res, erro, 'carregar o cenário');
	}
};

module.exports.resumo = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await cenarios.resumo(codigoDe(req.params.id), await acessoDe(req));
		if (!r) return res.status(404).json({ message: 'Cenário não encontrado.' });
		res.json({ ...r, com_projetos: await comProjetos() });
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do cenário');
	}
};

module.exports.create = async function (req, res) {
	if (!await permitido(req, res, 'novo')) return;
	try {
		const acesso = await acessoDe(req);
		const codigo = await cenarios.incluir(req.body || {}, acesso, { comProjetos: await comProjetos() });
		const depois = await cenarios.cabecalho(codigo, acesso);
		const origem = codigoDe(req.body && req.body.duplicar_de);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(depois), descricao: origem ? `${rotulo(depois)}, cópia do cenário ${origem}` : rotulo(depois) });
		res.status(201).json({ codigo, message: origem ? 'Cenário duplicado com os valores do original.' : 'Cenário cadastrado.' });
	} catch (erro) {
		responderErro(res, erro, 'gravar o cenário');
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const { antes, depois } = await cenarios.alterar(codigoDe(req.params.id), req.body || {}, await acessoDe(req), { comProjetos: await comProjetos() });
		await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: rotulo(depois) });
		res.json({ codigo: antes.codigo, message: 'Cenário alterado.' });
	} catch (erro) {
		responderErro(res, erro, 'alterar o cenário');
	}
};

/** Log da previsão: um campo por conta e mês que mudou ("03.01.001.001 Vendas de produtos - jan"). */
function logPrevisao(mudancas) {
	const antes = {};
	const depois = {};
	const rotulos = {};
	for (const m of mudancas) {
		m.depois.forEach((v, i) => {
			if (v === m.antes[i]) return;
			const chave = `c${m.conta}_${i + 1}`;
			rotulos[chave] = `${m.cod_contabil} ${m.nome} - ${MESES_NOMES[i]}`;
			antes[chave] = b.moeda(m.antes[i]);
			depois[chave] = b.moeda(v);
		});
	}
	return { antes, depois, rotulos };
}

module.exports.previsao = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const { cenario, mudancas } = await cenarios.gravarPrevisao(codigoDe(req.params.id), (req.body || {}).valores, await acessoDe(req));
		if (mudancas.length) {
			const log = logPrevisao(mudancas);
			await auditoria.registrar(req, { ...LOG, ...log, registroId: cenario.codigo, acao: 'A', descricao: `${rotulo(cenario)}: previsão` });
		}
		res.json({ alteradas: mudancas.length, message: mudancas.length ? `Previsão gravada (${mudancas.length} conta${mudancas.length > 1 ? 's' : ''}).` : 'Nenhum valor mudou.' });
	} catch (erro) {
		responderErro(res, erro, 'gravar a previsão do cenário');
	}
};

module.exports.atualizarContas = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const { cenario, incluidas } = await cenarios.atualizarContas(codigoDe(req.params.id), await acessoDe(req));
		if (incluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: cenario.codigo, acao: 'A', antes: { contas: '' }, depois: { contas: `${incluidas} incluída(s) do plano financeiro` }, descricao: rotulo(cenario) });
		}
		res.json({ incluidas, message: incluidas ? `${incluidas} conta${incluidas > 1 ? 's' : ''} do plano financeiro incluída${incluidas > 1 ? 's' : ''} no cenário.` : 'O cenário já tem todas as contas do plano financeiro.' });
	} catch (erro) {
		responderErro(res, erro, 'atualizar as contas do cenário');
	}
};

module.exports.removerConta = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const { cenario, conta } = await cenarios.removerConta(codigoDe(req.params.id), Number(req.params.conta) || 0, await acessoDe(req));
		await auditoria.registrar(req, {
			...LOG, registroId: cenario.codigo, acao: 'A', antes: { contas: `${conta.cod_contabil} ${conta.nome}` }, depois: { contas: '(removida do cenário)' }, descricao: rotulo(cenario),
		});
		res.json({ message: `Conta ${conta.cod_contabil} - ${conta.nome} removida do cenário.` });
	} catch (erro) {
		responderErro(res, erro, 'remover a conta do cenário');
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidos = await cenarios.excluir(codigosDe(req.params.id), await acessoDe(req));
		for (const c of excluidos) await auditoria.registrar(req, { ...LOG, registroId: c.codigo, acao: 'E', antes: paraLog(c), descricao: rotulo(c) });
		res.json({ excluidos: excluidos.length, message: excluidos.length > 1 ? `${excluidos.length} cenários excluídos.` : 'Cenário excluído.' });
	} catch (erro) {
		responderErro(res, erro, 'excluir o cenário');
	}
};

module.exports.PERMISSOES = PERMISSOES;

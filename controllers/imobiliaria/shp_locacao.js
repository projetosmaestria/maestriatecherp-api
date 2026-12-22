const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const locacoes = require('../../services/imobiliaria/shp_locacao');
const filtrosLocacao = require('./shp_locacao_filtros');

/*
 * Shopping > Locações: só a parte HTTP (permissão, empresas liberadas, resposta e auditoria). As regras ficam em
 * services/imobiliaria/shp_locacao.js. A consulta (GET) não é barrada pela permissão, mas segue as empresas liberadas
 * ao usuário (Colaboradores > Liberação de filial).
 */

const PERMISSAO = {
	novo: { codigo: '706.02', funcao: 'Novo (706.02)', acao: 'cadastrar locações do Shopping' },
	alterar: { codigo: '706.03', funcao: 'Alterar (706.03)', acao: 'alterar locações do Shopping' },
	situacao: { codigo: '706.03', funcao: 'Alterar (706.03)', acao: 'ativar ou inativar locações do Shopping' },
	excluir: { codigo: '706.04', funcao: 'Excluir (706.04)', acao: 'excluir locações do Shopping' },
	relatorio: { codigo: '706.05', funcao: 'Relatórios (706.05)', acao: 'emitir o relatório de locações do Shopping' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Shopping &gt; Locações &gt; 706 - Consulta Locação &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, confirmar: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'shp_locacoes',
	entidade: 'Locação do Shopping',
	rotulos: {
		empresa: 'Empresa', locatario: 'Locatário', boxes: 'Boxes', inicio: 'Início', termino: 'Término', agrupar_boleto: 'Agrupar boleto', ativo: 'Ativa', observacao: 'Observação',
	},
};
const simNao = (v) => (v === 'S' ? 'Sim' : 'Não');
const paraLog = (r) => ({
	empresa: `${r.filial}${r.empresa_nome ? ` - ${r.empresa_nome}` : ''}`,
	locatario: `${r.locatario}${r.locatario_nome ? ` - ${r.locatario_nome}` : ''}`,
	boxes: r.boxes_nomes,
	inicio: locacoes.br(r.inicio),
	termino: locacoes.br(r.termino),
	agrupar_boleto: simNao(r.agrupar_boleto),
	ativo: simNao(r.ativo),
	observacao: r.observacao,
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho(permissao)}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof locacoes.ErroLocacao) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Locações do Shopping: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const filtroFilial = (req) => filiais.condicao(req, 'L.ID_FILIAL');
/** Títulos do contas a receber só para quem consulta Recebimentos. */
const verTitulos = (req) => helper.verificarPermissao('102.01', req.userId);

/** GET /shp_locacao — listagem. */
module.exports.index = async function (req, res) {
	try {
		res.json(await locacoes.listar(req.query, { permitido: await filtrosLocacao.permitido(req), filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as locações');
	}
};

/** GET /shp_locacao/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosLocacao.catalogo(req, res);

/** GET /shp_locacao/opcoes — empresas liberadas e a do login (já escolhida na locação nova). */
module.exports.opcoes = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosLocacao.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		const padrao = doLogin && empresas.some((e) => e.filial === Number(doLogin.filial)) ? Number(doLogin.filial) : (empresas.length === 1 ? empresas[0].filial : 0);
		res.json({ empresas, padrao });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /shp_locacao/relatorio?modelo=box|locatario|proprietario — linhas do relatório. Exige 706.05. */
module.exports.relatorio = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.relatorio)) return;
		res.json(await locacoes.relatorio(req.query, { permitido: await filtrosLocacao.permitido(req), filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'gerar o relatório de locações');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await locacoes.lerOuFalhar(locacoes.codigoReal(req.params.id), await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar a locação');
	}
};

/** GET /shp_locacao/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await locacoes.resumo(req.params.id, { filtroFilial: await filtroFilial(req), verTitulos: await verTitulos(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo da locação');
	}
};

/** POST /shp_locacao — nova locação. Exige 706.02. */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { registro, avisos } = await locacoes.incluir(req.body, { liberadas: await filiais.permitidas(req), usuario: req.userId });
		await auditoria.registrar(req, { ...LOG, registroId: registro.numero, acao: 'I', depois: paraLog(registro), descricao: locacoes.descrever(registro) });
		res.status(201).json({ ...registro, avisos });
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a locação');
	}
};

/** PUT /shp_locacao/:id — altera (a situação muda em /situacao). Exige 706.03. */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await locacoes.alterar(req.params.id, req.body, { filtroFilial: await filtroFilial(req), liberadas: await filiais.permitidas(req), usuario: req.userId });
		await auditoria.registrar(req, { ...LOG, registroId: depois.numero, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: locacoes.descrever(depois) });
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar a locação');
	}
};

/** PUT /shp_locacao/:id/situacao — { ativo: S|N, confirmar: S }. Exige 706.03. */
module.exports.situacao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.situacao)) return;
		const corpo = req.body || {};
		if (!['S', 'N'].includes(corpo.ativo)) return res.status(422).json({ message: 'Informe a situação (S ou N).', erros: ['Informe a situação (S ou N).'] });
		const { antes, depois, avisos } = await locacoes.mudarSituacao(req.params.id, corpo.ativo, {
			filtroFilial: await filtroFilial(req), usuario: req.userId, confirmar: corpo.confirmar === 'S', verTitulos: await verTitulos(req),
		});
		if (antes.ativo !== depois.ativo) {
			await auditoria.registrar(req, { ...LOG, registroId: depois.numero, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: locacoes.descrever(depois) });
		}
		res.json({ ...depois, avisos, message: `Locação ${depois.numero} ${depois.ativo === 'S' ? 'ativada' : 'inativada'}.` });
	} catch (erro) {
		responderErro(res, erro, 'mudar a situação da locação');
	}
};

/** DELETE /shp_locacao/:id — um ou vários números separados por vírgula, tudo ou nada. Exige 706.04. */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await locacoes.excluir(req.params.id, { filtroFilial: await filtroFilial(req), usuario: req.userId });
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.numero, acao: 'E', antes: paraLog(r), descricao: locacoes.descrever(r) });
		res.json({ message: excluidas.length === 1 ? `Locação ${excluidas[0].numero} excluída.` : `${excluidas.length} locações excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) locação(ões)');
	}
};

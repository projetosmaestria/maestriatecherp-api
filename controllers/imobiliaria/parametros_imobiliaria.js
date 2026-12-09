const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../services/imobiliaria/parametros_imobiliaria');
const locacaoFiltros = require('./locacao_filtros');
const parametrosCliente = require('../../utils/parametros_cliente');

/*
 * Imobiliária > Parâmetros gerais: só a parte HTTP (permissão, empresas liberadas, leitura da requisição, resposta,
 * auditoria e log do desktop). Regras em services/imobiliaria/parametros_imobiliaria.js.
 *
 * Permissão, como o desktop (menu Parâmetros gerais): 460.01 (460 - Parâmetros, Acessar) para consultar e gravar.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Parâmetros Gerais > 460 - Parâmetros (IMOBILIARIA-TREEVIEW.TRV)
const PERMISSAO = { codigo: '460.01', funcao: 'Acessar (460.01)' };
const CAMINHO = `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Parâmetros Gerais &gt; 460 - Parâmetros &gt; Marcar ${PERMISSAO.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };
const LOG = { tabela: 'contabil_param_imobiliaria', entidade: 'Parâmetros gerais da Imobiliária', rotulos: parametros.ROTULOS };

async function barrar(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para consultar e alterar os parâmetros gerais da imobiliária.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: PERMISSAO.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof parametros.ErroParametros) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Parâmetros da Imobiliária: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const acessoDe = async (req) => ({ filiais: await filiais.permitidas(req) });

/** Parâmetro "Exigir empresa" (principal.parametros.EXIGIR_EMPRESA): com S, a tela abre na empresa do login. */
async function exigirEmpresa() {
	try {
		const [p] = await principal.query('SELECT EXIGIR_EMPRESA e FROM parametros LIMIT 1', { type: QueryTypes.SELECT });
		return p && p.e === 'S';
	} catch (e) {
		return false;
	}
}

/** GET /parametros_imobiliaria/opcoes — empresas liberadas, a empresa inicial e o catálogo da tela. */
module.exports.opcoes = async function (req, res) {
	try {
		if (await barrar(req, res)) return;
		const [empresas, exigir, doLogin] = await Promise.all([
			locacaoFiltros.empresasLiberadas(req), exigirEmpresa(), parametrosCliente.empresaDoLogin().catch(() => null),
		]);
		const login = doLogin ? Number(doLogin.filial) || 0 : 0;
		// Com "Exigir a empresa nos cadastros", a tela abre na empresa do login, como o desktop (se ela for liberada)
		const inicial = exigir && empresas.some((e) => e.filial === login) ? login : (empresas.length === 1 ? empresas[0].filial : 0);
		res.json({ empresas, exigir_empresa: exigir ? 'S' : 'N', filial_inicial: inicial, ...parametros.catalogo() });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /parametros_imobiliaria/:filial — os parâmetros da empresa (vazios, com existe = false, se ainda não tem). */
module.exports.ler = async function (req, res) {
	try {
		if (await barrar(req, res)) return;
		res.json(await parametros.ler(req.params.filial, await acessoDe(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar os parâmetros da empresa');
	}
};

/**
 * PUT /parametros_imobiliaria/:filial { servicos: { locacao, ... }, contas: { aluguel_propria_debito, ... },
 * opcoes: { repasse_com_juros: 'S', ... }, historicos: [{ servico, historico, operacao: 'B'|'P' }],
 * extras: [{ servico, debito, credito }] } — inclui (empresa sem parâmetros) ou altera, com a auditoria e o log do desktop.
 */
module.exports.gravar = async function (req, res) {
	try {
		if (await barrar(req, res)) return;
		const r = await parametros.gravar(req.params.filial, req.body || {}, await acessoDe(req));
		const descricao = `Filial: ${r.empresa.filial} ${r.empresa.nome}`;
		await auditoria.registrar(req, {
			...LOG, registroId: r.empresa.filial, acao: r.acao, descricao,
			antes: r.acao === 'I' ? null : parametros.paraLog(r.antes), depois: parametros.paraLog(r.depois),
		});
		// Mesmo texto do desktop (u_cadastroParametrosImobiliaria.btnGravarClick)
		await auditoria.logDesktop(req, r.acao === 'I' ? '1' : '2', `PARAMETROS IMOBILIARIA - ${r.acao === 'I' ? 'inclusão' : 'alteração'} ${descricao}`);
		res.json({ ...r.depois, message: r.acao === 'I' ? 'Parâmetros da empresa incluídos.' : 'Parâmetros da empresa alterados.' });
	} catch (erro) {
		responderErro(res, erro, 'gravar os parâmetros da empresa');
	}
};

module.exports._interno = { PERMISSAO, CAMINHO };

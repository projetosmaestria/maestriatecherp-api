const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const correcoes = require('../../services/contabil/correcao_inventario');
const inventarios = require('../../services/contabil/inventario');
const movimento = require('../../services/estoque/movimento');
const filtrosCorrecao = require('./correcao_inventario_filtros');

/*
 * Contábil e Escrita > Inventário > Correção inventário SPED: só a parte HTTP (permissão, leitura da requisição,
 * resposta e auditoria). As regras ficam em services/contabil/correcao_inventario.js e a gravação dos movimentos na
 * rotina única de estoque.
 *
 * Permissões como no desktop (096 - Inventários, a mesma da tela de inventários): .01 abre a tela, .02 inclui (Novo),
 * .03 altera, .04 exclui e .05 relatórios (exportação, no front). A consulta (GET) não é barrada aqui, como nas demais
 * telas do contábil; o front barra a tela sem a .01.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; 096 - Inventários';
const permissao = (codigo, funcao, acao) => ({ codigo, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})`, acao });
const PERMISSAO = {
	novo: permissao('096.02', 'Novo', 'incluir correções do inventário SPED'),
	alterar: permissao('096.03', 'Alterar', 'alterar correções do inventário SPED'),
	excluir: permissao('096.04', 'Excluir', 'excluir correções do inventário SPED'),
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, bloqueado: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'correcao_inventario_sped',
	entidade: 'Lançamento de correção do inventário SPED',
	rotulos: {
		inventario: 'Inventário', produto: 'Produto', ent_sai: 'Entrada/Saída', quantidade: 'Quantidade para correção',
		unidade: 'Unidade', data_mvto: 'Data da correção', item: 'Item',
	},
};

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`,
		permissao: p.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof inventarios.ErroInventario) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	if (movimento.responderErro(res, erro)) return res;
	console.error(`Correção do inventário SPED: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const registrar = (req, registro, acao, dados) => auditoria.registrar(req, {
	...LOG, registroId: registro.codigo, descricao: correcoes.descrever(registro, { semNumero: true }), acao, ...dados,
});

/** GET /contabil_correcao_inventario — listagem (texto, filial, inventario, ent_sai, data_inicial, data_final, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await correcoes.listar(req, req.query, { permitido: await filtrosCorrecao.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as correções do inventário');
	}
};

/** GET /contabil_correcao_inventario/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosCorrecao.catalogo(req, res);

/** GET /contabil_correcao_inventario/opcoes — empresas liberadas, casas decimais e o último inventário encerrado. */
module.exports.opcoes = async function (req, res) {
	try {
		res.json(await correcoes.opcoes(req));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /contabil_correcao_inventario/produto?inventario=&produto= — o produto como item do inventário. */
module.exports.produto = async function (req, res) {
	try {
		res.json(await correcoes.produtoDoInventario(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar o produto do inventário');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await correcoes.ler(req, req.params.id));
	} catch (erro) {
		responderErro(res, erro, 'carregar o lançamento');
	}
};

/** POST /contabil_correcao_inventario — inclui o lançamento. */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { depois } = await correcoes.gravar(req, req.body);
		await registrar(req, depois, 'I', { depois: correcoes.paraLog(depois) });
		res.status(201).json({ message: `Correção do produto ${depois.produto} gravada no inventário ${depois.inventario}.`, codigo: depois.codigo, registro: depois });
	} catch (erro) {
		responderErro(res, erro, 'gravar a correção do inventário');
	}
};

/** PUT /contabil_correcao_inventario/:id — altera o lançamento. */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await correcoes.gravar(req, req.body, req.params.id);
		await registrar(req, depois, 'A', { antes: correcoes.paraLog(antes), depois: correcoes.paraLog(depois) });
		res.json({ message: `Correção do produto ${depois.produto} alterada.`, codigo: depois.codigo, registro: depois });
	} catch (erro) {
		responderErro(res, erro, 'alterar a correção do inventário');
	}
};

/** DELETE /contabil_correcao_inventario/:ids — um ou vários lançamentos (separados por vírgula), tudo ou nada. */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await correcoes.excluir(req, req.params.ids);
		for (const r of excluidos) await registrar(req, r, 'E', { antes: correcoes.paraLog(r) });
		res.json({ message: excluidos.length === 1 ? `Lançamento ${excluidos[0].codigo} excluído.` : `${excluidos.length} lançamentos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) lançamento(s)');
	}
};

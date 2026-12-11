const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const historicos = require('../../services/contabil/historico');
const filtrosHistorico = require('./historico_filtros');

/*
 * Contábil > Histórico contábil: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria). As regras
 * ficam em services/contabil/historico.js. Permissão como no desktop: a 172.01 (Histórico Contábil > Acessar) abre a
 * tela e libera incluir, alterar e excluir (o desktop não tem outra função no cadastro). A consulta (GET) não é
 * barrada na API: o histórico também é escolhido nos lançamentos, nos lotes e nas contas movimento.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil';
const PERMISSAO = { codigo: '172.01', caminho: `${CAMINHO} &gt; 172 - Histórico Contábil &gt; Marcar Acessar (172.01)`, acao: 'cadastrar, alterar ou excluir históricos contábeis' };
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'contabil_historico',
	entidade: 'Histórico contábil',
	rotulos: { descricao: 'Descrição', cod_relacional: 'Código relacional', imprimir_descricao: 'Imprimir descrição antes do complemento' },
};
const paraLog = (r) => ({ descricao: r.descricao, cod_relacional: r.cod_relacional, imprimir_descricao: r.imprimir_descricao === 'S' ? 'Sim' : 'Não' });

/** 403 com o caminho da permissão; null quando o usuário pode gravar. */
async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${PERMISSAO.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSAO.caminho}</small>`,
		permissao: PERMISSAO.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof historicos.ErroHistorico) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Histórico contábil: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /contabil_historico — listagem (texto, imprimir_descricao, em_uso, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await historicos.listar(req, req.query, { permitido: await filtrosHistorico.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os históricos');
	}
};

/** GET /contabil_historico/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosHistorico.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await historicos.ler(req, Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o histórico');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const { registro, aviso } = await historicos.incluir(req, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: registro.numero, acao: 'I', depois: paraLog(registro), descricao: historicos.descrever(registro) });
		res.status(201).json({ ...registro, aviso });
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o histórico');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const { antes, depois, aviso } = await historicos.alterar(req, req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.numero, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: historicos.descrever(depois) });
		res.json({ ...depois, aviso });
	} catch (erro) {
		responderErro(res, erro, 'alterar o histórico');
	}
};

/** DELETE /contabil_historico/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const excluidos = await historicos.excluir(req, req.params.id);
		for (const historico of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: historico.numero, acao: 'E', antes: paraLog(historico), descricao: historicos.descrever(historico) });
		}
		res.json({ message: excluidos.length === 1 ? `Histórico "${excluidos[0].descricao}" excluído.` : `${excluidos.length} históricos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) histórico(s)');
	}
};

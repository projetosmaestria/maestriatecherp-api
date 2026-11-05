const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const tipos = require('../../services/imobiliaria/tipo_administracao');
const filtrosTipo = require('./tipo_administracao_filtros');

/*
 * Imobiliária > Cadastros > Tipos de administração: só a parte HTTP (permissão, empresas liberadas, leitura da
 * requisição, resposta e auditoria). As regras ficam em services/imobiliaria/tipo_administracao.js. A consulta
 * (GET) não é barrada pela permissão: a lista de tipos também serve ao cadastro de imóveis. Ela segue as empresas
 * liberadas ao usuário (Colaboradores > Liberação de filial).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Cadastros > 444 - Tipo de Loja/Box
const PERMISSAO = {
	novo: { codigo: '444.02', funcao: 'Novo (444.02)', acao: 'cadastrar' },
	alterar: { codigo: '444.03', funcao: 'Alterar (444.03)', acao: 'alterar' },
	excluir: { codigo: '444.04', funcao: 'Excluir (444.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Cadastros &gt; 444 - Tipo de Loja/Box';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'box_tipoadmin',
	entidade: 'Tipo de administração',
	rotulos: {
		tipo: 'Tipo',
		empresa: 'Empresa',
		aluguel_gerar_receber: 'Aluguéis: gerar contas a receber',
		aluguel_contabilizar_recebimento: 'Aluguéis: contabilizar o recebimento',
		repasse_gerar: 'Gerar repasse do aluguel',
		repasse_contabilizar_pagamento: 'Repasse: contabilizar a baixa do pagamento',
		taxa_contabilizar_repasse: 'Repasse: contabilizar a baixa da taxa de administração',
	},
};
const simNao = (v) => (v === 'S' ? 'Sim' : 'Não');
const paraLog = (t) => ({
	tipo: t.tipo_nome,
	empresa: `${t.filial}${t.empresa_nome ? ` - ${t.empresa_nome}` : ''}`,
	...Object.fromEntries(tipos.SN.map((c) => [c, simNao(t[c])])),
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} tipos de administração.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof tipos.ErroTipoAdministracao) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Tipos de administração: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /tipo_administracao — listagem (texto, tipo, filial, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await tipos.listar(req.query, { permitido: await filtrosTipo.permitido(req), liberadas: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os tipos de administração');
	}
};

/** GET /tipo_administracao/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosTipo.catalogo(req, res);

/** GET /tipo_administracao/empresas — empresas liberadas, com os tipos que cada uma já tem e a empresa do login. */
module.exports.empresas = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosTipo.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		res.json(await tipos.empresasDoFormulario(empresas, doLogin && doLogin.filial));
	} catch (erro) {
		responderErro(res, erro, 'carregar as empresas');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await tipos.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0, await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o tipo de administração');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const tipo = await tipos.incluir(req.body, { liberadas: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: tipo.codigo, acao: 'I', depois: paraLog(tipo), descricao: tipos.descrever(tipo) });
		res.status(201).json(tipo);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o tipo de administração');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await tipos.alterar(req.params.id, req.body, { liberadas: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: tipos.descrever(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o tipo de administração');
	}
};

/** DELETE /tipo_administracao/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await tipos.excluir(req.params.id, { liberadas: await filiais.permitidas(req) });
		for (const tipo of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: tipo.codigo, acao: 'E', antes: paraLog(tipo), descricao: tipos.descrever(tipo) });
		}
		res.json({ message: excluidos.length === 1 ? `Tipo ${tipos.descrever(excluidos[0])} excluído.` : `${excluidos.length} tipos de administração excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) tipo(s) de administração');
	}
};

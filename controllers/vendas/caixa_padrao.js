const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const caixas = require('../../services/vendas/caixa_padrao');
const filtrosCaixa = require('./caixa_padrao_filtros');

/*
 * Vendas > Cadastros > Caixas padronizadas: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/vendas/caixa_padrao.js. GET /caixa_padrao/ativas (lista para escolher a caixa do volume
 * na conferência do SAX Separação) não exige a permissão do cadastro.
 */

// Cadastros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Separação de Pedido > 1036 - Caixas padronizadas
const PERMISSAO = {
	consultar: { codigo: '1036.01', funcao: 'Consultar (1036.01)', acao: 'consultar' },
	novo: { codigo: '1036.02', funcao: 'Novo (1036.02)', acao: 'cadastrar' },
	alterar: { codigo: '1036.03', funcao: 'Alterar (1036.03)', acao: 'alterar' },
	excluir: { codigo: '1036.04', funcao: 'Excluir (1036.04)', acao: 'excluir' },
	relatorios: { codigo: '1036.05', funcao: 'Relatórios (1036.05)', acao: 'exportar' },
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Separação de Pedido &gt; 1036 - Caixas padronizadas';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'caixa_padrao',
	entidade: 'Caixa padronizada',
	rotulos: {
		empresa_nome: 'Empresa', codigo: 'Código / número', nome: 'Nome / modelo', comprimento: 'Comprimento (cm)',
		largura: 'Largura (cm)', altura: 'Altura (cm)', tara: 'Peso da caixa vazia (kg)', ativo: 'Ativa',
	},
};
const paraLog = ({ id, empresa_id, medidas, volume_litros, data_cadastro, data_alteracao, ...campos }) => campos;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} caixas padronizadas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof caixas.ErroCaixaPadrao) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Caixas padronizadas: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /caixa_padrao — listagem (texto, empresa, ativo, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		// Sem paginação = exportação (XLSX, CSV e PDF): exige Relatórios
		if (String(req.query.limit) === '-1' && await barrarSemPermissao(req, res, PERMISSAO.relatorios)) return;
		res.json(await caixas.listar(req.query, { permitido: await filtrosCaixa.permitido(req), req }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as caixas padronizadas');
	}
};

/** GET /caixa_padrao/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = async function (req, res) {
	if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
	return filtrosCaixa.catalogo(req, res);
};

/** GET /caixa_padrao/ativas?empresa=<filial> — caixas ativas da empresa (SAX Separação; sem a permissão do cadastro). */
module.exports.ativas = async function (req, res) {
	try {
		const empresa = req.query.empresa ?? req.query.empresa_id;
		const data = await caixas.ativas(empresa, req);
		res.json({ empresa: parseInt(empresa, 10), total: data.length, data });
	} catch (erro) {
		responderErro(res, erro, 'carregar as caixas padronizadas da empresa');
	}
};

module.exports.read = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await caixas.ler(req.params.id, req));
	} catch (erro) {
		responderErro(res, erro, 'carregar a caixa padronizada');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const caixa = await caixas.incluir(req.body, req);
		await auditoria.registrar(req, { ...LOG, registroId: caixa.id, acao: 'I', depois: paraLog(caixa), descricao: caixa.nome });
		res.status(201).json(caixa);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a caixa padronizada');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await caixas.alterar(req.params.id, req.body, req);
		await auditoria.registrar(req, { ...LOG, registroId: depois.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.nome });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a caixa padronizada');
	}
};

/** DELETE /caixa_padrao/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as já usadas em volumes). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await caixas.excluir(req.params.id, req);
		for (const caixa of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: caixa.id, acao: 'E', antes: paraLog(caixa), descricao: caixa.nome });
		}
		res.json({ message: excluidas.length === 1 ? `Caixa ${excluidas[0].nome} excluída.` : `${excluidas.length} caixas padronizadas excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) caixa(s) padronizada(s)');
	}
};

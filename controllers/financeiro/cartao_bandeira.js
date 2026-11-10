const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bandeiras = require('../../services/financeiro/cartao_bandeira');
const filtrosBandeira = require('./cartao_bandeira_filtros');

/*
 * Financeiro > Cadastros > Redes e bandeiras de cartão: só a parte HTTP (permissão, leitura da requisição, resposta
 * e auditoria). As regras ficam em services/financeiro/cartao_bandeira.js. As consultas (GET) não são barradas: as
 * redes e bandeiras também servem aos cartões das contas movimento.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Financeiro > Cadastros > 1025 - Redes e bandeiras de cartão
// (o desktop não tem permissão para esta tela)
const PERMISSAO = {
	novo: { codigo: '1025.02', funcao: 'Novo (1025.02)', acao: 'cadastrar' },
	alterar: { codigo: '1025.03', funcao: 'Alterar (1025.03)', acao: 'alterar' },
	excluir: { codigo: '1025.04', funcao: 'Excluir (1025.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1025 - Redes e bandeiras de cartão';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG_BANDEIRA = { tabela: 'ct_cartao_bandeira', entidade: 'Bandeira de cartão', rotulos: { nome: 'Bandeira', rede: 'Rede', tipo: 'Tipo' } };
const LOG_REDE = { tabela: 'ct_cartao_rede', entidade: 'Rede de cartão', rotulos: { nome: 'Nome da rede' } };
const bandeiraParaLog = (b) => ({ nome: b.nome, rede: b.rede || '(sem rede)', tipo: b.tipo_descricao });
const redeParaLog = (r) => ({ nome: r.nome });
const descricaoBandeira = (b) => `${b.nome} (${b.tipo_descricao}${b.rede ? ` · ${b.rede}` : ', sem rede'})`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao, objeto) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} ${objeto}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof bandeiras.ErroBandeira) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Redes e bandeiras de cartão: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

// ----------------------------------------------------------------------------------------------- bandeiras

/** GET /cartao_bandeira — listagem (texto, rede, tipo, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await bandeiras.listar(req.query, { permitido: await filtrosBandeira.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as bandeiras de cartão');
	}
};

/** GET /cartao_bandeira/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosBandeira.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await bandeiras.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a bandeira de cartão');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo, 'bandeiras de cartão')) return;
		const bandeira = await bandeiras.incluir(req.body);
		await auditoria.registrar(req, { ...LOG_BANDEIRA, registroId: bandeira.codigo, acao: 'I', depois: bandeiraParaLog(bandeira), descricao: descricaoBandeira(bandeira) });
		res.status(201).json(bandeira);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a bandeira de cartão');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar, 'bandeiras de cartão')) return;
		const { antes, depois } = await bandeiras.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG_BANDEIRA, registroId: depois.codigo, acao: 'A', antes: bandeiraParaLog(antes), depois: bandeiraParaLog(depois), descricao: descricaoBandeira(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a bandeira de cartão');
	}
};

/** DELETE /cartao_bandeira/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em cartões). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir, 'bandeiras de cartão')) return;
		const excluidas = await bandeiras.excluir(req.params.id);
		for (const bandeira of excluidas) {
			await auditoria.registrar(req, { ...LOG_BANDEIRA, registroId: bandeira.codigo, acao: 'E', antes: bandeiraParaLog(bandeira), descricao: descricaoBandeira(bandeira) });
		}
		res.json({ message: excluidas.length === 1 ? `Bandeira ${descricaoBandeira(excluidas[0])} excluída.` : `${excluidas.length} bandeiras excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) bandeira(s) de cartão');
	}
};

// --------------------------------------------------------------------------------------------------- redes

/** GET /cartao_bandeira/redes — redes em ordem alfabética, com a quantidade de bandeiras. */
module.exports.redes = async function (req, res) {
	try {
		res.json(await bandeiras.listarRedes());
	} catch (erro) {
		responderErro(res, erro, 'carregar as redes de cartão');
	}
};

module.exports.criarRede = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo, 'redes de cartão')) return;
		const rede = await bandeiras.incluirRede(req.body);
		await auditoria.registrar(req, { ...LOG_REDE, registroId: rede.codigo, acao: 'I', depois: redeParaLog(rede), descricao: rede.nome });
		res.status(201).json(rede);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a rede de cartão');
	}
};

module.exports.alterarRede = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar, 'redes de cartão')) return;
		const { antes, depois } = await bandeiras.alterarRede(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG_REDE, registroId: depois.codigo, acao: 'A', antes: redeParaLog(antes), depois: redeParaLog(depois), descricao: depois.nome });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a rede de cartão');
	}
};

module.exports.excluirRede = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir, 'redes de cartão')) return;
		const rede = await bandeiras.excluirRede(req.params.id);
		await auditoria.registrar(req, { ...LOG_REDE, registroId: rede.codigo, acao: 'E', antes: redeParaLog(rede), descricao: rede.nome });
		res.json({ message: `Rede ${rede.nome} excluída.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a rede de cartão');
	}
};

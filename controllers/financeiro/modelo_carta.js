const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const xkeychat = require('../../services/integracao/xkeychat');
const modelos = require('../../services/financeiro/cobranca/modelo_carta');
const filtrosModelo = require('./modelo_carta_filtros');

/*
 * Financeiro > Modelos de carta de cobrança: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/financeiro/cobranca/modelo_carta.js.
 *
 * Permissão 110 (Aba Financeiro > Configurações > 110 - Configurar Carta de Cobrança), separada por função em 14/11/2026
 * (script_carta_cobranca_ajustes.sql): 110.01 Acessar (consultar), .02 Novo, .03 Alterar, .04 Excluir e .05 Relatórios
 * (a exportação é feita pelo front, que confere a .05). O desktop só confere a 110.01 (uMenuSax.pas linha 3079 e
 * u_menuconfiguracao.pas linha 307). A tela de Cobranças escolhe o modelo por GET /cobranca/cartas (113.01), que não
 * passa por aqui.
 */

const PERMISSAO = { consultar: '110.01', novo: '110.02', alterar: '110.03', excluir: '110.04', relatorios: '110.05' };
const NOME_FUNCAO = { '110.01': 'Acessar', '110.02': 'Novo', '110.03': 'Alterar', '110.04': 'Excluir', '110.05': 'Relatórios' };
const caminhoPermissao = (codigo) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Configurações &gt; 110 - Configurar Carta de Cobrança &gt; Marcar ${NOME_FUNCAO[codigo]} (${codigo})`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'configuracao_carta_cobranca', entidade: 'Modelo de carta de cobrança',
	rotulos: {
		descricao: 'Descrição', empresa: 'Empresa', formato: 'Formato', texto: 'Texto da carta', modelo: 'Modelo aprovado do MaestriaTech Chat',
		canal: 'Canal do MaestriaTech Chat', variaveis: 'Variáveis do modelo', anexo: 'Anexo', situacao: 'Situação',
	},
};
function paraLog(m) {
	const log = { descricao: m.descricao, empresa: `${m.filial}${m.empresa_nome ? ` - ${m.empresa_nome}` : ''}`, formato: m.formato_nome, situacao: m.ativo === false ? 'Inativo' : 'Ativo' };
	if (m.modelo_aprovado) {
		Object.assign(log, {
			modelo: m.template_nome || m.template_id, canal: m.canal_id, anexo: m.anexo_nome,
			variaveis: m.variaveis.map((v) => `${v.id} = ${v.valor}`).join('; '),
		});
	} else log.texto = m.texto;
	return log;
}

/** 403 com o caminho da permissão da função; null quando o usuário pode. */
async function barrarSemPermissao(req, res, acao, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} modelos de carta de cobrança.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminhoPermissao(codigo)}</small>`,
		permissao: codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof modelos.ErroModeloCarta) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Modelos de carta de cobrança: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /modelo_carta — listagem (texto, filial, formato, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'consultar', PERMISSAO.consultar)) return;
		res.json(await modelos.listar(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar os modelos de carta de cobrança');
	}
};

/** GET /modelo_carta/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosModelo.catalogo(req, res);

/** GET /modelo_carta/variaveis — variáveis da carta (marcadores do desktop) e formatos/anexos. */
module.exports.variaveis = function (req, res) {
	res.json({ grupos: modelos.VARIAVEIS, formatos: modelos.FORMATOS, anexos: modelos.ANEXOS });
};

/**
 * GET /modelo_carta/xkeychat?filial=&formato= — canais e modelos aprovados (ativos) do XKEYchat da empresa, filtrados pelo
 * tipo do canal do formato. Sem o XKEYchat ativo: { ativo: false, message }.
 */
module.exports.xkeychat = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'consultar', PERMISSAO.consultar)) return;
		const filial = Number(req.query.filial) || 0;
		if (!filial || !(await filiais.liberada(req, filial))) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).' });
		if (!(await xkeychat.ativo(filial))) {
			return res.json({ ativo: false, canais: [], modelos: [], message: `O MaestriaTech Chat não está ativo para a empresa ${filial} (Parâmetros > Integrações > MaestriaTech Chat). Os modelos aprovados são buscados nele.` });
		}
		let conf;
		try { conf = await xkeychat.confAtiva(filial); } catch (erro) { return res.status(409).json({ message: erro.message, canais: [], modelos: [] }); }
		const [canais, templates] = await Promise.all([xkeychat.canais(conf), xkeychat.templates(conf)]);
		const formato = String(req.query.formato || '');
		res.json({ ativo: true, canais, modelos: modelos.TIPOS_CANAL[formato] ? modelos.templatesDoFormato(templates, canais, formato) : templates.filter((x) => x.ativo !== false) });
	} catch (erro) {
		if (erro instanceof xkeychat.ErroXkeychat) return res.status(erro.desligado ? 409 : 502).json({ message: `XKEYchat: ${erro.message}`, canais: [], modelos: [] });
		responderErro(res, erro, 'consultar o MaestriaTech Chat');
	}
};

/** POST /modelo_carta/previa — { filial, formato, texto, variaveis, template_texto } montado com um título fictício. */
module.exports.previa = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'consultar', PERMISSAO.consultar)) return;
		res.json(await modelos.previa(req, req.body || {}));
	} catch (erro) {
		responderErro(res, erro, 'montar a prévia');
	}
};

module.exports.read = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'consultar', PERMISSAO.consultar)) return;
		res.json(await modelos.detalhar(req, req.params.id));
	} catch (erro) {
		responderErro(res, erro, 'carregar o modelo de carta de cobrança');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'cadastrar', PERMISSAO.novo)) return;
		const m = await modelos.incluir(req, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: m.id, acao: 'I', depois: paraLog(m), descricao: m.descricao });
		res.status(201).json(m);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o modelo de carta de cobrança');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'alterar', PERMISSAO.alterar)) return;
		const { antes, depois } = await modelos.alterar(req, req.params.id, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: depois.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o modelo de carta de cobrança');
	}
};

/** DELETE /modelo_carta/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'excluir', PERMISSAO.excluir)) return;
		const excluidos = await modelos.excluir(req, req.params.id);
		for (const m of excluidos) await auditoria.registrar(req, { ...LOG, registroId: m.id, acao: 'E', antes: paraLog(m), descricao: m.descricao });
		res.json({ message: excluidos.length === 1 ? `Modelo "${excluidos[0].descricao}" excluído.` : `${excluidos.length} modelos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) modelo(s) de carta de cobrança');
	}
};

module.exports._interno = { PERMISSAO, caminhoPermissao, paraLog };

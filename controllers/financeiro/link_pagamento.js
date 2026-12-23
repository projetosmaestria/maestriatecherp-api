const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/financeiro/link_pagamento');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const { ErroAgrupamento } = require('../../services/financeiro/agrupamento');
const historicoCobranca = require('../../services/financeiro/cobranca/historico');
const filtrosLink = require('./link_pagamento_filtros');

/*
 * Financeiro > Recebimentos > Links de pagamento: só a parte HTTP (permissão, escopo de empresas, resposta e auditoria).
 * As regras ficam em services/financeiro/link_pagamento (consulta, situação no gateway/Sicredi, efetivação, exclusão e envio).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Financeiro > Recebimentos > 1027 - Links de pagamento
// (o desktop abre a tela sem permissão)
const PERMISSAO = {
	consultar: { codigo: '1027.01', funcao: 'Consultar (1027.01)', acao: 'consultar' },
	atualizar: { codigo: '1027.02', funcao: 'Atualizar situação e efetivar (1027.02)', acao: 'atualizar a situação e efetivar' },
	enviar: { codigo: '1027.03', funcao: 'Enviar ao cliente (1027.03)', acao: 'enviar ao cliente' },
	excluir: { codigo: '1027.04', funcao: 'Excluir (1027.04)', acao: 'excluir' },
	cartao: { codigo: '1027.06', funcao: 'Informar cartão do pagamento (1027.06)', acao: 'informar o cartão do pagamento de' },
	gerar: { codigo: '1027.07', funcao: 'Gerar link (1027.07)', acao: 'gerar' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; 1027 - Links de pagamento';

const LOG = { tabela: 'ct_receb_linkpagamento', entidade: 'Link de pagamento' };
const ROTULOS = { situacao: 'Situação', liquidacao: 'Liquidação', cartao: 'Cartão do pagamento', cliente: 'Cliente', titulo: 'Título', orcamento: 'Orçamento', valor: 'Valor cobrado', tipo: 'Tipo' };
const descricao = (l) => `${l.slug}${l.nome_link ? ` - ${l.nome_link}` : ''}`;
const paraLog = (l) => ({
	situacao: servico.SITUACOES[l.status] || l.status, tipo: servico.NOMES_SERVICO[l.servico || (l.pix ? 'pix' : 'gateway')], cliente: l.cliente_nome || '',
	titulo: l.ct_receb_id ? String(l.ct_receb_id) : '', orcamento: l.orcamento_id ? String(l.orcamento_id) : '',
	valor: l.valor_cobrado ?? l.valor_link ?? '',
});

async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} links de pagamento.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof servico.ErroLink || erro instanceof ErroBaixa || erro instanceof ErroAgrupamento) {
		const detalhes = Array.isArray(erro.detalhes) ? { detalhes: erro.detalhes } : (erro.detalhes || {});
		return res.status(erro.status || 422).json({ message: erro.message, ...detalhes });
	}
	console.error(`Links de pagamento: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const escopo = (req) => filiais.condicao(req, 'COALESCE(R.FILIAL, O.FILIAL)');
const idDa = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;

/** Detalhe respeitando as empresas liberadas (404 fora delas). */
const detalheVisivel = async (req, id) => servico.consulta.detalhe(id, { escopo: await escopo(req) });

/** GET /link_pagamento — listagem com a contagem por situação. */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await servico.consulta.listar(req.query, { escopo: await escopo(req), permitido: await filtrosLink.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os links de pagamento');
	}
};

/** GET /link_pagamento/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosLink.catalogo(req, res);

/** GET /link_pagamento/:id — detalhe do link. */
module.exports.read = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await detalheVisivel(req, idDa(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o link de pagamento');
	}
};

async function registrarEfetivacao(req, antes, resultado, logs) {
	await servico.logDesktop(req, logs);
	if (!resultado || !resultado.efetivado) return;
	const depois = await servico.consulta.detalhe(antes.id).catch(() => null);
	if (depois) {
		await auditoria.registrar(req, { ...LOG, registroId: antes.id, acao: 'A', antes: { liquidacao: antes.liquidacao_descricao || '' }, depois: { liquidacao: depois.liquidacao_descricao || '' }, rotulos: ROTULOS, descricao: descricao(antes) });
	}
}

/**
 * POST /link_pagamento/:id/atualizar — consulta a situação no XKEY Pagamentos, no PIX Sicredi ou no BB Pay e, se o link foi pago,
 * já efetiva o pagamento (como o desktop). A efetivação pode voltar uma pendência (cartão ou dados dos títulos novos).
 */
module.exports.atualizar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.atualizar)) return;
		const antes = await detalheVisivel(req, idDa(req));
		let situacao = null;
		if (antes.status === 'WAITING') {
			situacao = await servico.efetivacao.atualizar(antes.id);
			if (situacao.mudou) {
				await auditoria.registrar(req, { ...LOG, registroId: antes.id, acao: 'A', antes: { situacao: antes.situacao }, depois: { situacao: servico.SITUACOES[situacao.status] || situacao.status }, rotulos: ROTULOS, descricao: descricao(antes) });
			}
		}
		const status = situacao ? situacao.status : antes.status;
		let efetivacao = null;
		if (status === 'SUCCESS') {
			const logs = [];
			try {
				efetivacao = await servico.efetivacao.efetivar(antes.id, { logs });
			} catch (erro) {
				if (!(erro instanceof servico.ErroLink || erro instanceof ErroBaixa || erro instanceof ErroAgrupamento)) throw erro;
				efetivacao = { efetivado: false, erro: `Pagamento confirmado, mas a efetivação não foi concluída: ${erro.message}` };
			}
			await registrarEfetivacao(req, antes, efetivacao, logs);
		}
		res.json({ situacao: situacao || { status, anterior: antes.status, mudou: false }, efetivacao, link: await servico.consulta.detalhe(antes.id) });
	} catch (erro) {
		responderErro(res, erro, 'atualizar a situação do link de pagamento');
	}
};

/**
 * POST /link_pagamento/:id/efetivar — efetiva o link pago (de novo, depois de falha ou de uma pendência).
 * Corpo: { cartao?: { conta, item } (exige 1027.06), dados_novos?: { tipo_recebimento, plano, centro, projeto, atividade, competencia } }.
 */
module.exports.efetivar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.atualizar)) return;
		const antes = await detalheVisivel(req, idDa(req));
		const corpo = req.body || {};
		if (corpo.cartao && (corpo.cartao.conta || corpo.cartao.item)) {
			if (await barrarSemPermissao(req, res, PERMISSAO.cartao)) return;
			const link = await servico.lerLink(null, antes.id);
			const r = await servico.cartao.definirCartao(null, link, corpo.cartao);
			await auditoria.registrar(req, { ...LOG, registroId: antes.id, acao: 'A', antes: r.antes, depois: r.depois, rotulos: ROTULOS, descricao: descricao(antes) });
			await servico.logDesktop(req, r.log);
		}
		const logs = [];
		let efetivacao;
		try {
			efetivacao = await servico.efetivacao.efetivar(antes.id, { dadosNovos: corpo.dados_novos || null, logs });
		} catch (erro) {
			await servico.logDesktop(req, logs);
			throw erro;
		}
		await registrarEfetivacao(req, antes, efetivacao, logs);
		res.json({ efetivacao, link: await servico.consulta.detalhe(antes.id) });
	} catch (erro) {
		responderErro(res, erro, 'efetivar o link de pagamento');
	}
};

/** POST /link_pagamento/:id/enviar — envia o link ao celular do cliente pelo XKEYchat. */
module.exports.enviar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.enviar)) return;
		const detalhe = await detalheVisivel(req, idDa(req));
		const link = await servico.lerLink(null, detalhe.id);
		const telefone = req.body && req.body.telefone ? String(req.body.telefone).slice(0, 30) : detalhe.cliente_celular;
		const r = await servico.exclusao.enviar(link, telefone, { clienteId: Number(detalhe.cliente) || null, destinatario: detalhe.cliente_nome || '', usuarioId: req.userId });
		await servico.logDesktop(req, `LINK DE PAGAMENTO ${link.id} (SLUG ${link.slug}) ENVIADO PELO WHATSAPP (MaestriaTech Chat, ENVIO ${r.id}) PARA ${r.telefone}`);
		// Histórico de cobrança do título, como o desktop
		if (link.origem === 'RECEBER' && link.ct_receb_id > 0) {
			await historicoCobranca.gravar(req, link.ct_receb_id, `Envio de whatsapp LINK DE PAGAMENTO | ${r.texto} | NA FILA DO MaestriaTech Chat (ENVIO ${r.id})`.replace(/"/g, "'"))
				.catch((erro) => console.error('Link de pagamento: histórico de cobrança não gravado:', erro.message));
		}
		res.json({ message: 'Mensagem na fila de envio do MaestriaTech Chat (acompanhe em Integrações > Envios do MaestriaTech Chat).', telefone: r.telefone, envio: r.id });
	} catch (erro) {
		responderErro(res, erro, 'enviar o link de pagamento');
	}
};

/** DELETE /link_pagamento/:id — um ou vários códigos separados por vírgula; tudo ou nada (409 com os que impedem). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const condicao = await escopo(req);
		const ids = String(req.params.id || '').split(',').map((x) => Number(helper.verificarDecodificarPk(x)) || 0).filter((x) => x > 0);
		const detalhes = new Map();
		const excluidos = await servico.exclusao.excluir(ids, {
			visivel: async (link) => {
				try {
					detalhes.set(link.id, await servico.consulta.detalhe(link.id, { escopo: condicao }));
					return true;
				} catch (e) {
					return false;
				}
			},
		});
		for (const link of excluidos) {
			const d = detalhes.get(link.id) || link;
			await auditoria.registrar(req, { ...LOG, registroId: link.id, acao: 'E', antes: paraLog(d), rotulos: ROTULOS, descricao: descricao(link) });
		}
		res.json({ message: excluidos.length === 1 ? `Link ${excluidos[0].slug} excluído.` : `${excluidos.length} links excluídos.`, excluidos: excluidos.map((l) => l.id) });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) link(s) de pagamento');
	}
};

// Peças usadas pela geração do link (link_pagamento_gerar.js)
module.exports.interno = { PERMISSAO, LOG, ROTULOS, descricao, paraLog, barrarSemPermissao, responderErro };

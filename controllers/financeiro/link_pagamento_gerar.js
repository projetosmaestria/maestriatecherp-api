const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const xkeychat = require('../../services/integracao/xkeychat');
const servico = require('../../services/financeiro/link_pagamento');
const receber = require('./contas_receber');
const vendas = require('../vendas/pedido_venda_acoes');
const { consultar, PRI } = require('../../services/financeiro/baixa/banco');
const { PERMISSAO, LOG, ROTULOS, descricao, paraLog, barrarSemPermissao, responderErro } = require('./link_pagamento').interno;

/*
 * Geração do link de pagamento (XKEY Pagamentos, PIX Sicredi ou BB Pay) a partir de Recebimentos e de Orçamentos/Pedidos.
 * Regras em services/financeiro/link_pagamento/gerar.js; aqui a permissão (1027.07), a visibilidade do registro (a mesma da
 * tela de origem), a resposta e a auditoria.
 *
 *   GET  /link_pagamento/ativa                         empresas em que o link pode ser gerado (para o item do menu)
 *   GET  /contas_receber/:id/link_pagamento            dados da janela
 *   GET  /contas_receber/:id/link_pagamento/titulos    outros títulos em aberto do cliente
 *   POST /contas_receber/:id/link_pagamento/simular    contas do agrupamento, sem gravar
 *   POST /contas_receber/:id/link_pagamento            gera o link
 *   GET|POST /pedidos_venda/:id/link_pagamento         idem para o orçamento/pedido
 */

const SEM_LINK = {
	recebido: 'O título já foi recebido.', agrupado: 'O título foi substituído por um agrupamento: gere o link no título novo.',
	descontado: 'O título foi descontado (antecipado) e não pode ser cobrado por link.',
};

function alvoDoTitulo(t) {
	return {
		origem: 'RECEBER', codigo: Number(t.codigo), empresa: Number(t.filial), cliente: Number(t.cliente), documento: String(t.documento || '').trim(), valor: Number(t.valor) || 0,
		tipo_recebimento: Number(t.tipo_recebimento) || 0, impedimento: SEM_LINK[receber.situacaoDe(t)] || '',
	};
}

async function alvoDoRegistro(r) {
	const [v] = await consultar(`SELECT TOTAL_GERAL AS total FROM ${PRI()}.cad_orca WHERE CODIGO = :c`, { c: Number(r.codigo) });
	let impedimento = '';
	const os = String(r.tipo) === '3';
	if (!['1', '2', '3'].includes(String(r.tipo))) impedimento = 'O link de pagamento é só para orçamentos, ordens de serviço e pedidos.';
	else if (r.situacao === 'CA') impedimento = 'Registro cancelado não tem link de pagamento.';
	else if (r.situacao === 'RE') impedimento = `${os ? 'Ordem de serviço reprovada' : 'Orçamento reprovado'} não tem link de pagamento.`;
	// O faturamento já gerou as parcelas: um link do registro cobraria o cliente duas vezes
	else if (['FI', 'BM'].includes(r.situacao)) impedimento = `Este registro já foi ${r.situacao === 'FI' ? 'faturado' : 'baixado'}. Para cobrar o cliente, gere o link pelo título em Financeiro > Recebimentos.`;
	return {
		origem: 'ORCAMENTO', codigo: Number(r.codigo), empresa: Number(r.filial), cliente: Number(r.cliente), documento: `ORCAMENTO ${Number(r.codigo)}`,
		nome: `${os ? 'OS' : ['EA', 'RE'].includes(r.situacao) ? 'orçamento' : 'pedido'} ${Number(r.codigo)}`,
		valor: Number(v && v.total) || 0, tipo_recebimento: 0, impedimento,
	};
}

/** Registro da rota com a permissão de gerar; null quando a resposta já foi enviada. */
async function alvoDaRota(req, res, origem) {
	if (await barrarSemPermissao(req, res, PERMISSAO.gerar)) return null;
	if (origem === 'RECEBER') {
		const t = await receber.tituloDaRota(req, res);
		return t ? alvoDoTitulo(t) : null;
	}
	const r = await vendas.registroDaRota(req, res);
	return r ? alvoDoRegistro(r) : null;
}

/** Só os títulos que o usuário vê em Recebimentos (vendedor, origem do título). */
async function visivelPara(req) {
	const acesso = await receber.acessoRecebimentos(req);
	return (t) => receber.tituloLiberado(acesso, t);
}

/** Link gerado ou aguardando, com o QR Code e o que o usuário pode fazer com ele na janela. */
async function linkParaTela(req, id) {
	const [d, consultar, atualizar, enviar] = await Promise.all([
		servico.consulta.detalhe(id), helper.verificarPermissao(PERMISSAO.consultar.codigo, req.userId), helper.verificarPermissao(PERMISSAO.atualizar.codigo, req.userId),
		helper.verificarPermissao(PERMISSAO.enviar.codigo, req.userId),
	]);
	const texto = servico.textoDoLink(d);
	const aguardando = d.status === 'WAITING';
	return {
		id: d.id, slug: d.slug, status: d.status, situacao: d.situacao, tipo: d.tipo, pix: d.pix, bbpay: d.bbpay, texto, url: d.pix ? '' : d.url, qr: aguardando ? await servico.gerar.qrCode((d.bbpay && d.texto_qrcode) || texto) : '',
		copia_cola: d.bbpay && aguardando ? d.texto_qrcode : '', linha_digitavel: d.bbpay && aguardando ? d.linha_digitavel : '',
		valor_link: d.valor_link, valor_cobrado: d.valor_cobrado, valor_juros: d.valor_juros, valor_desconto: d.valor_desconto, criado_em: d.criado_em,
		agrupamento: d.agrupamento, composicao: d.composicao, expira_em: d.cobranca_pix ? d.cobranca_pix.expira_em : null, celular: d.cliente_celular,
		permissoes: { consultar: !!consultar, atualizar: !!atualizar, enviar: !!enviar },
	};
}

const manipulador = (origem, contexto, acao) => async function (req, res) {
	try {
		const alvo = await alvoDaRota(req, res, origem);
		if (alvo) await acao(req, res, alvo);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

async function abrir(req, res, alvo) {
	const ctx = await servico.gerar.contexto(alvo);
	res.json({
		...ctx, link: ctx.link ? { ...(await linkParaTela(req, ctx.link.id)), agrupamento: ctx.link.agrupamento } : null,
		xkeychat: await xkeychat.ativo(alvo.empresa).then(Boolean, () => false),
	});
}

async function gerar(req, res, alvo) {
	const visivel = alvo.origem === 'RECEBER' ? await visivelPara(req) : undefined;
	let r;
	try {
		r = await servico.gerar.gerar(alvo, req.body || {}, { usuario: req.userId, visivel });
	} catch (erro) {
		if (erro.status >= 500) await servico.logDesktop(req, `FALHA AO GERAR LINK DE PAGAMENTO (${alvo.origem === 'ORCAMENTO' ? 'PEDIDO' : 'CONTAS A RECEBER'}) - Documento: ${alvo.documento}: ${erro.message}`);
		throw erro;
	}
	const detalhe = await servico.consulta.detalhe(r.id);
	await auditoria.registrar(req, { ...LOG, registroId: r.id, acao: 'I', depois: paraLog(detalhe), rotulos: ROTULOS, descricao: descricao(detalhe) });
	await servico.logDesktop(req, r.logs, '1');
	res.status(201).json({ message: detalhe.pix ? 'PIX gerado.' : 'Link de pagamento gerado.', link: await linkParaTela(req, r.id) });
}

module.exports.contextoTitulo = manipulador('RECEBER', 'abrir o link de pagamento do título', abrir);
module.exports.gerarTitulo = manipulador('RECEBER', 'gerar o link de pagamento do título', gerar);
module.exports.contextoOrcamento = manipulador('ORCAMENTO', 'abrir o link de pagamento do orçamento', abrir);
module.exports.gerarOrcamento = manipulador('ORCAMENTO', 'gerar o link de pagamento do orçamento', gerar);

module.exports.titulos = manipulador('RECEBER', 'carregar os títulos do cliente', async (req, res, alvo) => {
	const lista = await servico.gerar.titulosAbertos(alvo, { visivel: await visivelPara(req) });
	res.json({ titulos: lista.map(({ link, ...t }) => t), total: lista.length });
});

module.exports.simular = manipulador('RECEBER', 'calcular o link de vários títulos', async (req, res, alvo) => {
	const { titulos, documentos, ...conta } = await servico.gerar.configurar(alvo, req.body || {}, { visivel: await visivelPara(req) });
	res.json({ ...conta, documentos, quantidade: titulos.length });
});

/** GET /link_pagamento/ativa — só as empresas liberadas para o usuário; não exige permissão (decide o que a tela mostra). */
module.exports.ativa = async function (req, res) {
	try {
		const e = await servico.gerar.empresasAtivas();
		const liberadas = async (lista) => {
			const saida = [];
			for (const x of lista) if (await filiais.liberada(req, x)) saida.push(x);
			return saida;
		};
		const gateway = await liberadas(e.gateway);
		const pix = await liberadas(e.pix);
		const bbpay = await liberadas(e.bbpay);
		const comTipo = await liberadas(e.orcamento);
		res.json({ ativa: gateway.length + pix.length + bbpay.length > 0, titulos: [...new Set([...gateway, ...pix, ...bbpay])], vendas: comTipo });
	} catch (erro) {
		console.error('Links de pagamento: erro ao verificar a integração:', erro);
		res.json({ ativa: false, titulos: [], vendas: [] });
	}
};

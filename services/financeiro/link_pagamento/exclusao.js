const b = require('../baixa/banco');
const xkeychat = require('../../integracao/xkeychat');
const fila = require('../../integracao/xkeychat_fila');
const gateway = require('./gateway');
const bbpay = require('./bbpay');
const { consultarNoServico } = require('./efetivacao');
const { ErroLink, T, n, lerLink, textoDoLink } = require('./comum');

/*
 * Exclusão do link (TConsultaLinkPagamentoUtils.excluirLink) e envio ao cliente pelo WhatsApp.
 *
 * Exclusão: remove o link e as tabelas do agrupamento para o usuário poder gerar outro. Link pago não é excluído. Link
 * aguardando: confere antes no serviço do link se não foi pago agora (se a consulta falhar, segue, como o desktop). O link
 * continua existindo no gateway: se o cliente pagar um link excluído, o pagamento não é identificado pelo sistema.
 * Diferença (proteção a mais): PIX Sicredi aguardando que a API não consegue consultar (certificado fora do servidor da API)
 * e ainda dentro da validade não é excluído — o PIX pode ser pago até expirar.
 *
 * Envio: manda a carta de cobrança da integração ou o texto do link (URL ou Pix Copia e Cola) ao celular do cliente pelo XKEYchat da empresa do link. O desktop
 * tenta XKEYchat V2, XKEYchat oficial e o XKEYchat antigo; a API envia pelo XKEYchat oficial (o mesmo das outras telas).
 */

async function conferirAntesDeExcluir(link) {
	if (link.status === 'SUCCESS') throw new ErroLink(409, 'O pagamento deste link já foi confirmado e não pode ser excluído.');
	if (link.status !== 'WAITING') return { consultado: false };
	let novo = null;
	let aviso = '';
	try {
		const r = await consultarNoServico(link);
		novo = r.status;
		aviso = r.aviso || '';
		if (link.pix && !r.consultado && r.cobranca && r.cobranca.status === 'ATIVA') {
			const expira = r.cobranca.expira_em ? new Date(r.cobranca.expira_em.replace(' ', 'T')) : null;
			if (!expira || expira > new Date()) {
				throw new ErroLink(409, `Este PIX ainda pode ser pago${expira ? ` até ${b.dataBr(r.cobranca.expira_em)} ${r.cobranca.expira_em.slice(11, 16)}` : ''} e a situação não pôde ser conferida no Sicredi agora. Aguarde a expiração ou exclua pelo MaestriaTech desktop.`);
			}
		}
	} catch (erro) {
		if (erro instanceof ErroLink && erro.status === 409) throw erro;
		// Falha na consulta: segue com a exclusão, como o desktop
	}
	if (novo === 'SUCCESS') throw new ErroLink(409, 'O pagamento deste link foi identificado agora. Atualize a situação para efetivar o recebimento.');
	return { consultado: novo !== null, aviso };
}

/** Exclui os links (um ou vários, tudo ou nada nas regras). Devolve os links excluídos (para a auditoria e o log). */
async function excluir(ids, { visivel = async () => true } = {}) {
	const lista = [...new Set((Array.isArray(ids) ? ids : String(ids || '').split(',')).map((x) => parseInt(x, 10)).filter((x) => x > 0))];
	if (!lista.length) throw new ErroLink(422, 'Escolha ao menos um link.');
	if (lista.length > 100) throw new ErroLink(422, 'Exclua até 100 links por vez.');
	const links = [];
	const impedem = [];
	for (const id of lista) {
		const link = await lerLink(null, id);
		if (!link || !(await visivel(link))) {
			impedem.push({ id, motivo: 'não encontrado' });
			continue;
		}
		try {
			await conferirAntesDeExcluir(link);
			links.push(link);
		} catch (erro) {
			if (!(erro instanceof ErroLink)) throw erro;
			impedem.push({ id, slug: link.slug, motivo: erro.message });
		}
	}
	if (impedem.length) {
		const msg = impedem.length === 1 && lista.length === 1 ? impedem[0].motivo : 'Nenhum link foi excluído: há link(s) que não podem ser excluídos. Desmarque-os e tente de novo.';
		throw new ErroLink(impedem.some((x) => x.motivo === 'não encontrado') && impedem.length === lista.length && lista.length === 1 ? 404 : 409, msg, { impedem });
	}
	await b.emTransacao(null, async (t) => {
		for (const link of links) {
			const [atual] = await b.consultar(`SELECT STATUS AS status FROM ${T.link()} WHERE ID = :id FOR UPDATE`, { id: link.id }, t);
			if (!atual) continue;
			if (String(atual.status).toUpperCase() === 'SUCCESS') throw new ErroLink(409, `O link ${link.slug} foi pago enquanto era excluído. Nenhum link foi excluído.`);
			await b.executar(`DELETE FROM ${T.parcela()} WHERE LINK_ID = :id`, { id: link.id }, t);
			await b.executar(`DELETE FROM ${T.titulo()} WHERE LINK_ID = :id`, { id: link.id }, t);
			await b.executar(`DELETE FROM ${T.link()} WHERE ID = :id`, { id: link.id }, t);
		}
	});
	return links;
}

const soDigitos = (v) => String(v || '').replace(/\D/g, '');
/** Celular com o DDI do Brasil (55) quando vier só com DDD. '' quando inválido ou de preenchimento. */
function telefoneWhatsApp(valor) {
	let d = soDigitos(valor);
	if (!d || /^0+$/.test(d)) return '';
	d = d.replace(/^0+/, '');
	if (d.length === 10 || d.length === 11) d = `55${d}`;
	return d.length >= 12 && d.length <= 13 ? d : '';
}

/**
 * Mensagem do envio. Link do XKEY Pagamentos ou do BB Pay de um título, com carta de cobrança escolhida na integração: vai o texto da
 * carta (como o desktop); se a carta não traz o link, ele é acrescentado no fim. PIX Sicredi, orçamento e integração sem
 * carta: só o endereço do link ou o Pix Copia e Cola. Devolve { texto } ou { texto, modelo } (modelo aprovado), com carta.
 */
async function mensagemDoLink(link) {
	const doLink = textoDoLink(link);
	const simples = { texto: doLink, cartaId: null };
	if (link.pix || link.origem !== 'RECEBER' || !(link.ct_receb_id > 0)) return simples;
	const parametros = await (link.bbpay ? bbpay : gateway).parametros(link.empresa_id);
	if (!parametros || !(parametros.carta > 0)) return simples;
	const carta = require('../cobranca/carta');
	const modelo = await carta.modelo(parametros.carta);
	if (!modelo || !modelo.ativo || !carta.FORMATOS_WHATSAPP.includes(modelo.formato) || !String(modelo.texto || '').trim()) return simples;
	const [titulo] = await require('../../../controllers/financeiro/cobranca').titulosPorCodigo([link.ct_receb_id]);
	if (!titulo) return simples;
	const opcoes = modelo.canal_id ? { canal_id: modelo.canal_id } : {};
	if (modelo.modelo_aprovado) {
		return { texto: modelo.template_nome || doLink, cartaId: modelo.id, opcoes, modelo: { id: modelo.template_id, parametros: await carta.parametrosDoModelo(modelo, titulo) } };
	}
	const corpo = String(await carta.cartaDoTitulo(modelo, titulo)).replace(/\r\n/g, '\n').trim();
	return { texto: corpo.includes(doLink) ? corpo : `${corpo}\n\n${doLink}`, cartaId: modelo.id, opcoes };
}

/**
 * Envia o link ao celular do cliente pelo XKEYchat (fila de envios: entra na hora e é enviado sem esperar; a situação fica
 * em Integrações > Envios do XKEYchat). Cliente com "Não receber mensagens por WhatsApp" não recebe (409).
 * Devolve { telefone, id, texto, carta } (id = envio na fila).
 */
async function enviar(link, celular, { clienteId = null, destinatario = '', usuarioId = null } = {}) {
	if (link.status !== 'WAITING') throw new ErroLink(409, 'Só é possível enviar um link aguardando pagamento.');
	const telefone = telefoneWhatsApp(celular);
	if (!telefone) throw new ErroLink(422, 'Cliente sem telefone celular válido no cadastro.');
	if (!textoDoLink(link)) throw new ErroLink(409, 'O link não tem endereço nem Pix Copia e Cola para enviar.');
	if (!(await xkeychat.ativo(link.empresa_id))) throw new ErroLink(409, 'O MaestriaTech Chat não está ativo para a empresa do link (Parâmetros > Integrações > MaestriaTech Chat).');
	const mensagem = await mensagemDoLink(link);
	const [r] = await fila.enfileirar([{
		empresaId: link.empresa_id, origem: 'link_pagamento', registroTabela: 'link_pagamento', registroId: link.id, clienteId, destinatario, telefone, texto: mensagem.texto,
		...(mensagem.modelo ? { modelo: mensagem.modelo } : {}), ...(mensagem.cartaId ? { cartaId: mensagem.cartaId, opcoes: mensagem.opcoes } : {}),
	}], { usuarioId });
	if (r.situacao === 'BLOQUEADO') throw new ErroLink(409, fila.MOTIVO_OPT_OUT);
	if (r.situacao !== 'PENDENTE') throw new ErroLink(422, r.motivo || 'Não foi possível pôr a mensagem na fila.');
	fila.processarAgora(r.ids);
	return { telefone, id: r.id, texto: mensagem.texto, carta: !!mensagem.cartaId };
}

module.exports = { excluir, enviar, mensagemDoLink, telefoneWhatsApp, conferirAntesDeExcluir };

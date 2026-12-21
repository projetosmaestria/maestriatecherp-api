const sysnf = require('../../fiscal/sysnf');
const c = require('../conferencia/comum');

/*
 * NFC-e do SAX PDV (etapa 4, decisões de 19/12/2026): emitida pelo SysNF na API (services/fiscal/sysnf, o mesmo do
 * SAX Web), logo depois de a venda ser gravada. A venda já está no faturamento (estoque, títulos e caixa): a emissão
 * nunca desfaz a venda nem faz o POST /pdv/vendas falhar. Ela devolve a situação (A autorizada, R rejeitada, P
 * pendente, N não emitida...) com o motivo, e a tela oferece tentar de novo, corrigir o consumidor, deixar pendente ou
 * cancelar. Tentar de novo segue a regra do SysNF: pendente (P/T) só se resolve consultando, nunca reenviando.
 */

const { SITUACOES } = require('../../fiscal/sysnf/nfe');

/** Configuração do SysNF da empresa; null quando a base ainda não tem as colunas do SysNF ou a empresa não existe. */
async function configuracao(filial) {
	try {
		return await sysnf.parametros.ler(filial);
	} catch (e) {
		if (c.colunaNaoExiste(e) || (e && e.status === 404)) return null;
		throw e;
	}
}

/** A empresa emite NFC-e pelo SysNF? */
async function emiteNfce(filial) {
	const cfg = await configuracao(filial);
	return !!(cfg && cfg.emite('nfce'));
}

const MSG_SEM_SYSNF = 'A empresa não emite NFC-e pelo SysNF (Empresas > Parâmetros da empresa > aba Documentos fiscais (SysNF): conexão e NFC-e habilitada).';

/** Horas desde a emissão em contingência (o prazo de transmissão é de 24 horas). */
const horas = (d) => sysnf.nfce.horasEmContingencia({ DATA_HORA_CONTINGENCIA: d });

async function situacaoDaNota(nota, t = null) {
	const l = await c.primeira(`SELECT N.FILIAL, N.SITUACAO_NFE, N.CHAVE_NFE, N.PROTOCOLO_NFE, N.ULT_MOTIVO_NFE, N.AMBIENTE_NFE, N.CANCELADA, N.EMISSAO_NFE, N.DATA_HORA_CONTINGENCIA, TRIM(S.MODELO) MODELO
		FROM ${c.PRI()}.cad_nf N LEFT JOIN ${c.PRI()}.series S ON S.CODIGO = N.SERIE WHERE N.CODIGO = :nota`, { nota }, t);
	if (!l) return null;
	const situacao = c.texto(l.SITUACAO_NFE) || 'N';
	return {
		filial: Number(l.FILIAL), modelo: c.texto(l.MODELO), situacao, situacao_nome: SITUACOES[situacao] || 'não emitida',
		chave: /^\d{44}$/.test(c.texto(l.CHAVE_NFE)) ? c.texto(l.CHAVE_NFE) : null, protocolo: Number(l.PROTOCOLO_NFE) ? c.texto(l.PROTOCOLO_NFE) : null,
		ambiente: Number(l.AMBIENTE_NFE) === 1 ? 'producao' : Number(l.AMBIENTE_NFE) === 2 ? 'homologacao' : null,
		motivo: c.texto(l.ULT_MOTIVO_NFE) || null, cancelada: c.texto(l.CANCELADA) === 'S',
		// Etapa 7b: emitida em contingência offline na estação (tpEmis 9); P = ainda não autorizada (transmissão pendente)
		contingencia: Number(l.EMISSAO_NFE) === 9,
		...(Number(l.EMISSAO_NFE) === 9 && situacao === 'P' ? { horas_em_contingencia: horas(l.DATA_HORA_CONTINGENCIA) } : {}),
	};
}

/**
 * Emite (ou, se pendente, consulta) a NFC-e do faturamento e devolve a situação depois. Autorizada, cancelada ou
 * denegada: só devolve. Nunca lança erro do SysNF: o motivo vem em `motivo`.
 */
async function emitir(nota, { http, env } = {}) {
	const antes = await situacaoDaNota(nota);
	if (!antes || antes.modelo !== '65') return null;
	if (['A', 'C', 'D'].includes(antes.situacao)) return antes;
	if (!(await emiteNfce(antes.filial))) return { ...antes, codigo: 'sem_sysnf', motivo: MSG_SEM_SYSNF };
	let motivo = null;
	let codigo = null;
	try {
		// Contingência (etapa 7b): o XML assinado na estação vai ao SysNF; a rota é idempotente pela chave
		if (antes.contingencia && antes.situacao === 'P') await sysnf.nfce.transmitirContingencia(nota, { http, env });
		else if (antes.situacao === 'P' || antes.situacao === 'T') await sysnf.nfce.consultar(nota, { http, env });
		else await sysnf.nfce.emitir(nota, { http, env });
	} catch (e) {
		if (!(e && e.status)) console.error('MaestriaTech PDV: emissão da NFC-e', nota, e);
		motivo = (e && e.status && e.message) || 'Não foi possível falar com o SysNF agora. Tente de novo em instantes.';
		codigo = (e && e.codigo) || null;
	}
	// recusa antes do envio (cadastro fiscal incompleto, SysNF fora...) não passa pelo SysNF: o motivo fica na nota para a lista de pendentes
	if (motivo) {
		await c.executar(`UPDATE ${c.PRI()}.cad_nf SET ULT_MOTIVO_NFE = :m WHERE CODIGO = :nota AND COALESCE(SITUACAO_NFE, 'N') IN ('N', 'R', '')`,
			{ m: motivo.slice(0, 255), nota }).catch((e) => console.error('MaestriaTech PDV: motivo da NFC-e não gravado', nota, e.message));
	}
	const depois = await situacaoDaNota(nota);
	return { ...depois, codigo, motivo: depois.situacao === 'A' ? null : motivo || depois.motivo };
}

/** Dados do QR Code e do protocolo tirados do XML autorizado (xml_fatur.XML_NFE). */
function lerXml(xml) {
	const x = String(xml || '');
	const tag = (nome) => {
		const m = x.match(new RegExp(`<${nome}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${nome}>`));
		return m ? m[1].trim().replace(/&amp;/g, '&') : null;
	};
	const num = (v) => (v === null ? null : Number(v));
	return {
		qrcode: tag('qrCode'), url_consulta: tag('urlChave'), recebida_em: tag('dhRecbto'), emitida_em: tag('dhEmi'),
		tributos: num(tag('vTotTrib')), contingencia: tag('tpEmis') === '9',
	};
}

module.exports = { configuracao, emiteNfce, situacaoDaNota, emitir, lerXml, MSG_SEM_SYSNF };

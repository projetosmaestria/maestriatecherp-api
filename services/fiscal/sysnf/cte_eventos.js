const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar } = require('./cliente');
const { ErroDocumento, traduzir } = require('./erros');
const cte = require('./cte');
const campos = require('./cte_campos');
const cancelado = require('./cte_cancelado');
const consulta = require('../../vendas/consulta_cte/consulta');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Eventos do CT-e pelo SysNF: cancelamento e carta de correção (desktop: u_consultaCTE.btnCancelarClick, CTe.CancelarCTe_ACBR
 * e u_CartaCorrecaoCTE). Valem também para o CT-e transmitido pelo desktop: o SysNF recebe o protocolo e o XML guardados.
 *
 * Diferenças para o desktop: a carta leva várias correções de uma vez (a carta nova substitui a anterior, então as que
 * continuam valendo precisam ir de novo) e título com boleto registrado no banco impede o cancelamento.
 *
 * Envio sem resposta conclusiva não muda o CT-e: repetir é seguro, porque o SysNF recupera na SEFAZ o evento já registrado.
 */
const PRI = () => bancoEmpresa.banco('principal');
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const paraTexto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? ''));
const TEMPO = 90000;

async function lerXmls(id) {
	const [x] = await b.consultar(`SELECT ID, XML_CTE, XML_CARTA FROM ${PRI()}.xml_cte WHERE LIG_ID_CTE = :c ORDER BY ID DESC LIMIT 1`, { c: int(id) });
	return { cte: paraTexto(x && x.XML_CTE), carta: paraTexto(x && x.XML_CARTA) };
}

/** Última carta conhecida: { sequencia, data, hora, protocolo } (cte_eventos e o XML guardado) ou null. */
async function ultimaCarta(id, xmlCarta) {
	const eventos = (await consulta.tabelas()).has('cte_eventos') ? await b.consultar(`SELECT SEQUENCIA AS sequencia, DATE_FORMAT(DATA_ENVIO, '%Y-%m-%d') AS data,
			TIME_FORMAT(HORA_ENVIO, '%H:%i') AS hora, PROTOCOLO AS protocolo
		FROM ${PRI()}.cte_eventos WHERE LIG_ID_CTE = :c AND TIPO_EVENTO = 'C' ORDER BY SEQUENCIA DESC, ID DESC LIMIT 1`, { c: int(id) }) : [];
	const [e] = eventos;
	const lida = campos.lerCarta(xmlCarta);
	const sequencia = Math.max(int(e && e.sequencia), lida ? lida.sequencia : 0);
	if (!sequencia) return null;
	const doEvento = e && int(e.sequencia) === sequencia ? e : {};
	return { sequencia, data: doEvento.data || '', hora: doEvento.hora || '', protocolo: int(doEvento.protocolo) ? String(doEvento.protocolo) : '' };
}

/** CT-e, configuração, XML e o que impede qualquer evento. */
async function carregar(id, env) {
	const cab = await cte.lerCabecalho(id);
	const config = await parametros.ler(cab.FILIAL);
	const impedimentos = [];
	try { cte.exigirConfiguracao(config, env); } catch (e) { impedimentos.push(e.message); }
	const s = cab.SITUACAO_CTE;
	if (s === 'C' || texto(cab.CANCELADA) === 'S') impedimentos.push('O CT-e já está cancelado.');
	else if (s !== 'A') impedimentos.push(`O CT-e está ${cte.SITUACOES[s] || s}: só o autorizado pela SEFAZ aceita cancelamento e carta de correção.`);
	else if (!cab.CHAVE_CTE) impedimentos.push('O CT-e não tem a chave de acesso gravada.');
	const xmls = await lerXmls(cab.ID_CTE);
	const ambiente = await cte.ambienteDoCte(cab);
	return { cab, config, impedimentos, xmls, ambiente };
}

const identificacao = ({ cab, ambiente }) => ({ numero: int(cab.NUMERO_CTE), serie: texto(cab.SERIE_NUM), ambiente });

/** O que o SysNF precisa para o CT-e que ele não emitiu: protocolo, XML e ambiente. */
function dadosDoCte({ cab, xmls, ambiente }) {
	const doXml = so(campos.valor(campos.elemento(xmls.cte, 'infProt'), 'nProt'));
	const dados = { ambiente };
	const protocolo = doXml || (int(cab.PROTOCOLO_CTE) ? so(cab.PROTOCOLO_CTE) : '');
	if (protocolo) dados.protocolo = protocolo;
	if (xmls.cte.includes(`Id="CTe${cab.CHAVE_CTE}"`)) dados.xml = xmls.cte;
	return dados;
}

const impedir = (impedimentos) => {
	if (impedimentos.length) throw new ErroDocumento(409, impedimentos[0], { erros: impedimentos });
};

/** Erro do envio de um evento, com a mensagem para o usuário (`nome`: "o cancelamento" / "a carta de correção"). */
function erroDoEvento(e, nome) {
	if (e.codigo === 'evento_pendente' || e.rede || Number(e.status) >= 500) {
		if (e.codigo === 'assinatura_invalida') return new ErroDocumento(502, 'O SysNF não conseguiu assinar o evento (certificado do emitente). Nada foi enviado.', { codigo: e.codigo });
		return new ErroDocumento(504, `A SEFAZ não respondeu de forma conclusiva: ${nome} pode ter sido registrado. Espere um pouco e envie de novo; se já estiver registrado, o MaestriaTech recupera o registro.`, { codigo: 'evento_pendente' });
	}
	const corpo = e.corpo || {};
	if (corpo.codigo === 'evento_recusado') return new ErroDocumento(422, `A SEFAZ recusou ${nome}: ${corpo.erro || corpo.xMotivo || e.message}`, { codigo: corpo.codigo, cstat: corpo.cStat || null });
	if (corpo.codigo === 'tipo_nao_habilitado') return new ErroDocumento(409, 'O emitente não está habilitado para CT-e no SysNF. Em Empresas > Parâmetros da empresa > SysNF, marque CT-e e grave de novo o cadastro do emitente.', { codigo: corpo.codigo });
	if (corpo.codigo === 'nao_encontrado') return new ErroDocumento(422, 'O CT-e não tem o protocolo de autorização gravado. Use "Consultar na SEFAZ" antes.', { codigo: corpo.codigo });
	return traduzir(e);
}

// ------------------------------------------------------------------ cancelamento

async function conferirCancelamento(id, env) {
	const d = await carregar(id, env);
	const titulos = await cancelado.titulosDoCte(d.cab.ID_CTE);
	if (texto(d.cab.TIPO_CTE) === '3') d.impedimentos.push('CT-e de substituição não pode ser cancelado.');
	d.impedimentos.push(...[...(await travaFiscal.motivosCtes(d.cab.ID_CTE)).values()].map((m) => `CT-e de ${m}.`));
	const presos = (motivo) => titulos.filter((x) => x.impede === motivo).map((x) => x.codigo).join(', ');
	const recebidos = presos('já foi recebido');
	const comBoleto = presos('tem boleto registrado no banco');
	if (recebidos) d.impedimentos.push(`Há título recebido (${recebidos}): estorne a baixa antes de cancelar.`);
	if (comBoleto) d.impedimentos.push(`Há título com boleto registrado no banco (${comBoleto}): baixe o boleto ou exclua o título em Financeiro > Recebimentos antes de cancelar.`);
	return { ...d, titulos };
}

/** Prévia do cancelamento: o que impede, os títulos que serão excluídos e se já houve carta de correção. */
async function previaCancelamento(id, { env } = {}) {
	const d = await conferirCancelamento(id, env);
	const carta = await ultimaCarta(d.cab.ID_CTE, d.xmls.carta);
	return {
		pode: !d.impedimentos.length, impedimentos: d.impedimentos, ...identificacao(d), limites: campos.LIMITES.justificativa,
		titulos: d.titulos.filter((x) => !x.impede).map(({ codigo, parcela, valor, vencimento }) => ({ codigo, parcela, valor, vencimento })),
		tem_carta: Boolean(carta),
	};
}

/** Cancela o CT-e na SEFAZ, grava o resultado e exclui os títulos em aberto. */
async function cancelar(id, dados = {}, { http, env } = {}) {
	const justificativa = campos.limpo(dados.justificativa);
	const { minimo, maximo } = campos.LIMITES.justificativa;
	if (justificativa.length < minimo || justificativa.length > maximo) {
		throw new ErroDocumento(422, `A justificativa deve ter de ${minimo} a ${maximo} caracteres (tem ${justificativa.length}).`);
	}
	const d = await conferirCancelamento(id, env);
	impedir(d.impedimentos);
	let r;
	try {
		r = (await requisitar(d.config, {
			metodo: 'POST', caminho: `/api/v1/cte/${d.cab.CHAVE_CTE}/cancelar`, corpo: { justificativa, ...dadosDoCte(d) }, tempoLimiteMs: TEMPO, http, env: env || process.env,
		})).dados;
	} catch (e) {
		// Cancelado antes no SysNF, mas não no SAX (gravação que falhou): conclui com o protocolo guardado lá
		if (e.codigo !== 'ja_cancelado') throw erroDoEvento(e, 'o cancelamento');
		r = { ...(e.corpo || {}), recuperado: true };
	}
	const protocolo = so(r.protocolo);
	let conclusao;
	try {
		conclusao = await cancelado.concluir(d.cab.ID_CTE, { protocolo, motivo: `(${r.cStat || 101}) ${r.recuperado ? 'Cancelamento já registrado na SEFAZ' : 'Cancelamento de CT-e homologado'}` });
	} catch (e) {
		console.error('CT-e cancelado na SEFAZ, falha ao gravar:', e.message);
		throw new ErroDocumento(500, 'O CT-e foi cancelado na SEFAZ, mas não foi possível gravar no MaestriaTech. Use "Consultar na SEFAZ" para completar.', { codigo: 'nao_gravado' });
	}
	return {
		situacao: 'C', mensagem: 'CT-e cancelado.', chave_acesso: d.cab.CHAVE_CTE, protocolo: protocolo || null, ambiente: d.ambiente, justificativa,
		recuperado: Boolean(r.recuperado), fora_do_prazo: Boolean(r.fora_do_prazo), ...conclusao,
	};
}

/** XML do cancelamento (procEventoCTe), que fica no SysNF. */
async function xmlCancelamento(id, { http, env } = {}) {
	const cab = await cte.lerCabecalho(id);
	const config = await parametros.ler(cab.FILIAL);
	cte.exigirConfiguracao(config, env);
	if (!cab.CHAVE_CTE) throw new ErroDocumento(404, 'O CT-e não tem a chave de acesso gravada.');
	let r;
	try {
		r = await requisitar(config, { caminho: `/api/v1/cte/${cab.CHAVE_CTE}/xml?tipo=cancelamento`, binario: true, http, env: env || process.env });
	} catch (e) {
		if (e.status === 404) throw new ErroDocumento(404, 'O XML do cancelamento não está guardado: o CT-e não está cancelado ou foi cancelado pelo MaestriaTech desktop. Use "Consultar na SEFAZ" para tentar recuperá-lo.');
		throw traduzir(e);
	}
	const conteudo = r.arquivo && r.arquivo.buffer ? r.arquivo.buffer.toString('utf8') : '';
	if (!/evCancCTe/.test(conteudo)) throw new ErroDocumento(502, 'O SysNF não devolveu o XML do cancelamento.');
	return { nome: `${cab.CHAVE_CTE}-cancelamento.xml`, conteudo };
}

// ------------------------------------------------------------------ carta de correção

async function conferirCarta(id, env) {
	const d = await carregar(id, env);
	const ultima = await ultimaCarta(d.cab.ID_CTE, d.xmls.carta);
	if (ultima && ultima.sequencia >= campos.LIMITES.cartas) d.impedimentos.push(`O CT-e já tem ${campos.LIMITES.cartas} cartas de correção, o máximo permitido.`);
	return { ...d, ultima };
}

/** Prévia da carta: campos que podem ser corrigidos com o valor atual, as correções da última carta e a próxima sequência. */
async function previaCarta(id, { env } = {}) {
	const d = await conferirCarta(id, env);
	const anterior = campos.lerCarta(d.xmls.carta);
	return {
		pode: !d.impedimentos.length, impedimentos: d.impedimentos, ...identificacao(d), sequencia: (d.ultima ? d.ultima.sequencia : 0) + 1, ultima: d.ultima,
		correcoes: anterior ? anterior.correcoes : [], grupos: campos.catalogo(d.xmls.cte), limites: { cartas: campos.LIMITES.cartas, valor: campos.LIMITES.valor },
	};
}

/** Guarda o XML da carta e uma linha por correção em cte_eventos (que o desktop também lê). */
async function gravarCarta(id, { xml, sequencia, protocolo, registro, correcoes }) {
	const ascii = cte.xmlAscii(xml);
	const temEventos = (await consulta.tabelas()).has('cte_eventos');
	await b.emTransacao(null, async (t) => {
		const [x] = await b.consultar(`SELECT ID FROM ${PRI()}.xml_cte WHERE LIG_ID_CTE = :c ORDER BY ID DESC LIMIT 1`, { c: int(id) }, t);
		if (x) await b.executar(`UPDATE ${PRI()}.xml_cte SET XML_CARTA = :xml WHERE ID = :i`, { xml: ascii, i: int(x.ID) }, t);
		else await b.executar(`INSERT INTO ${PRI()}.xml_cte (LIG_ID_CTE, XML_CARTA, DATA_CADASTRO) VALUES (:c, :xml, CURRENT_DATE)`, { c: int(id), xml: ascii }, t);
		if (!temEventos) return;
		for (const c of correcoes) {
			// CORRECAO_ENVIADA tem 50 posições: o texto completo fica no XML da carta
			await b.executar(`INSERT INTO ${PRI()}.cte_eventos (LIG_ID_CTE, TIPO_EVENTO, SEQUENCIA, PROTOCOLO, DATA_ENVIO, HORA_ENVIO, MOTIVO, TAG_GRUPO, TAG_CAMPO, CORRECAO_ENVIADA)
				VALUES (:c, 'C', :s, :p, :d, :h, 'Carta de correção', :g, :campo, :v)`, {
				c: int(id), s: sequencia, p: Number(protocolo) || 0, d: registro.slice(0, 10), h: registro.slice(11, 19), g: c.grupo.slice(0, 20), campo: c.campo.slice(0, 20), v: c.valor.slice(0, 50),
			}, t);
		}
	});
}

/** Envia a carta de correção com todas as correções que devem valer. */
async function enviarCarta(id, dados = {}, { http, env, agora = new Date() } = {}) {
	const d = await conferirCarta(id, env);
	impedir(d.impedimentos);
	const { correcoes, erros } = campos.conferir(dados.correcoes, d.xmls.cte);
	if (erros.length) throw new ErroDocumento(422, erros[0], { erros });
	let r;
	try {
		r = (await requisitar(d.config, {
			metodo: 'POST', caminho: `/api/v1/cte/${d.cab.CHAVE_CTE}/carta-correcao`, tempoLimiteMs: TEMPO, http, env: env || process.env,
			corpo: { correcoes: correcoes.map(({ grupo, campo, valor }) => ({ grupo, campo, valor })), ultima_sequencia: d.ultima ? d.ultima.sequencia : 0, ...dadosDoCte(d) },
		})).dados;
	} catch (e) {
		if (e.codigo === 'ja_cancelado') throw new ErroDocumento(409, 'O CT-e já está cancelado na SEFAZ. Use "Consultar na SEFAZ" para atualizar o MaestriaTech.', { codigo: e.codigo });
		throw erroDoEvento(e, 'a carta de correção');
	}
	const protocolo = so(r.protocolo);
	const sequencia = int(r.sequencia);
	const registro = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(texto(r.data_registro)) ? texto(r.data_registro) : cte.brasilia(agora);
	// Registro recuperado de um envio anterior: valem as correções que a SEFAZ tem, que podem não ser as de agora
	const registradas = (Array.isArray(r.correcoes) && r.correcoes.length ? r.correcoes : correcoes)
		.map((c) => ({ grupo: texto(c.grupo), campo: texto(c.campo), valor: texto(c.valor), nome: (campos.encontrar(c.grupo, c.campo) || {}).nome || `${c.grupo}: ${c.campo}` }));
	try { await gravarCarta(d.cab.ID_CTE, { xml: texto(r.xml), sequencia, protocolo, registro, correcoes: registradas }); } catch (e) {
		console.error('Carta de correção registrada, falha ao gravar:', e.message);
		throw new ErroDocumento(500, `A carta de correção ${sequencia} foi registrada na SEFAZ (protocolo ${protocolo}), mas não foi possível gravar no MaestriaTech. Avise o suporte; não é preciso enviar outra.`, { codigo: 'nao_gravado' });
	}
	return { mensagem: 'Carta de correção registrada.', sequencia, protocolo: protocolo || null, chave_acesso: d.cab.CHAVE_CTE, ambiente: d.ambiente, recuperado: Boolean(r.recuperado), correcoes: registradas };
}

/** PDF da carta de correção mais recente (do SAX Web ou do desktop), gerado do XML guardado. */
async function pdfCarta(id, { http, env } = {}) {
	const cab = await cte.lerCabecalho(id);
	const xmls = await lerXmls(cab.ID_CTE);
	if (!campos.lerCarta(xmls.carta)) throw new ErroDocumento(404, 'Este CT-e não tem carta de correção guardada.');
	const config = await parametros.ler(cab.FILIAL);
	cte.exigirConfiguracao(config, env);
	const corpo = { empresa_cnpj: cab.CHAVE_CTE.slice(6, 20), xml: xmls.carta };
	if (xmls.cte.includes(`Id="CTe${cab.CHAVE_CTE}"`)) corpo.cte_xml = xmls.cte;
	let r;
	try { r = await requisitar(config, { metodo: 'POST', caminho: '/api/v1/cte/carta/pdf', corpo, binario: true, http, env: env || process.env }); } catch (e) { throw traduzir(e); }
	if (!r.arquivo || !r.arquivo.buffer || String(r.arquivo.buffer.slice(0, 4)) !== '%PDF') throw new ErroDocumento(502, 'O SysNF não devolveu a carta de correção em PDF.');
	return { buffer: r.arquivo.buffer, nome: `CARTA_CORRECAO_${cab.CHAVE_CTE}.pdf`, tipo: 'application/pdf' };
}

module.exports = { previaCancelamento, cancelar, xmlCancelamento, previaCarta, enviarCarta, pdfCarta };

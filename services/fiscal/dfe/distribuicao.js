const zlib = require('zlib');
const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const constantes = require('./constantes');
const soap = require('./soap');
const cliente = require('./cliente');
const regras = require('./regras');
const documentos = require('./documentos');
const configuracao = require('./configuracao');
const logDfe = require('./log');

/*
 * Distribuição DF-e (NF-e: NFeDistribuicaoDFe / CT-e: CTeDistribuicaoDFe) de uma empresa processada pela web:
 *   - consultar(c, tipo): lotes por ultNSU até ultNSU = maxNSU (no máximo NSU.maxLotesPorConsulta lotes por rodada), com as
 *     regras da NT 2014.002 (137 ou ultNSU = maxNSU → 1 h; 656 → bloqueio de 1 h respeitado; sem "consultar mesmo
 *     assim") e a trava de uma consulta por vez por empresa/CNPJ;
 *   - cada documento atualiza nfe_destinadas (os campos do desktop) e o XML vai comprimido para dfe_documento_xml;
 *     o procNFe/procCTe completo também vai para nfe_destinadas.XML, que o "Faturar" do desktop usa (a listagem da web
 *     nunca lê essa coluna);
 *   - o cancelamento (110111) passa a situação da NF-e/CT-e para C; eventos de manifestação do próprio destinatário
 *     que chegam pela distribuição entram em eve_manifesto (ORIGEM 'SEFAZ') se ainda não estavam lá;
 *   - xmlCompleto(c, id): NF-e com ciência ou confirmação e ainda sem o procNFe → consChNFe (até 20 por hora por CNPJ).
 */

class ErroDistribuicao extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const PRI = () => bancoEmpresa.banco('principal');
const gz = (xml) => zlib.gzipSync(Buffer.from(xml, 'utf8'));
const ungz = (buf) => zlib.gunzipSync(Buffer.from(buf)).toString('utf8');
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const SITUACAO_EVENTO = { 210200: 1, 210210: 2, 210220: 3, 210240: 4, 610110: 3 };
const conclusivo = (s) => [1, 3, 4].includes(Number(s));

/** A empresa pode ser consultada pela web agora? Lança ErroDistribuicao com o motivo. */
function conferirEmpresa(c) {
	if (!c) throw new ErroDistribuicao(404, 'Empresa não encontrada.');
	if (c.processadoPor !== 'WEB') throw new ErroDistribuicao(409, 'Esta empresa é processada pelo MaestriaTech desktop: a busca na SEFAZ é feita por lá. Para usar o MaestriaTech, mude em "Certificado digital e configuração".');
	if (c.qiveAtiva) throw new ErroDistribuicao(409, configuracao.motivosDesktop(c)[0]);
	if (!c.certificado) throw new ErroDistribuicao(422, 'A empresa ainda não tem o certificado digital enviado.');
	if (!c.cUF) throw new ErroDistribuicao(422, 'A empresa não tem a UF no cadastro.');
}

async function xmlGravado(id, tipo, t = null) {
	const [l] = await b.consultar(`SELECT XML_GZ FROM ${PRI()}.dfe_documento_xml WHERE NFE_DESTINADAS_ID = :id AND TIPO = :tipo`, { id, tipo }, t);
	return l ? ungz(l.XML_GZ) : null;
}

async function gravarXml(id, tipo, xml, schema, nsu, t) {
	await b.executar(`INSERT INTO ${PRI()}.dfe_documento_xml (NFE_DESTINADAS_ID, TIPO, SCHEMA_XML, NSU, XML_GZ, TAMANHO, DATA)
		VALUES (:id, :tipo, :schema, :nsu, :xml, :tam, NOW())
		ON DUPLICATE KEY UPDATE SCHEMA_XML = VALUES(SCHEMA_XML), NSU = VALUES(NSU), XML_GZ = VALUES(XML_GZ), TAMANHO = VALUES(TAMANHO), DATA = NOW()`,
	{ id, tipo, schema: String(schema || '').slice(0, 40), nsu: nsu ? String(nsu) : null, xml: gz(xml), tam: Buffer.byteLength(xml) }, t);
}

async function localizar(filial, tipo, chave, t) {
	const [l] = await b.consultar(`SELECT ID, SITUACAO_MANIFESTO, SITUACAO_NFE, NSU, DATA_AUTORIZACAO FROM ${PRI()}.nfe_destinadas
		WHERE EMPRESA = :f AND TIPO_NFE = :tipo AND CHAVE_NFE = :ch FOR UPDATE`, { f: filial, tipo, ch: chave }, t);
	return l || null;
}

const dataBanco = (v) => (v ? String(v).slice(0, 10) : null);

/** Grava um documento (resumo ou completo). Devolve 'novo' | 'atualizado'. */
async function gravarDocumento(c, reg, xml, schema, nsu, t) {
	const chave = soDigitos(reg.chave);
	if (chave.length !== 44) return 'ignorado';
	const atual = await localizar(c.filial, reg.tipo, chave, t);
	const autorizacao = reg.autorizacao || null;
	const consulta = dataBanco(autorizacao) || dataBanco(new Date().toISOString());
	const completo = reg.especie === 'completo';
	const campos = {
		cnpj: reg.emitenteDoc || '', nome: String(reg.emitenteNome || '').slice(0, 100), ie: String(reg.ie || '').slice(0, 20), emissao: reg.emissao || '0000-00-00',
		es: reg.entSai || '', valor: Number(reg.valor) || 0, sit: reg.situacao || 'A', nsu: nsu ? String(nsu) : '0', prot: reg.protocolo || '0', aut: autorizacao,
		consulta, numero: reg.numero ? String(reg.numero).slice(0, 20) : null,
	};
	const cte = reg.tipo === 'CTE' ? {
		rem: reg.remetenteDoc || null, dest: reg.destinatarioDoc || null, exped: reg.expedidorDoc || null, receb: reg.recebedorDoc || null,
		base: reg.baseIcms, icms: reg.valorIcms, aliq: reg.aliqIcms, cst: reg.cst ? String(reg.cst).slice(0, 4) : null,
	} : null;
	let id;
	let resultado;
	if (!atual) {
		id = await b.inserir(`INSERT INTO ${PRI()}.nfe_destinadas (EMPRESA, CHAVE_NFE, CNPJ, NOME, IE, DATA_EMISSAO, ENT_SAI, VALOR_NFE, SITUACAO_NFE, NSU, PROTOCOLO,
			SITUACAO_MANIFESTO, DATA_CONSULTA, XML, IMPORTOU_XML, TIPO_NFE, NUMERO_CTE, DATA_AUTORIZACAO
			${cte ? ', CNPJ_REMETENTE, CNPJ_DESTINATARIO, CNPJ_EXPEDIDOR, CNPJ_RECEBEDOR, BASE_ICMS, VALOR_ICMS, ALIQ_ICMS, CST' : ''})
			VALUES (:f, :ch, :cnpj, :nome, :ie, :emissao, :es, :valor, :sit, :nsu, :prot, 0, :consulta, :xml, :importou, :tipo, :numero, :aut
			${cte ? ', :rem, :dest, :exped, :receb, :base, :icms, :aliq, :cst' : ''})`, {
			f: c.filial, ch: chave, tipo: reg.tipo, ...campos, ...(cte || {}), xml: completo ? xml : '', importou: completo ? 'S' : 'N',
		}, t);
		resultado = 'novo';
	} else {
		id = Number(atual.ID);
		// O resumo nunca rebaixa o que já veio completo; situação C/D do documento sempre vale
		const sets = ['NSU = GREATEST(NSU, :nsu)', 'DATA_AUTORIZACAO = IFNULL(DATA_AUTORIZACAO, :aut)'];
		if (campos.sit !== 'A') sets.push('SITUACAO_NFE = :sit');
		if (completo) {
			sets.push('CNPJ = :cnpj', 'NOME = :nome', 'IE = :ie', 'DATA_EMISSAO = :emissao', 'ENT_SAI = :es', 'VALOR_NFE = :valor', 'PROTOCOLO = :prot', 'XML = :xml', "IMPORTOU_XML = 'S'", 'NUMERO_CTE = IFNULL(:numero, NUMERO_CTE)');
			if (cte) sets.push('CNPJ_REMETENTE = :rem', 'CNPJ_DESTINATARIO = :dest', 'CNPJ_EXPEDIDOR = :exped', 'CNPJ_RECEBEDOR = :receb', 'BASE_ICMS = :base', 'VALOR_ICMS = :icms', 'ALIQ_ICMS = :aliq', 'CST = :cst');
		}
		await b.executar(`UPDATE ${PRI()}.nfe_destinadas SET ${sets.join(', ')} WHERE ID = :id`, { id, ...campos, ...(cte || {}), xml }, t);
		resultado = 'atualizado';
	}
	await gravarXml(id, completo ? 'COMPLETO' : 'RESUMO', xml, schema, nsu, t);
	if (cte && reg.documentos && reg.documentos.length) {
		const ja = new Set((await b.consultar(`SELECT CHAVE FROM ${PRI()}.cte_destinadas_documentos WHERE CTE_DESTINADA_ID = :id`, { id }, t)).map((l) => l.CHAVE));
		for (const ch of reg.documentos.filter((x) => !ja.has(x))) {
			await b.inserir(`INSERT INTO ${PRI()}.cte_destinadas_documentos (CTE_DESTINADA_ID, CHAVE) VALUES (:id, :ch)`, { id, ch }, t);
		}
	}
	return resultado;
}

/** Evento recebido pela distribuição: cancelamento e manifestações do próprio destinatário. */
async function gravarEvento(c, reg, xml, t) {
	const chave = soDigitos(reg.chave);
	const doc = await localizar(c.filial, reg.tipo, chave, t);
	if (!doc) return 'ignorado';
	const registrado = [135, 136, 155].includes(Number(reg.cStat));
	if (reg.tpEvento === documentos.CANCELAMENTO && registrado) {
		await b.executar(`UPDATE ${PRI()}.nfe_destinadas SET SITUACAO_NFE = 'C' WHERE ID = :id`, { id: doc.ID }, t);
		return 'cancelado';
	}
	const situacao = SITUACAO_EVENTO[reg.tpEvento];
	if (situacao && registrado && reg.autorCnpj.slice(0, 8) === c.cnpj.slice(0, 8)) {
		const [ja] = await b.consultar(`SELECT ID FROM ${PRI()}.eve_manifesto WHERE ID_NFE_DESTINADAS = :id AND EVENTO = :ev LIMIT 1`, { id: doc.ID, ev: reg.tpEvento }, t);
		if (!ja) {
			await registrarEvento(doc.ID, { evento: reg.tpEvento, cStat: reg.cStat, descricao: reg.descricao || '', mensagem: 'Evento recebido pela distribuição', protocolo: reg.protocolo, quando: reg.dataEvento, origem: 'SEFAZ', xml }, t);
		}
		// conclusiva sempre prevalece sobre a ciência
		const atual = Number(doc.SITUACAO_MANIFESTO) || 0;
		if (atual === 0 || (atual === 2 && conclusivo(situacao))) {
			await b.executar(`UPDATE ${PRI()}.nfe_destinadas SET SITUACAO_MANIFESTO = :s WHERE ID = :id`, { s: situacao, id: doc.ID }, t);
		}
		return 'evento';
	}
	return 'ignorado';
}

/** Linha em eve_manifesto (+ xml_manifesto_nfe com o XML do evento, como o desktop). */
async function registrarEvento(idDoc, { evento, cStat, descricao, mensagem, protocolo, quando, justificativa = null, usuario = null, origem = 'WEB', xml = '' }, t) {
	const dh = quando ? String(quando).replace('T', ' ').slice(0, 19) : configuracao.paraBanco(new Date());
	await b.inserir(`INSERT INTO ${PRI()}.eve_manifesto (ID_NFE_DESTINADAS, STATUS, EVENTO, DESCR_EVENTO, MSG_RETORNO, DATA_EVENTO, PROTOCOLO, DATA_HORA_EVENTO, JUSTIFICATIVA, USUARIO_ID, ORIGEM)
		VALUES (:id, :st, :ev, :desc, :msg, :data, :prot, :dh, :just, :u, :origem)`, {
		id: idDoc, st: Number(cStat) || 0, ev: evento, desc: String(descricao || '').slice(0, 100), msg: String(mensagem || '').slice(0, 200),
		data: dh.slice(0, 10), prot: soDigitos(protocolo) || '0', dh, just: justificativa, u: Number(usuario) || null, origem,
	}, t);
	if (xml) await b.inserir(`INSERT INTO ${PRI()}.xml_manifesto_nfe (ID_NFE_DESTINADAS, XML_EVENTO, XML_NFE) VALUES (:id, :xml, '')`, { id: idDoc, xml }, t);
}

/** Grava os documentos de um retorno. Devolve as contagens. */
async function gravarLote(c, retorno) {
	const cont = { novos: 0, atualizados: 0, eventos: 0, cancelados: 0, ignorados: 0, falhas: [] };
	for (const d of retorno.documentos) {
		if (d.erro) { cont.ignorados += 1; cont.falhas.push(`NSU ${d.nsu}: ${d.erro}`); continue; }
		const reg = documentos.interpretar(d.xml, d.schema);
		if (reg.ignorado) { cont.ignorados += 1; if (!/não tratado/.test(reg.motivo)) cont.falhas.push(`NSU ${d.nsu}: ${reg.motivo}`); continue; }
		try {
			const r = await b.emTransacao(null, (t) => (reg.especie === 'evento' ? gravarEvento(c, reg, d.xml, t) : gravarDocumento(c, reg, d.xml, d.schema, d.nsu, t)));
			if (r === 'novo') cont.novos += 1;
			else if (r === 'atualizado') cont.atualizados += 1;
			else if (r === 'evento') cont.eventos += 1;
			else if (r === 'cancelado') cont.cancelados += 1;
			else cont.ignorados += 1;
		} catch (e) {
			cont.ignorados += 1;
			cont.falhas.push(`NSU ${d.nsu}: ${e.message}`);
		}
	}
	return cont;
}

const lerParaLog = (texto) => {
	const r = soap.lerRetornoDist(texto);
	return { cStat: r.cStat, ultNsu: r.ultNSU, maxNsu: r.maxNSU, documentos: r.documentos.length, resumo: r.cStat === 137 || r.cStat === 138 ? null : r.xMotivo };
};

/**
 * Consulta a distribuição de um tipo ('NFE' | 'CTE') para a empresa. opcoes: { origem, usuario, env, agora, chamar }.
 * Devolve { tipo, lotes, novos, atualizados, eventos, cancelados, ignorados, falhas, cStat, mensagem, proxima, bloqueio, ult_nsu, max_nsu }.
 */
async function consultar(c, tipo, opcoes = {}) {
	conferirEmpresa(c);
	const env = opcoes.env || process.env;
	const chamar = opcoes.chamar || cliente.chamar;
	const estado = tipo === 'NFE' ? c.nfe : c.cte;
	const pode = regras.podeConsultar(estado, opcoes.agora || new Date());
	if (!pode.pode) throw new ErroDistribuicao(429, pode.motivo, { ate: configuracao.paraBanco(pode.ate) });
	if (!await configuracao.travar(c)) throw new ErroDistribuicao(409, 'Já existe uma busca na SEFAZ em andamento para esta empresa. Aguarde alguns minutos.');
	const total = { tipo, lotes: 0, novos: 0, atualizados: 0, eventos: 0, cancelados: 0, ignorados: 0, falhas: [], cStat: 0, mensagem: '', proxima: null, bloqueio: null, ult_nsu: estado.ultNsu, max_nsu: estado.maxNsu };
	try {
		const certificado = configuracao.certificadoAberto(c, { env });
		let atual = { ultNsu: estado.ultNsu, maxNsu: estado.maxNsu };
		for (let lote = 0; lote < constantes.NSU.maxLotesPorConsulta; lote += 1) {
			const servico = tipo === 'NFE' ? 'NFE_DIST' : 'CTE_DIST';
			const corpo = tipo === 'NFE'
				? soap.distNFe({ ambiente: c.ambiente, uf: c.cUF, cnpj: c.cnpj, ultNsu: atual.ultNsu })
				: soap.distCTe({ ambiente: c.ambiente, uf: c.cUF, cnpj: c.cnpj, ultNsu: atual.ultNsu });
			const texto = await chamar(constantes.url(servico, c.ambiente, env), corpo, soap.ACOES[servico], {
				servico: tipo === 'NFE' ? 'DIST_NFE' : 'DIST_CTE', empresa: c.filial, ambiente: c.ambiente, origem: opcoes.origem || 'buscar', usuario: opcoes.usuario,
				certificado, repetir: true, env, ler: lerParaLog,
			});
			const ret = soap.lerRetornoDist(texto);
			total.lotes += 1;
			total.cStat = ret.cStat;
			total.mensagem = ret.xMotivo;
			if (ret.cStat === 138) {
				const cont = await gravarLote(c, ret);
				['novos', 'atualizados', 'eventos', 'cancelados', 'ignorados'].forEach((k) => { total[k] += cont[k]; });
				total.falhas.push(...cont.falhas);
			}
			const depois = regras.aposRetorno(ret, atual, opcoes.agora || new Date());
			atual = { ultNsu: depois.ultNsu, maxNsu: depois.maxNsu };
			await configuracao.gravarNsu(c, tipo, { ...depois, ultimoRetorno: `${ret.cStat} - ${ret.xMotivo}` });
			Object.assign(total, { proxima: configuracao.paraBanco(depois.proxima), bloqueio: configuracao.paraBanco(depois.bloqueio), ult_nsu: depois.ultNsu, max_nsu: depois.maxNsu });
			if (depois.erro) total.erro = depois.erro;
			if (!depois.continuar) break;
		}
	} finally {
		await configuracao.soltar(c);
	}
	total.falhas = total.falhas.slice(0, 20);
	return total;
}

/**
 * XML completo do documento (para baixar, DANFE e conferência). NF-e sem o procNFe: só com ciência ou confirmação
 * (decisão 7: a ciência é pedida pelo usuário, manifestacao.js), consChNFe com o limite de 20 por hora.
 * Devolve { xml, completo: true } ou lança ErroDistribuicao.
 */
async function xmlCompleto(c, doc, opcoes = {}) {
	const gravado = await xmlGravado(doc.id, 'COMPLETO');
	if (gravado) return { xml: gravado, baixado: false };
	if (doc.tipo !== 'NFE') throw new ErroDistribuicao(404, 'O XML completo deste CT-e ainda não chegou pela distribuição.');
	if (![1, 2].includes(Number(doc.situacao_manifesto))) {
		throw new ErroDistribuicao(409, 'O XML completo da NF-e só fica disponível na SEFAZ depois da ciência ou da confirmação da operação.', { precisaCiencia: true });
	}
	conferirEmpresa(c);
	const env = opcoes.env || process.env;
	if (await logDfe.consultasPorChaveNaUltimaHora(c.filial) >= constantes.NSU.consultasChavePorHora) {
		throw new ErroDistribuicao(429, `A SEFAZ aceita até ${constantes.NSU.consultasChavePorHora} consultas por chave por hora para o mesmo CNPJ. Tente de novo mais tarde (a busca automática também traz o XML).`);
	}
	const certificado = configuracao.certificadoAberto(c, { env });
	const chamar = opcoes.chamar || cliente.chamar;
	const texto = await chamar(constantes.url('NFE_DIST', c.ambiente, env), soap.distNFe({ ambiente: c.ambiente, uf: c.cUF, cnpj: c.cnpj, chave: doc.chave }), soap.ACOES.NFE_DIST, {
		servico: 'CHAVE_NFE', empresa: c.filial, ambiente: c.ambiente, origem: opcoes.origem || 'xml', usuario: opcoes.usuario, certificado, env, ler: lerParaLog,
	});
	const ret = soap.lerRetornoDist(texto);
	if (ret.cStat === 656) {
		await configuracao.gravarNsu(c, 'NFE', { ...regras.aposRetorno(ret, c.nfe), ultimoRetorno: `${ret.cStat} - ${ret.xMotivo}` });
		throw new ErroDistribuicao(429, 'A SEFAZ bloqueou as consultas deste CNPJ por 1 hora (656 - consumo indevido).');
	}
	if (ret.cStat !== 138) throw new ErroDistribuicao(409, `A SEFAZ ainda não liberou o XML completo (${ret.cStat} - ${ret.xMotivo}). Tente de novo mais tarde.`);
	await gravarLote(c, ret);
	const xml = await xmlGravado(doc.id, 'COMPLETO');
	if (!xml) throw new ErroDistribuicao(409, 'A SEFAZ respondeu, mas sem o XML completo desta nota. Tente de novo mais tarde.');
	return { xml, baixado: true };
}

module.exports = { consultar, xmlCompleto, xmlGravado, gravarLote, gravarDocumento, gravarEvento, registrarEvento, conferirEmpresa, ErroDistribuicao, SITUACAO_EVENTO };

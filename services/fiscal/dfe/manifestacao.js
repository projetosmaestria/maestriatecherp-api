const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const constantes = require('./constantes');
const soap = require('./soap');
const cliente = require('./cliente');
const regras = require('./regras');
const evento = require('./evento');
const configuracao = require('./configuracao');
const distribuicao = require('./distribuicao');

/*
 * Manifestação do destinatário (NF-e: ciência 210210, confirmação 210200, desconhecimento 210220, operação não realizada
 * 210240 com justificativa de 15 a 255 caracteres) e evento do tomador do CT-e (610110 prestação em desacordo).
 *   - NF-e: lotes de até 20 eventos assinados no NFeRecepcaoEvento4 do Ambiente Nacional (cOrgao 91);
 *   - CT-e: um evento por vez no CTeRecepcaoEventoV4 da SEFAZ autorizadora (UF da chave);
 *   - 135/136 registram; 573 (duplicidade: o evento já estava registrado) também conta como registrado; qualquer outra
 *     rejeição volta com o motivo da SEFAZ e não é repetida (o desktop repetia a ciência sem limite);
 *   - registrado → eve_manifesto (com data e hora, justificativa, usuário e ORIGEM 'WEB') + xml_manifesto_nfe +
 *     nfe_destinadas.SITUACAO_MANIFESTO (1 confirmação, 2 ciência, 3 desconhecimento/desacordo, 4 não realizada).
 */

const PRI = () => bancoEmpresa.banco('principal');
const REGISTRADO = [135, 136];
const DUPLICIDADE = 573;
const pedacos = (lista, n) => Array.from({ length: Math.ceil(lista.length / n) }, (x, i) => lista.slice(i * n, i * n + n));

async function gravarRegistro(doc, ev, ret, { justificativa, usuario, xml }) {
	const situacao = distribuicao.SITUACAO_EVENTO[ev];
	await b.emTransacao(null, async (t) => {
		const def = constantes.EVENTOS_NFE[ev] || constantes.EVENTOS_CTE[ev];
		await distribuicao.registrarEvento(doc.id, {
			evento: ev, cStat: ret.cStat, descricao: def.rotulo, mensagem: ret.xMotivo, protocolo: ret.nProt, quando: ret.dhRegEvento || null,
			justificativa: justificativa || null, usuario, origem: 'WEB', xml,
		}, t);
		await b.executar(`UPDATE ${PRI()}.nfe_destinadas SET SITUACAO_MANIFESTO = :s WHERE ID = :id AND (:s <> 2 OR SITUACAO_MANIFESTO = 0)`, { s: situacao, id: doc.id }, t);
	});
}

/**
 * Envia o evento para os documentos (linhas de consulta.lerDocumentos, todos da mesma empresa).
 * Devolve { evento, rotulo, resultados: [{ id, chave, ok, mensagem, protocolo }], registrados, recusados }.
 */
async function manifestar(c, docs, ev, justificativa = '', opcoes = {}) {
	distribuicao.conferirEmpresa(c);
	const def = constantes.EVENTOS_NFE[ev] || constantes.EVENTOS_CTE[ev];
	if (!def) throw new distribuicao.ErroDistribuicao(422, 'Escolha a manifestação.');
	let just = '';
	try { just = evento.conferirJustificativa(ev, justificativa); } catch (e) { throw new distribuicao.ErroDistribuicao(422, e.message, { erros: [e.message] }); }
	const env = opcoes.env || process.env;
	const chamar = opcoes.chamar || cliente.chamar;
	const resultados = [];
	const aptos = [];
	for (const d of docs) {
		const motivo = (constantes.EVENTOS_CTE[ev] ? d.tipo !== 'CTE' : d.tipo !== 'NFE') ? `"${def.rotulo}" não vale para ${d.tipo === 'CTE' ? 'CT-e' : 'NF-e'}.` : regras.motivoBloqueio(d, ev);
		if (motivo) resultados.push({ id: d.id, chave: d.chave, ok: false, mensagem: motivo });
		else aptos.push(d);
	}
	if (!aptos.length) return resumo(ev, def, resultados);
	const certificado = configuracao.certificadoAberto(c, { env });
	const base = { empresa: c.filial, ambiente: c.ambiente, origem: opcoes.origem || 'manifestar', usuario: opcoes.usuario, certificado, env };

	if (constantes.EVENTOS_NFE[ev]) {
		for (const lote of pedacos(aptos, 20)) {
			const assinados = lote.map((d) => ({ d, e: evento.eventoNFe({ evento: ev, chave: d.chave, cnpj: c.cnpj, ambiente: c.ambiente, justificativa: just, certificado }) }));
			let ret;
			try {
				const texto = await chamar(constantes.url('NFE_EVENTO', c.ambiente, env), soap.envelopeEventoNFe(assinados.map((x) => x.e.xml), Date.now()), soap.ACOES.NFE_EVENTO, {
					...base, servico: 'EVENTO_NFE', ler: (t) => { const r = soap.lerRetornoEventoNFe(t); return { cStat: (r.eventos[0] || r).cStat, documentos: r.eventos.length, resumo: (r.eventos.find((x) => !REGISTRADO.includes(x.cStat)) || {}).xMotivo || null }; },
				});
				ret = soap.lerRetornoEventoNFe(texto);
			} catch (e) {
				lote.forEach((d) => resultados.push({ id: d.id, chave: d.chave, ok: false, mensagem: `Não enviado: ${e.message}` }));
				continue;
			}
			for (const { d, e } of assinados) {
				const r = ret.eventos.find((x) => x.chave === d.chave);
				if (!r) { resultados.push({ id: d.id, chave: d.chave, ok: false, mensagem: `A SEFAZ não devolveu o resultado deste evento (${ret.cStat} - ${ret.xMotivo}).` }); continue; }
				if (REGISTRADO.includes(r.cStat) || r.cStat === DUPLICIDADE) {
					await gravarRegistro(d, ev, r, { justificativa: just, usuario: opcoes.usuario, xml: e.xml });
					resultados.push({ id: d.id, chave: d.chave, ok: true, protocolo: r.nProt, mensagem: r.cStat === DUPLICIDADE ? 'O evento já estava registrado na SEFAZ.' : `${r.cStat} - ${r.xMotivo}` });
				} else resultados.push({ id: d.id, chave: d.chave, ok: false, mensagem: `${r.cStat} - ${r.xMotivo}` });
			}
		}
	} else {
		for (const d of aptos) {
			const uf = constantes.UF_DO_CODIGO[String(d.chave).slice(0, 2)] || '';
			const url = constantes.urlEventoCte(uf, c.ambiente, env);
			if (!url) {
				resultados.push({ id: d.id, chave: d.chave, ok: false, mensagem: `O endereço do evento do CT-e da SEFAZ autorizadora (${uf || 'UF desconhecida'}) ainda não foi configurado no servidor da API (DFE_URL_CTE_EVENTO_${uf}_${constantes.AMBIENTES[c.ambiente]}). Fale com o suporte da Xkey.` });
				continue;
			}
			try {
				const e = evento.eventoCTe({ evento: ev, chave: d.chave, cnpj: c.cnpj, ambiente: c.ambiente, justificativa: just, certificado });
				const texto = await chamar(url, soap.envelopeEventoCTe(e.xml), soap.ACOES.CTE_EVENTO, {
					...base, servico: 'EVENTO_CTE', ler: (t) => { const r = soap.lerRetornoEventoCTe(t); return { cStat: r.cStat, documentos: 1, resumo: REGISTRADO.includes(r.cStat) ? null : r.xMotivo }; },
				});
				const r = soap.lerRetornoEventoCTe(texto);
				if (REGISTRADO.includes(r.cStat) || r.cStat === DUPLICIDADE) {
					await gravarRegistro(d, ev, r, { justificativa: just, usuario: opcoes.usuario, xml: e.xml });
					resultados.push({ id: d.id, chave: d.chave, ok: true, protocolo: r.nProt, mensagem: r.cStat === DUPLICIDADE ? 'O evento já estava registrado na SEFAZ.' : `${r.cStat} - ${r.xMotivo}` });
				} else resultados.push({ id: d.id, chave: d.chave, ok: false, mensagem: `${r.cStat} - ${r.xMotivo}` });
			} catch (e) {
				resultados.push({ id: d.id, chave: d.chave, ok: false, mensagem: `Não enviado: ${e.message}` });
			}
		}
	}
	return resumo(ev, def, resultados, just);
}

function resumo(ev, def, resultados, justificativa = '') {
	return {
		evento: ev, rotulo: def.rotulo, justificativa, resultados,
		registrados: resultados.filter((r) => r.ok).length, recusados: resultados.filter((r) => !r.ok).length,
	};
}

module.exports = { manifestar };

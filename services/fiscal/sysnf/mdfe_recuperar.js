const parametros = require('./parametros');
const { requisitar } = require('./cliente');
const { ErroDocumento, traduzir } = require('./erros');
const { assinaturaConfere } = require('./cte_xml');
const { lerAutorizado, lerAssinado } = require('./mdfe_xml');
const mdfe = require('./mdfe');

/*
 * "Recuperar XML" do MDF-e (menu do Gerenciador de MDF-e do desktop, FuncoesVendas.RecuperarXMLMDFe).
 *
 * O desktop monta o MDF-e de novo pelo cadastro, assina outra vez e guarda esse XML no lugar do autorizado, apagando o do
 * cancelamento. Aqui só entra o XML que a SEFAZ autorizou, e o do cancelamento nunca é mexido:
 *   1. o que já está guardado no SAX, se estiver completo (nada muda);
 *   2. o arquivo que o usuário enviou, com a assinatura conferida e o digest igual ao da SEFAZ;
 *   3. o que o SysNF guardou na transmissão;
 *   4. MDF-e assinado sem o protocolo: o protocolo vem da SEFAZ e só é juntado se o digest for o mesmo.
 *
 * Digest da SEFAZ: o da consulta. Quando ela não o devolve (MDF-e antigo ou SEFAZ fora), vale o gravado na autorização
 * (cad_mdfe.digest_value_mdfe). Sem nenhum dos dois, o arquivo não é aceito.
 */
const RECUPERAVEIS = ['A', 'E', 'C'];
const NS = 'http://www.portalfiscal.inf.br/mdfe';
const texto = (v) => String(v ?? '').trim();
const semBom = (v) => String(v ?? '').replace(/^\uFEFF/, '').trim();

const recusar = (mensagem) => { throw new ErroDocumento(422, mensagem, { codigo: 'arquivo_invalido' }); };

/** O que há no XML ({ chave, digest, completo, protocolo }), sem recusar: null se não for um MDF-e assinado. */
function analisar(xml) {
	if (!semBom(xml)) return null;
	let assinado;
	try { assinado = lerAssinado(xml); } catch (e) { return null; }
	try {
		const { protocolo, digestProtocolo } = lerAutorizado(xml);
		return { ...assinado, protocolo, completo: !digestProtocolo || digestProtocolo === assinado.digest };
	} catch (e) { return { ...assinado, protocolo: '', completo: false }; }
}

/** mdfeProc com o MDF-e assinado e o protocolo devolvido pela SEFAZ, sem mexer no texto assinado; '' se faltar algum. */
function juntarProtocolo(xml, protocolo) {
	const [manifesto] = String(xml).match(/<MDFe[\s>][\s\S]*<\/MDFe>/) || [];
	if (!manifesto || !/<protMDFe[\s>]/.test(String(protocolo || ''))) return '';
	return `<mdfeProc xmlns="${NS}" versao="3.00">${manifesto}${semBom(protocolo).replace(/^\s*<\?xml[^>]*\?>/, '').trim()}</mdfeProc>`;
}

/** O arquivo enviado é deste MDF-e e está com a assinatura íntegra. */
function conferirArquivo(arquivo, cab) {
	const a = lerAssinado(arquivo);
	if (a.chave !== cab.chave) recusar(`O arquivo é de outro MDF-e (chave ${a.chave}).`);
	if (!assinaturaConfere(arquivo, a.chave, 'MDFe')) recusar('A assinatura do arquivo não confere: o conteúdo foi alterado depois da autorização ou o arquivo está incompleto.');
	return { xml: semBom(arquivo), ...analisar(arquivo) };
}

async function doSysnf(config, chave, opcoes) {
	try {
		const r = await requisitar(config, { caminho: `/api/v1/mdfe/${chave}/xml`, binario: true, ...opcoes });
		return r.arquivo && r.arquivo.buffer ? r.arquivo.buffer.toString('utf8') : '';
	} catch (e) {
		if (e.status !== 404) console.error('MDF-e: XML não veio do SysNF:', e.message);
		return '';
	}
}

/**
 * Recupera o XML autorizado e guarda em xml_mdfe. `arquivo`: texto do XML enviado (opcional). Devolve { gravado, origem
 * ('guardado' | 'arquivo' | 'sysnf' | 'sefaz'), protocolo, mensagem }. 409 situação sem XML autorizado ou empresa sem o SysNF;
 * 422 (arquivo_invalido) arquivo recusado; 404 (xml_nao_encontrado) quando só o arquivo resolve; 503 sem o digest da SEFAZ.
 */
async function recuperar(id, { arquivo = '' } = {}, { http, env } = {}) {
	const cab = await mdfe.lerCabecalho(id);
	const s = cab.situacao;
	if (!RECUPERAVEIS.includes(s)) {
		throw new ErroDocumento(409, `O MDF-e está ${mdfe.SITUACOES[s] || s}: só há XML autorizado depois da resposta da SEFAZ.${['T', 'P'].includes(s) ? ' Use "Consultar na SEFAZ".' : ''}`, { situacao: s });
	}
	if (!cab.chave) throw new ErroDocumento(422, 'O MDF-e não tem a chave de acesso gravada.', { situacao: s });

	const doMdfe = (a) => Boolean(a && a.chave === cab.chave);
	const { autorizado: guardado } = await mdfe.lerXml(cab.codigo);
	const doBanco = analisar(guardado);
	if (doMdfe(doBanco) && doBanco.completo) return { gravado: false, origem: 'guardado', protocolo: doBanco.protocolo, mensagem: 'O XML autorizado deste MDF-e já está guardado no MaestriaTech.' };
	const enviado = semBom(arquivo) ? conferirArquivo(arquivo, cab) : null;

	const gravar = async (xml, origem, mensagem) => {
		await mdfe.gravarXml(cab.codigo, mdfe.xmlAscii(semBom(xml)));
		return { gravado: true, origem, protocolo: analisar(xml).protocolo, mensagem };
	};
	const config = await parametros.ler(cab.filial);
	let semSysnf = '';
	try { mdfe.exigirConfiguracao(config, env); } catch (e) { semSysnf = e.message; }
	const opcoes = { http, env: env || process.env };
	const consultar = async () => {
		if (semSysnf) return null;
		try { return await mdfe.consultarNaSefaz(config, cab.chave, await mdfe.ambienteDoMdfe(cab), opcoes); } catch (e) {
			console.error('MDF-e: a SEFAZ não respondeu na recuperação do XML:', traduzir(e).message);
			return null;
		}
	};
	const daSefaz = (r) => texto(r && r.digest_sefaz) || texto(cab.digest_value_mdfe);

	const candidatos = [];
	if (enviado) {
		const r = await consultar();
		const digest = daSefaz(r);
		if (!digest) throw new ErroDocumento(503, 'Não foi possível conferir o arquivo: a SEFAZ não devolveu os dados da autorização agora, e o MaestriaTech não os tem gravados. Tente de novo mais tarde.', { codigo: 'conferencia_indisponivel' });
		if (digest !== enviado.digest) recusar('O arquivo não é o XML que a SEFAZ autorizou para este MDF-e: o conteúdo é diferente.');
		if (enviado.completo) return gravar(enviado.xml, 'arquivo', 'O XML do arquivo foi conferido e guardado no MaestriaTech.');
		candidatos.push({ xml: enviado.xml, r });
	} else {
		const xml = semSysnf ? '' : await doSysnf(config, cab.chave, opcoes);
		const a = analisar(xml);
		if (doMdfe(a) && a.completo) return gravar(xml, 'sysnf', 'O XML autorizado foi recuperado do SysNF e guardado no MaestriaTech.');
		if (doMdfe(a)) candidatos.push({ xml });
		if (doMdfe(doBanco)) candidatos.push({ xml: guardado });
	}
	if (candidatos.length && !semSysnf) {
		const r = candidatos[0].r || (await consultar());
		if (!r || !r.protocolo_xml) throw new ErroDocumento(503, 'O XML está sem o protocolo, e a SEFAZ não o devolveu agora. Tente de novo em alguns minutos ou envie o XML autorizado (mdfeProc).', { codigo: 'protocolo_indisponivel' });
		for (const c of candidatos) {
			const junto = juntarProtocolo(c.xml, r.protocolo_xml);
			const j = analisar(junto);
			if (doMdfe(j) && j.completo && daSefaz(r) === j.digest && assinaturaConfere(junto, j.chave, 'MDFe')) return gravar(junto, 'sefaz', 'O protocolo veio da SEFAZ e o XML autorizado foi guardado no MaestriaTech.');
		}
	}
	if (enviado) recusar(semSysnf ? 'O arquivo está sem o protocolo de autorização, e a empresa não consulta a SEFAZ pelo SysNF. Envie o XML com o protocolo (mdfeProc).' : 'Não foi possível juntar o protocolo da SEFAZ ao arquivo. Envie o XML com o protocolo (mdfeProc).');
	throw new ErroDocumento(404, 'O XML autorizado não está no MaestriaTech nem no SysNF. Envie o arquivo XML do MDF-e: o que o MaestriaTech desktop gravou ao transmitir ou o enviado à contabilidade.', { codigo: 'xml_nao_encontrado' });
}

module.exports = { recuperar, analisar, juntarProtocolo };

const { DOMParser } = require('@xmldom/xmldom');
const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar } = require('./cliente');
const { ErroDocumento } = require('./erros');
const { tipoDoDocumento, NOMES } = require('./roteador');
const { assinaturaConfere } = require('./cte_xml');

/*
 * XML da nota (NF-e, NFC-e e NFS-e) guardado em xml_fatur: leitura e "Recuperar XML" do Gerenciador de faturamentos.
 *
 * O desktop (ConsNF.pas) monta a nota de novo pelo cadastro atual e guarda esse XML, que não é o documento autorizado. Aqui, como
 * no CT-e (cte_xml.js), só entra o XML original:
 *   1. o arquivo que o usuário anexou (NF-e e NFC-e), com a chave e a assinatura conferidas e o conteúdo igual ao autorizado
 *      (digest ou protocolo gravados na nota; sem eles, o digest que a SEFAZ devolve);
 *   2. o que o SysNF guardou na transmissão (o único caminho da NFS-e, que o SAX só emite por ele).
 * O XML da NFC-e no SysNF é o assinado, sem o protocolo de autorização: é aceito (o protocolo está em cad_nf). O da NF-e só com o
 * protocolo (nfeProc), que é o que o destinatário precisa receber.
 */
const PRI = () => bancoEmpresa.banco('principal');
const NS = { nfe: 'http://www.portalfiscal.inf.br/nfe', nfse: 'http://www.sped.fazenda.gov.br/nfse', assinatura: 'http://www.w3.org/2000/09/xmldsig#' };
const LIMITE = 5 * 1024 * 1024;
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const semZeros = (v) => (/^0*$/.test(so(v)) ? '' : so(v));
const paraTexto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? ''));
const limpo = (xml) => String(xml ?? '').replace(/^\uFEFF/, '').trim();
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');

const SITUACOES = { N: 'não transmitida', T: 'em transmissão', R: 'rejeitada', P: 'pendente', A: 'autorizada', D: 'denegada', C: 'cancelada' };
const COLUNAS = { nfe: 'XML_NFE', nfce: 'XML_NFE', nfse: 'XML_NFSE' };
const COLUNAS_CANCELAMENTO = { nfe: 'XML_PED_CANC', nfce: 'XML_PED_CANC', nfse: 'XML_NFSE_CANCELADA' };
// Menos que isso não é um XML de nota (há registros truncados, com só o início da tag)
const TAMANHO_MINIMO = 200;

/**
 * Qual documento a nota é e a situação dele: { tipo, nome, situacao, chave }. Vale o modelo da série e os serviços; se só o outro
 * documento foi transmitido (NFS-e numa série modelo 55, NF-e numa série sem modelo), a nota é ele.
 */
function documentoDe({ modelo, servicos, situacao_nfe, situacao_nfse, chave_nfe, cod_verificacao_nfse }) {
	const nfe = texto(situacao_nfe) || 'N';
	const nfse = texto(situacao_nfse) || 'N';
	let tipo = tipoDoDocumento(modelo, int(servicos) > 0) || 'nfe';
	if (tipo === 'nfse' && nfse === 'N' && nfe !== 'N') tipo = 'nfe';
	else if (tipo !== 'nfse' && nfe === 'N' && nfse !== 'N') tipo = 'nfse';
	const chave = tipo === 'nfse' ? so(cod_verificacao_nfse) : so(chave_nfe);
	return {
		tipo, nome: NOMES[tipo], situacao: tipo === 'nfse' ? nfse : nfe,
		chave: chave.length === (tipo === 'nfse' ? 50 : 44) && !/^0+$/.test(chave) ? chave : '',
	};
}

/** A nota com o que o XML e o e-mail usam. 404 se não existir. */
async function lerNota(fatur) {
	const [n] = await b.consultar(`SELECT N.CODIGO, N.FILIAL, N.NUMERO_NF, N.CLI_FOR, N.CODIGO_CLI_FOR, N.TRANSPORTADORA, N.ERRO_GRAV, N.CANCELADA,
			N.SITUACAO_NFE, N.CHAVE_NFE, N.PROTOCOLO_NFE, N.DIGEST_VALUE_NFE, N.AMBIENTE_NFE, N.SITUACAO_NFSE, N.NUMERO_NFSE, N.COD_VERIFICACAO_NFSE, N.AMBIENTE_NFSE,
			S.MODELO, S.ORIGEM, S.SERIE AS SERIE_NUM, S.NOME AS SERIE_NOME, (SELECT COUNT(*) FROM ${PRI()}.mvto_servicos MS WHERE MS.CHAVE_MVTO = N.CODIGO) AS QTD_SERVICOS
		FROM ${PRI()}.cad_nf N LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE WHERE N.CODIGO = :f`, { f: int(fatur) });
	if (!n) throw new ErroDocumento(404, 'Faturamento não encontrado.');
	const doc = documentoDe({ modelo: n.MODELO, servicos: n.QTD_SERVICOS, situacao_nfe: n.SITUACAO_NFE, situacao_nfse: n.SITUACAO_NFSE, chave_nfe: n.CHAVE_NFE, cod_verificacao_nfse: n.COD_VERIFICACAO_NFSE });
	return {
		...doc, codigo: int(n.CODIGO), filial: int(n.FILIAL), serie: texto(n.SERIE_NUM) || texto(n.SERIE_NOME), terceiros: texto(n.ORIGEM) === 'T',
		numero: doc.tipo === 'nfse' ? int(n.NUMERO_NFSE) || int(n.NUMERO_NF) : int(n.NUMERO_NF),
		protocolo: semZeros(n.PROTOCOLO_NFE), digest: texto(n.DIGEST_VALUE_NFE),
		homologacao: int(doc.tipo === 'nfse' ? n.AMBIENTE_NFSE : n.AMBIENTE_NFE) === 2, comErro: texto(n.ERRO_GRAV) === 'S',
		cancelada: doc.situacao === 'C' || texto(n.CANCELADA) === 'S', cli_for: texto(n.CLI_FOR), codigo_cli_for: int(n.CODIGO_CLI_FOR), transportadora: int(n.TRANSPORTADORA),
	};
}

/** XML guardado no SAX ('' quando não há ou está truncado). */
async function lerGuardado(nota, cancelamento = false) {
	const coluna = (cancelamento ? COLUNAS_CANCELAMENTO : COLUNAS)[nota.tipo];
	const [x] = await b.consultar(`SELECT ${coluna} AS xml FROM ${PRI()}.xml_fatur WHERE FATUR = :f ORDER BY CODIGO DESC LIMIT 1`, { f: nota.codigo });
	const xml = limpo(paraTexto(x && x.xml));
	return xml.length >= TAMANHO_MINIMO && xml.startsWith('<') ? xml : '';
}

async function gravar(nota, xml) {
	const coluna = COLUNAS[nota.tipo];
	await b.emTransacao(null, async (t) => {
		const [x] = await b.consultar(`SELECT CODIGO FROM ${PRI()}.xml_fatur WHERE FATUR = :f ORDER BY CODIGO DESC LIMIT 1 FOR UPDATE`, { f: nota.codigo }, t);
		if (x) await b.executar(`UPDATE ${PRI()}.xml_fatur SET ${coluna} = :xml WHERE CODIGO = :c`, { xml: xmlAscii(limpo(xml)), c: int(x.CODIGO) }, t);
		else await b.executar(`INSERT INTO ${PRI()}.xml_fatur (FATUR, ${coluna}) VALUES (:f, :xml)`, { f: nota.codigo, xml: xmlAscii(limpo(xml)) }, t);
	});
}

function abrir(xml) {
	const falhar = (nivel, mensagem) => { if (nivel !== 'warning') throw new Error(mensagem); };
	return new DOMParser({ onError: falhar }).parseFromString(limpo(xml), 'text/xml');
}
const primeiro = (no, tag, ns) => (no ? no.getElementsByTagNameNS(ns, tag)[0] : null) || null;
const valorDe = (no, tag, ns) => { const e = primeiro(no, tag, ns); return e ? texto(e.textContent) : ''; };

/**
 * O que há no XML: { servico, modelo, chave, digest, protocolo, completo }; null se não for uma nota (ou se tiver mais de uma).
 * `completo`: NF-e/NFC-e com o protocolo da mesma chave e do mesmo digest; NFS-e (padrão nacional) com a chave.
 */
function analisar(xml) {
	if (!/<(\w+:)?inf(NFe|NFSe)[\s>]/.test(String(xml || ''))) return null;
	let doc;
	try { doc = abrir(xml); } catch (e) { return null; }
	const notas = doc.getElementsByTagNameNS(NS.nfe, 'infNFe');
	const servicos = doc.getElementsByTagNameNS(NS.nfse, 'infNFSe');
	if (notas.length + servicos.length !== 1) return null;
	if (servicos.length) {
		const chave = so(servicos[0].getAttribute('Id'));
		return { servico: true, modelo: '', chave, digest: '', protocolo: '', completo: chave.length === 50 };
	}
	const chave = so(notas[0].getAttribute('Id'));
	const prot = primeiro(doc, 'infProt', NS.nfe);
	const digestProtocolo = valorDe(prot, 'digVal', NS.nfe);
	const r = { servico: false, modelo: chave.slice(20, 22), chave, digest: valorDe(doc, 'DigestValue', NS.assinatura), protocolo: so(valorDe(prot, 'nProt', NS.nfe)) };
	r.completo = Boolean(r.protocolo && so(valorDe(prot, 'chNFe', NS.nfe)) === chave && (!digestProtocolo || digestProtocolo === r.digest));
	return r;
}

/** O XML é desta nota? Sem a chave gravada na nota, não há com o que comparar. */
const daNota = (a, nota) => Boolean(a && a.servico === (nota.tipo === 'nfse') && (!nota.chave || a.chave === nota.chave));
/** Serve para entregar ao destinatário: NF-e só com o protocolo; na NFC-e basta o XML assinado. */
const serve = (a, nota) => daNota(a, nota) && (a.completo || (nota.tipo === 'nfce' && Boolean(a.digest)));

function exigirSituacao(nota) {
	if (nota.terceiros) throw new ErroDocumento(422, `Esta ${nota.nome} não é de emissão própria (série de terceiros): o XML fica com quem a emitiu.`);
	const aceitas = nota.tipo === 'nfse' ? ['A', 'C'] : ['A', 'C', 'D'];
	if (!aceitas.includes(nota.situacao)) {
		throw new ErroDocumento(409, `A ${nota.nome} está ${SITUACOES[nota.situacao] || nota.situacao}: só há XML depois da autorização.${['T', 'P'].includes(nota.situacao) ? ' Consulte a situação da nota primeiro.' : ''}`, { situacao: nota.situacao });
	}
	if (!nota.chave) throw new ErroDocumento(422, `A ${nota.nome} não tem a chave de acesso gravada: não há como conferir o XML.`, { situacao: nota.situacao });
}

/** Digest que a SEFAZ autorizou, pela consulta do SysNF ('' quando não dá para consultar). */
async function digestDaSefaz(nota, config, opcoes) {
	try {
		const r = await require('./nfe')[nota.tipo].consultarNaSefaz(config, nota.chave, '', opcoes);
		return texto(((r.bruto && r.bruto.sefaz) || {}).digest_value || (r.bruto || {}).digest_value);
	} catch (e) {
		console.error(`${nota.nome}: digest não veio da SEFAZ:`, e.message);
		return '';
	}
}

/** O arquivo anexado, conferido. 422 (codigo arquivo_invalido) quando não é o XML autorizado desta nota. */
async function conferirArquivo(arquivo, nota, { config, opcoes }) {
	const recusar = (m) => { throw new ErroDocumento(422, m, { codigo: 'arquivo_invalido' }); };
	if (nota.tipo === 'nfse') recusar('O XML da NFS-e vem do SysNF: não é preciso anexar o arquivo.');
	const xml = limpo(arquivo);
	if (xml.length > LIMITE) recusar(`O arquivo passou de 5 MB: não é o XML de uma ${nota.nome}.`);
	const a = analisar(xml);
	if (!a || a.servico) recusar(`O arquivo não é o XML de uma ${nota.nome}.`);
	if (a.chave !== nota.chave) recusar(`O arquivo é de outra nota (chave ${a.chave || 'não informada'}).`);
	if (!assinaturaConfere(xml, a.chave, 'NFe')) recusar('A assinatura do arquivo não confere: o conteúdo foi alterado depois da autorização ou o arquivo está incompleto.');
	if (nota.tipo === 'nfe' && !a.completo) recusar('O arquivo está sem o protocolo de autorização. Anexe o XML autorizado da NF-e, com o protocolo.');
	// Assinatura íntegra não basta: a empresa pode ter assinado outra versão da mesma nota. O conteúdo precisa ser o autorizado
	// (na nota cancelada, o protocolo gravado pode ser o do cancelamento)
	const mesmoProtocolo = Boolean(nota.protocolo && a.completo && a.protocolo === nota.protocolo);
	if (mesmoProtocolo || (nota.digest && nota.digest === a.digest)) return { xml, ...a };
	const digest = nota.digest || (config ? await digestDaSefaz(nota, config, opcoes) : '');
	if (!digest) recusar('Não foi possível confirmar que o arquivo é o XML autorizado: a nota não tem os dados da autorização gravados e a SEFAZ não foi consultada. Consulte a situação da nota e tente de novo.');
	if (digest !== a.digest) recusar(`O arquivo não é o XML autorizado desta ${nota.nome}: o conteúdo é diferente do que a SEFAZ autorizou.`);
	return { xml, ...a };
}

/**
 * Recupera o XML da nota e guarda em xml_fatur. `arquivo`: texto do XML anexado (opcional). Devolve { gravado, origem ('guardado' |
 * 'arquivo' | 'sysnf'), protocolo, mensagem }. 409 situação sem XML; 422 arquivo recusado; 404 ou 503 com codigo xml_nao_encontrado
 * quando o arquivo resolve, ou xml_indisponivel na NFS-e.
 */
async function recuperar(fatur, { arquivo = '' } = {}, { http, env } = {}) {
	const nota = await lerNota(fatur);
	exigirSituacao(nota);
	const guardado = analisar(await lerGuardado(nota));
	if (daNota(guardado, nota) && guardado.completo) return { gravado: false, origem: 'guardado', protocolo: guardado.protocolo, mensagem: `O XML desta ${nota.nome} já está guardado no MaestriaTech.` };

	const cfg = await parametros.ler(nota.filial);
	const config = cfg.emite(nota.tipo) ? cfg : null;
	const opcoes = { http, env: env || process.env };
	const semProtocolo = nota.tipo === 'nfce' ? ' Ele está sem o protocolo, que continua gravado na nota.' : '';

	if (texto(arquivo)) {
		const a = await conferirArquivo(arquivo, nota, { config, opcoes });
		await gravar(nota, a.xml);
		return { gravado: true, origem: 'arquivo', protocolo: a.protocolo, mensagem: `O XML do arquivo foi conferido e guardado no MaestriaTech.${a.completo ? '' : semProtocolo}` };
	}
	if (serve(guardado, nota)) return { gravado: false, origem: 'guardado', protocolo: '', mensagem: `O XML desta ${nota.nome} já está guardado no MaestriaTech.${semProtocolo}` };

	let falha = '';
	if (config) {
		try {
			const caminho = nota.tipo === 'nfse' ? `/api/v1/nfse/chave/${nota.chave}/xml` : `/api/v1/${nota.tipo}/${nota.chave}/xml`;
			const r = await requisitar(config, { caminho, binario: true, ...opcoes });
			const xml = r.arquivo && r.arquivo.buffer ? r.arquivo.buffer.toString('utf8') : '';
			const a = analisar(xml);
			if (serve(a, nota) && a.chave === nota.chave) {
				await gravar(nota, xml);
				return { gravado: true, origem: 'sysnf', protocolo: a.protocolo, mensagem: `O XML foi recuperado do SysNF e guardado no MaestriaTech.${a.completo ? '' : semProtocolo}` };
			}
		} catch (e) {
			if (e.status !== 404) { console.error(`${nota.nome}: XML não veio do SysNF:`, e.message); falha = 'O SysNF não respondeu agora. Tente de novo em alguns minutos.'; }
		}
	}
	const servico = nota.tipo === 'nfse';
	const onde = `O XML desta ${nota.nome} não está no MaestriaTech${config ? ' nem no SysNF' : ''}.`;
	if (servico) {
		throw new ErroDocumento(falha ? 503 : 404, falha || `${onde} ${config ? 'Baixe-o no portal da NFS-e.' : 'A empresa não emite NFS-e pelo SysNF, de onde ele seria recuperado.'}`, { codigo: 'xml_indisponivel' });
	}
	throw new ErroDocumento(falha ? 503 : 404, `${falha ? `${falha} Se preferir, anexe` : `${onde} Anexe`} o arquivo XML original (da pasta de notas emitidas do MaestriaTech desktop ou o enviado à contabilidade).`, { codigo: 'xml_nao_encontrado' });
}

module.exports = { SITUACOES, TAMANHO_MINIMO, COLUNAS, COLUNAS_CANCELAMENTO, documentoDe, lerNota, lerGuardado, analisar, daNota, serve, recuperar };

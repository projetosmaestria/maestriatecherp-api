const { DOMParser } = require('@xmldom/xmldom');
const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar, ErroSysnf } = require('./cliente');
const { ErroDocumento, traduzir } = require('./erros');
const { semAcentos, somenteAscii } = require('./nfse_dps');

/*
 * Carta de correção da NF-e pela chave de acesso (desktop: ConsNF > "Gerar e enviar carta avulsa", CadCartaCorrecao.pas): serve à nota
 * que não está no SAX. Empresa, série e número saem da chave; a situação e a sequência vêm da SEFAZ, pelo SysNF. A carta fica em
 * principal.carta_correcao, a mesma tabela do desktop. Aqui também ficam o histórico e o texto usados pela carta da nota que está no SAX
 * (nfe.js corrigir, que guarda em cad_nf e xml_fatur). Ver docs/sysnf/carta_correcao.md.
 */
const PRI = () => bancoEmpresa.banco('principal');
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const int = (v) => Math.trunc(Number(v)) || 0;
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');
const paraTexto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? ''));
const NS = 'http://www.portalfiscal.inf.br/nfe';

const LIMITES = { minimo: 15, maximo: 1000, cartas: 20 };
/** A SEFAZ aceita a carta até 720 horas (30 dias) depois da autorização; algumas aceitam depois: só avisa. */
const PRAZO_DIAS = 30;
const SITUACOES = { autorizada: 'Autorizada', cancelada: 'Cancelada', denegada: 'Denegada' };

/** O texto como vai no XML: uma linha só, sem acentos nem símbolos. */
const limparCorrecao = (v) => somenteAscii(semAcentos(texto(v).replace(/\s+/g, ' '))).trim();

/** Texto pronto para o envio; 422 fora do tamanho (nada é cortado em silêncio). */
function textoDaCorrecao(v) {
	const t = limparCorrecao(v);
	if (t.length < LIMITES.minimo || t.length > LIMITES.maximo) {
		throw new ErroDocumento(422, `O texto da correção deve ter de ${LIMITES.minimo} a ${LIMITES.maximo} caracteres (tem ${t.length}).`);
	}
	return t;
}

/** Dígito verificador da chave (módulo 11, pesos 2 a 9 da direita para a esquerda). */
function digitoConfere(chave) {
	const soma = [...chave.slice(0, 43)].reverse().reduce((t, n, i) => t + Number(n) * (2 + (i % 8)), 0);
	const resto = soma % 11;
	return Number(chave[43]) === (resto < 2 ? 0 : 11 - resto);
}

/** O que a chave diz da nota: { chave, cnpj, serie, numero, emissao: 'AAAA-MM' }. 422 se não for de uma NF-e. */
function lerChave(valor) {
	const chave = so(valor);
	if (chave.length !== 44) throw new ErroDocumento(422, `A chave de acesso tem 44 números (foram informados ${chave.length}).`);
	if (!digitoConfere(chave)) throw new ErroDocumento(422, 'A chave de acesso está errada: o dígito verificador não confere. Confira os números.');
	if (chave.slice(20, 22) !== '55') throw new ErroDocumento(422, 'Esta chave não é de uma NF-e (modelo 55). A carta de correção por aqui só vale para a NF-e.');
	return { chave, cnpj: chave.slice(6, 20), serie: int(chave.slice(22, 25)), numero: int(chave.slice(25, 34)), emissao: `20${chave.slice(2, 4)}-${chave.slice(4, 6)}` };
}

const CNPJ_SQL = "REPLACE(REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '/', ''), '-', ''), ' ', '')";
const EMITE_NFE = "IF(TRIM(COALESCE(SYSNF_URL, '')) <> '' AND FIND_IN_SET('nfe', REPLACE(COALESCE(SYSNF_TIPOS, ''), ' ', '')), 1, 0)";

/** Alguma empresa liberada para o usuário emite NF-e pelo SysNF? Decide se a opção aparece na tela. */
async function disponivel(condicao = '') {
	try {
		const [l] = await b.consultar(`SELECT COUNT(*) AS n FROM ${PRI()}.empresas WHERE SITUACAO = 'A' AND ${EMITE_NFE} = 1${condicao}`);
		return int(l && l.n) > 0;
	} catch (e) {
		if (/Unknown column 'SYSNF_/.test(e.message)) return false; // base sem o script_sysnf.sql
		throw e;
	}
}

/** A empresa da chave, entre as liberadas para o usuário, com a configuração do SysNF. */
async function empresaDaChave(cnpj, condicao = '') {
	const naoEmite = 'A empresa desta chave não emite NF-e pelo SysNF. Envie a carta de correção pelo MaestriaTech desktop.';
	let linhas;
	try {
		linhas = await b.consultar(`SELECT FILIAL, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS nome, ${EMITE_NFE} AS emite FROM ${PRI()}.empresas
			WHERE SITUACAO = 'A' AND ${CNPJ_SQL} = :cnpj${condicao} ORDER BY emite DESC, FILIAL`, { cnpj });
	} catch (e) {
		if (/Unknown column 'SYSNF_/.test(e.message)) throw new ErroDocumento(409, naoEmite, { codigo: 'sem_sysnf' });
		throw e;
	}
	if (!linhas.length) throw new ErroDocumento(404, 'O emitente desta chave não é uma empresa sua, está inativo ou não está liberado para você.', { codigo: 'empresa_da_chave' });
	if (!int(linhas[0].emite)) throw new ErroDocumento(409, naoEmite, { codigo: 'sem_sysnf' });
	return { filial: int(linhas[0].FILIAL), nome: texto(linhas[0].nome), filiais: linhas.map((l) => int(l.FILIAL)), config: await parametros.ler(linhas[0].FILIAL) };
}

/** A nota no SAX, se foi emitida por uma das filiais da chave (a entrada da mesma nota em outra filial não conta). */
async function notaNoSax(chave, filiais) {
	const [n] = await b.consultar(`SELECT CODIGO, NUMERO_NF FROM ${PRI()}.cad_nf WHERE CHAVE_NFE = :chave AND FILIAL IN (:filiais) ORDER BY CODIGO DESC LIMIT 1`, { chave, filiais });
	return n ? { codigo: int(n.CODIGO), numero: int(n.NUMERO_NF) } : null;
}

/** Situação, cartas e próxima sequência na SEFAZ. Erros já com a mensagem para o usuário. */
async function consultarSefaz(config, chave, { http, env } = {}) {
	try {
		const { dados: d } = await requisitar(config, { caminho: `/api/v1/nfe/${chave}/sefaz`, http, env: env || process.env });
		return {
			situacao: texto(d.situacao), ambiente: texto(d.ambiente), autorizada_em: texto(d.data_autorizacao), protocolo: texto(d.protocolo),
			cartas: (d.cartas || []).map((c) => ({ sequencia: int(c.sequencia), correcao: texto(c.correcao), protocolo: so(c.protocolo), data: texto(c.data) })),
			proxima_sequencia: int(d.proxima_sequencia) || 1,
		};
	} catch (e) {
		if (!(e instanceof ErroSysnf)) throw e;
		if (e.codigo === 'nao_consta') throw new ErroDocumento(404, 'A SEFAZ não tem uma NF-e com esta chave. Confira os números e se a nota foi mesmo autorizada.', { codigo: 'nao_consta' });
		if (e.status === 404) throw new ErroDocumento(409, 'A versão do SysNF em uso ainda não envia a carta de correção pela chave. Atualize o SysNF.', { codigo: 'sysnf_desatualizado' });
		if (e.codigo === 'sefaz_sem_resposta') throw new ErroDocumento(503, 'A SEFAZ não respondeu. Tente de novo em alguns minutos.', { codigo: e.codigo });
		throw traduzir(e);
	}
}

/** Valores do XML do evento (procEventoNFe): { correcao, sequencia, protocolo, data }; null se não for uma carta. */
function lerXml(xml) {
	const conteudo = paraTexto(xml).trim();
	if (!/xCorrecao/.test(conteudo)) return null;
	try {
		const doc = new DOMParser({ onError: (nivel, m) => { if (nivel !== 'warning') throw new Error(m); } }).parseFromString(conteudo, 'text/xml');
		const v = (tag) => { const e = doc.getElementsByTagNameNS(NS, tag)[0]; return e ? texto(e.textContent) : ''; };
		return { correcao: v('xCorrecao'), sequencia: int(v('nSeqEvento')), protocolo: so(v('nProt')), data: v('dhRegEvento') || v('dhEvento') };
	} catch (e) { return null; }
}

/** Data (AAAA-MM-DD) e hora do banco, de Brasília; '' para 0000-00-00. */
const dataHora = (d, h) => (/^[1-9]\d{3}-/.test(texto(d)) ? `${texto(d)}T${texto(h) || '00:00:00'}-03:00` : '');

/** Cartas pela chave guardadas no SAX (as do desktop também). A mais nova vale quando a sequência se repete. */
async function cartasGuardadas(chave) {
	const linhas = await b.consultar(`SELECT SEQUENCIA, CONTEUDO, XML, PROTOCOLO, AMBIENTE, DATE_FORMAT(DATA, '%Y-%m-%d') AS DATA, HORA FROM ${PRI()}.carta_correcao WHERE CHAVE_NOTA_FISCAL = :chave ORDER BY ID`, { chave });
	return linhas.map((l) => {
		const x = lerXml(l.XML) || {};
		return { sequencia: int(l.SEQUENCIA), correcao: texto(paraTexto(l.CONTEUDO)) || x.correcao || '', protocolo: so(l.PROTOCOLO) === '0' ? '' : so(l.PROTOCOLO), data: dataHora(l.DATA, l.HORA) || x.data || '', ambiente: int(l.AMBIENTE) === 1 ? 'producao' : 'homologacao' };
	});
}

/** Última carta da nota que está no SAX. MOTIVO_CCE_NFE tem 255 posições: o texto completo é o do XML (ou o da SEFAZ). */
async function cartaDaNota(fatur) {
	const [n] = await b.consultar(`SELECT N.SEQ_CCE_NFE, N.PROTOCOLO_CCE_NFE, DATE_FORMAT(N.DATA_CCE_NFE, '%Y-%m-%d') AS DATA, N.HORA_CCE_NFE, N.MOTIVO_CCE_NFE, N.AMBIENTE_NFE,
			(SELECT X.XML_CARTA FROM ${PRI()}.xml_fatur X WHERE X.FATUR = N.CODIGO ORDER BY X.CODIGO DESC LIMIT 1) AS XML_CARTA FROM ${PRI()}.cad_nf N WHERE N.CODIGO = :f`, { f: int(fatur) });
	if (!n || !so(n.PROTOCOLO_CCE_NFE).replace(/^0+/, '')) return [];
	const x = lerXml(n.XML_CARTA);
	const doXml = x && (!x.sequencia || x.sequencia === int(n.SEQ_CCE_NFE)) ? x : null;
	return [{
		sequencia: int(n.SEQ_CCE_NFE) || 1, correcao: doXml ? doXml.correcao : texto(n.MOTIVO_CCE_NFE), cortada: !doXml && texto(n.MOTIVO_CCE_NFE).length >= 255,
		protocolo: so(n.PROTOCOLO_CCE_NFE), data: dataHora(n.DATA, n.HORA_CCE_NFE), ambiente: int(n.AMBIENTE_NFE) === 1 ? 'producao' : 'homologacao',
	}];
}

/** Junta as cartas da SEFAZ com as guardadas, da mais nova para a mais antiga. Vale o texto guardado, salvo se estiver cortado. */
function juntar(daSefaz, guardadas) {
	const porSequencia = (lista) => new Map(lista.map((c) => [c.sequencia, c]));
	const [sefaz, sax] = [porSequencia(daSefaz), porSequencia(guardadas)];
	return [...new Set([...sefaz.keys(), ...sax.keys()])].sort((x, y) => y - x).map((sequencia) => {
		const [s, g] = [sefaz.get(sequencia) || {}, sax.get(sequencia) || {}];
		const inteiro = g.correcao && !g.cortada ? g.correcao : s.correcao;
		return {
			sequencia, correcao: inteiro || g.correcao || '', cortada: !inteiro && Boolean(g.cortada),
			protocolo: s.protocolo || g.protocolo || '', data: s.data || g.data || '', ambiente: g.ambiente || '',
		};
	});
}

/** Dias desde a autorização; pela chave (fim do mês da emissão) quando a SEFAZ não diz a data. */
function foraDoPrazo(autorizadaEm, emissao, agora) {
	const [ano, mes] = emissao.split('-').map(Number);
	const quando = Date.parse(autorizadaEm) || Date.UTC(ano, mes, 1);
	return (agora.getTime() - quando) / 86400000 > PRAZO_DIAS;
}

const AVISO_PRAZO = `A nota foi autorizada há mais de ${PRAZO_DIAS} dias: a SEFAZ pode recusar a carta de correção.`;

function impedimento(s) {
	if (s.situacao !== 'autorizada') return `A NF-e está ${(SITUACOES[s.situacao] || s.situacao || 'sem situação conhecida').toLowerCase()} na SEFAZ: só a autorizada aceita carta de correção.`;
	if (s.proxima_sequencia > LIMITES.cartas) return `A NF-e já tem ${LIMITES.cartas} cartas de correção, o máximo que a SEFAZ aceita.`;
	return '';
}

const resposta = (nota, s, cartas, agora) => ({
	...nota, situacao: s.situacao, situacao_texto: SITUACOES[s.situacao] || s.situacao || 'Não informada', ambiente: s.ambiente, autorizada_em: s.autorizada_em || null,
	cartas, proxima_sequencia: s.proxima_sequencia, impedimento: impedimento(s), aviso: foraDoPrazo(s.autorizada_em, nota.emissao, agora) ? AVISO_PRAZO : '', limites: LIMITES,
});

/** Confere a chave antes do envio. A nota que está no SAX volta em `nota` (a carta fica nela), sem consultar a SEFAZ. */
async function conferir(valor, { condicao = '', agora = new Date(), ...opcoes } = {}) {
	const lida = lerChave(valor);
	const e = await empresaDaChave(lida.cnpj, condicao);
	const base = { ...lida, filial: e.filial, empresa: e.nome };
	const nota = await notaNoSax(lida.chave, e.filiais);
	if (nota) return { ...base, nota };
	const s = await consultarSefaz(e.config, lida.chave, opcoes);
	return { ...resposta(base, s, juntar(s.cartas, await cartasGuardadas(lida.chave)), agora), nota: null };
}

/** Cartas da nota que está no SAX, para a mesma janela. Sem resposta da SEFAZ, mostra a guardada e avisa. */
async function daNota(fatur, { agora = new Date(), ...opcoes } = {}) {
	const [n] = await b.consultar(`SELECT CODIGO, FILIAL, CHAVE_NFE, SITUACAO_NFE FROM ${PRI()}.cad_nf WHERE CODIGO = :f`, { f: int(fatur) });
	if (!n) throw new ErroDocumento(404, 'Faturamento não encontrado.');
	if (so(n.CHAVE_NFE).length !== 44) throw new ErroDocumento(409, 'A nota ainda não tem chave de acesso: a carta de correção só vale para a NF-e autorizada.');
	const lida = lerChave(n.CHAVE_NFE);
	const guardadas = await cartaDaNota(fatur);
	const base = { ...lida, filial: int(n.FILIAL), empresa: '' };
	try {
		const s = await consultarSefaz(await parametros.ler(n.FILIAL), lida.chave, opcoes);
		return resposta(base, s, juntar(s.cartas, guardadas), agora);
	} catch (e) {
		if (!(e instanceof ErroDocumento) && !(e instanceof ErroSysnf)) throw e;
		const autorizada = texto(n.SITUACAO_NFE) === 'A';
		return {
			...base, situacao: autorizada ? 'autorizada' : '', situacao_texto: '', ambiente: guardadas[0] ? guardadas[0].ambiente : '', autorizada_em: null, cartas: juntar([], guardadas),
			proxima_sequencia: null, impedimento: autorizada ? '' : 'Só a NF-e autorizada aceita carta de correção.', aviso: `Não foi possível ler as cartas na SEFAZ agora: ${e.message}`, limites: LIMITES,
		};
	}
}

/** Mensagem do envio que falhou. Sem o código da SEFAZ, a carta pode ter sido registrada: confere-se antes de repetir. */
// 409 (e não 504): a tela mostra a mensagem como está; a de erro 5xx diz para tentar de novo
function erroDoEnvio(e) {
	const t = traduzir(e);
	const recusada = e.codigo === 'cce_recusada';
	const cstat = texto(e.corpo && e.corpo.cStat);
	if (e.rede || (recusada && !cstat) || e.status >= 500) {
		return new ErroDocumento(409, `Não houve confirmação da SEFAZ (${e.message}). A carta pode ter sido registrada: confira a chave de novo antes de repetir o envio.`, { codigo: 'sem_confirmacao' });
	}
	if (recusada && cstat === '573') return new ErroDocumento(409, 'A SEFAZ já tem uma carta com esta sequência. Confira a chave de novo antes de repetir o envio.', { codigo: 'sequencia_repetida' });
	if (recusada) return new ErroDocumento(422, `A SEFAZ recusou a carta de correção: ${e.message}`, { codigo: 'cce_recusada' });
	return t;
}

/** Envia ao SysNF. Devolve { sequencia, protocolo, ambiente, xml, mensagem }. */
async function enviarAoSysnf(config, chave, correcao, { http, env } = {}) {
	let d;
	try { d = (await requisitar(config, { metodo: 'POST', caminho: `/api/v1/nfe/${chave}/cce`, corpo: { correcao }, http, env: env || process.env })).dados; } catch (e) {
		if (e instanceof ErroSysnf) throw erroDoEnvio(e);
		throw e;
	}
	return { sequencia: int(d.sequencia) || 1, protocolo: so(d.protocolo), ambiente: texto(d.ambiente), xml: texto(d.xml || d.xml_evento), cstat: texto(d.cStat) || '135', mensagem: texto(d.mensagem) };
}

/** Envia a carta da nota que não está no SAX e guarda em carta_correcao. */
async function enviar(valor, correcao, { condicao = '', agora = new Date(), ...opcoes } = {}) {
	const conteudo = textoDaCorrecao(correcao);
	const lida = lerChave(valor);
	const e = await empresaDaChave(lida.cnpj, condicao);
	if (await notaNoSax(lida.chave, e.filiais)) throw new ErroDocumento(409, 'Esta nota está no MaestriaTech: envie a carta de correção pela própria nota, para ela ficar guardada lá.', { codigo: 'nota_no_sax' });
	const s = await consultarSefaz(e.config, lida.chave, opcoes);
	const motivo = impedimento(s);
	if (motivo) throw new ErroDocumento(409, motivo, { codigo: 'nao_aceita_carta' });
	const r = await enviarAoSysnf(e.config, lida.chave, conteudo, opcoes);
	const ambiente = r.ambiente || s.ambiente;
	const quando = new Date(agora.getTime() - 3 * 3600000).toISOString();
	let guardada = true;
	try {
		await b.inserir(`INSERT INTO ${PRI()}.carta_correcao (EMPRESA_ID, SERIE_ID, NUMERO_NOTA_FISCAL, CHAVE_NOTA_FISCAL, LOTE_NOTA_FISCAL, AMBIENTE, SEQUENCIA, CONTEUDO, XML, PROTOCOLO, DATA, HORA, MOTIVO)
			VALUES (:filial, 0, :numero, :chave, 0, :ambiente, :sequencia, :conteudo, :xml, :protocolo, :data, :hora, :motivo)`, {
			filial: e.filial, numero: lida.numero, chave: lida.chave, ambiente: ambiente === 'producao' ? 1 : 2, sequencia: r.sequencia, conteudo, xml: xmlAscii(r.xml),
			protocolo: r.protocolo || 0, data: quando.slice(0, 10), hora: quando.slice(11, 19), motivo: limparCorrecao(`(${r.cstat}) ${r.mensagem.replace(/^\d{3}\s*-\s*/, '')}`).slice(0, 255),
		});
	} catch (erro) {
		// A SEFAZ já registrou: o usuário não pode achar que falhou e enviar outra
		console.error('Carta de correção registrada na SEFAZ, mas não guardada no MaestriaTech:', lida.chave, r.sequencia, erro.message);
		guardada = false;
	}
	return {
		mensagem: guardada ? 'Carta de correção registrada.' : 'Carta de correção registrada na SEFAZ, mas não foi possível guardá-la no MaestriaTech. Não envie de novo.',
		guardada, chave: lida.chave, filial: e.filial, numero: lida.numero, serie: lida.serie, sequencia: r.sequencia, protocolo: r.protocolo || null, ambiente, correcao: conteudo,
	};
}

// ------------------------------------------------------------------ impressão

/** Dados do PDF de uma carta. Sem `sequencia`, a última. */
async function paraImprimir(origem, sequencia) {
	const c = int(sequencia) ? origem.cartas.find((x) => x.sequencia === int(sequencia)) : origem.cartas[0];
	if (!c) throw new ErroDocumento(404, int(sequencia) ? `A carta de correção ${int(sequencia)} não foi encontrada.` : 'Esta nota não tem carta de correção.');
	if (!c.correcao || c.cortada) throw new ErroDocumento(409, 'A SEFAZ não devolveu o texto completo desta carta e ela não está guardada no MaestriaTech: não dá para imprimir.', { codigo: 'sem_texto' });
	return { ...origem, carta: { ...c, ambiente: c.ambiente || origem.ambiente } };
}

/** Usa a guardada; só vai à SEFAZ se faltar a carta ou o texto dela. */
async function imprimirPelaChave(valor, sequencia, { condicao = '', ...opcoes } = {}) {
	const lida = lerChave(valor);
	const e = await empresaDaChave(lida.cnpj, condicao);
	const nota = await notaNoSax(lida.chave, e.filiais);
	if (nota) return { nota };
	const guardadas = juntar([], await cartasGuardadas(lida.chave));
	const base = { ...lida, filial: e.filial };
	const tem = guardadas.find((c) => c.sequencia === int(sequencia) && c.correcao);
	if (tem) return paraImprimir({ ...base, cartas: guardadas }, sequencia);
	const s = await consultarSefaz(e.config, lida.chave, opcoes);
	return paraImprimir({ ...base, ambiente: s.ambiente, cartas: juntar(s.cartas, guardadas) }, sequencia);
}

async function imprimirDaNota(fatur, sequencia, opcoes = {}) {
	const guardadas = await cartaDaNota(fatur);
	const tem = guardadas.find((c) => c.sequencia === int(sequencia) && c.correcao && !c.cortada);
	if (!tem) return paraImprimir(await daNota(fatur, opcoes), sequencia);
	const [n] = await b.consultar(`SELECT FILIAL, CHAVE_NFE FROM ${PRI()}.cad_nf WHERE CODIGO = :f`, { f: int(fatur) });
	return paraImprimir({ ...lerChave(n.CHAVE_NFE), filial: int(n.FILIAL), cartas: guardadas }, sequencia);
}

module.exports = {
	LIMITES, limparCorrecao, textoDaCorrecao, lerChave, lerXml, juntar, disponivel, conferir, daNota, enviar, enviarAoSysnf, imprimirPelaChave, imprimirDaNota,
};

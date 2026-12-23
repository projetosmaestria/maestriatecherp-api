const { randomInt } = require('crypto');
const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar, chamadaPermitida } = require('./cliente');
const payload = require('./mdfe_payload');
const pagamento = require('../../vendas/mdfe_cadastro/pagamento');
const pagamentoFrete = require('../../vendas/mdfe_cadastro/pagamento_frete');
const { ErroDocumento, traduzir } = require('./erros');

/*
 * MDF-e (modelo 58, só rodoviário) pelo SysNF: prévia, transmitir, consultar a situação na SEFAZ e DAMDFE. Segue o desktop
 * (VENDAS/NFe.pas, ADDMDFe e Recepcao; _Shared/uConsMDFe.pas): número e série vêm do cad_mdfe (na chave vai o código interno
 * da série), o ambiente é o da param_nfe e o resultado fica em cad_mdfe (chave_mdfe, protocolo_mdfe, situacao_mdfe,
 * ambiente_mdfe, digest_value_mdfe, ult_motivo_mdfe...) e em xml_mdfe.XML_NFE (uma linha por MDF-e: FATUR é único).
 *
 * Situação: N não transmitido, T em transmissão, R rejeitado, P pendente, A autorizado, E encerrado, D denegado, C cancelado
 * (CANCELADA = 'S' vale como cancelado em qualquer situação). Regras de segurança, as mesmas do CT-e (cte.js):
 *   - o MDF-e é travado (T) antes de chamar o SysNF: duas transmissões do mesmo MDF-e nunca correm juntas;
 *   - rejeição definitiva devolve o MDF-e a R; envio sem resposta conclusiva vira P e NUNCA é reenviado: só "consultar na
 *     SEFAZ" resolve; 409 numero_ja_utilizado confere a chave na SEFAZ antes de desistir;
 *   - o código numérico é sorteado aqui e a chave é gravada junto com a trava: sem resposta nenhuma (rede, queda do
 *     servidor), a chave a consultar já está no banco;
 *   - o protocolo gravado é sempre o da autorização: o do encerramento ou do cancelamento nunca o substitui.
 * Encerrar, encerrar por XML e cancelar ficam em mdfe_eventos.js; recuperar o XML, em mdfe_recuperar.js; e os em aberto, em mdfe_abertos.js.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const NOME = 'MDF-e';
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const cortar = (v, n = 255) => String(v ?? '').slice(0, n);
const ambienteApi = (a) => (int(a) === 1 ? 'producao' : 'homologacao');
const chaveValida = (c) => /^\d{44}$/.test(so(c)) && !/^0+$/.test(so(c)) && so(c) === texto(c);
/** XML só com ASCII (xml_mdfe é latin1): letras acentuadas viram referências numéricas, como em xml_cte. */
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');
const minusculas = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));

const SITUACOES = { N: 'não transmitido', T: 'transmissão em andamento', R: 'rejeitado', P: 'pendente', A: 'autorizado', E: 'encerrado', D: 'denegado', C: 'cancelado' };
const PODE_EMITIR = ['', 'N', 'R'];
const SITUACAO_SYSNF = { autorizada: 'A', autorizado: 'A', encerrada: 'E', encerrado: 'E', cancelada: 'C', cancelado: 'C', denegada: 'D', denegado: 'D', rejeitada: 'R', rejeitado: 'R', pendente: 'P' };
const EVENTO = { cancelamento: '110111', encerramento: '110112' };
const LIMITE_MS = 90000;                         // espera da resposta da emissão
const ESPERA_MS = LIMITE_MS + 30000;
/** Erros 5xx que o SysNF devolve antes de abrir a transmissão: nada foi enviado. Os demais 5xx são incertos (pendente). */
const SEM_ENVIO_5XX = {
	banco_indisponivel: 'O SysNF está sem o banco de dados. Nada foi transmitido: tente de novo mais tarde.',
	leiaute_indisponivel: 'O SysNF está sem os arquivos de leiaute do MDF-e. Nada foi transmitido: avise o suporte.',
};
const SEM_CHAVE = 'O MDF-e não tem a chave de acesso: ainda não foi transmitido.';

/** O que a tela pode oferecer para o MDF-e: { pode_transmitir, pode_consultar_sefaz, pode_damdfe, pode_encerrar, pode_cancelar, pode_recuperar_xml }. Puro. */
function acoes({ situacao, cancelada, chave, protocolo }) {
	const s = cancelada === true || texto(cancelada) === 'S' ? 'C' : texto(situacao) || 'N';
	const comChave = chaveValida(chave);
	return {
		pode_transmitir: PODE_EMITIR.includes(s) && !(Number(protocolo) > 0),
		pode_consultar_sefaz: comChave,
		pode_damdfe: comChave && ['A', 'E', 'C'].includes(s),
		pode_encerrar: comChave && s === 'A',
		pode_cancelar: comChave && s === 'A',
		pode_recuperar_xml: comChave && ['A', 'E', 'C'].includes(s),
	};
}

// ------------------------------------------------------------------ leitura

async function lerCabecalho(id, t = null) {
	const [c] = await b.consultar(`SELECT M.codigo, M.filial, M.serie, M.numero_mdfe, M.situacao_mdfe, M.CANCELADA, M.chave_mdfe, M.protocolo_mdfe, M.ambiente_mdfe,
			M.digest_value_mdfe, M.ult_motivo_mdfe, DATE_FORMAT(M.data_transmissao, '%Y-%m-%d') AS data_transmissao, M.hora_transmissao,
			DATE_FORMAT(M.data_encerramento, '%Y-%m-%d') AS data_encerramento, M.hora_encerramento, S.ORIGEM AS origem_serie,
			DATE_FORMAT(M.data_emissao, '%Y-%m-%d') AS data_emissao, M.uf_descarregamento, M.municipio_descarregamento
		FROM ${PRI()}.cad_mdfe M LEFT JOIN ${PRI()}.series S ON S.CODIGO = M.serie AND S.FILIAL = M.filial WHERE M.codigo = :id AND M.codigo <> 0`, { id: int(id) }, t);
	if (!c) throw new ErroDocumento(404, 'MDF-e não encontrado.');
	const m = minusculas(c);
	const gravada = texto(m.situacao_mdfe) || 'N';
	return {
		...m, situacao_gravada: gravada, situacao: texto(m.cancelada) === 'S' ? 'C' : gravada, cancelada: texto(m.cancelada) === 'S',
		chave: chaveValida(m.chave_mdfe) ? so(m.chave_mdfe) : '', protocolo: int(m.protocolo_mdfe) > 0 ? String(m.protocolo_mdfe) : '',
	};
}

async function lerEmpresa(filial, t = null) {
	const [e] = await b.consultar(`SELECT * FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: int(filial) }, t);
	if (!e) throw new ErroDocumento(404, 'Empresa não encontrada.');
	return e;
}

async function lerAmbiente(filial, t = null) {
	const [p] = await b.consultar(`SELECT AMBIENTE FROM ${PRI()}.param_nfe WHERE FILIAL = :f LIMIT 1`, { f: int(filial) }, t);
	if (!p) throw new ErroDocumento(409, 'A empresa não tem os parâmetros de NF-e (param_nfe), de onde o MDF-e tira o ambiente.');
	return ambienteApi(p.AMBIENTE);
}

/** Ambiente em que o MDF-e foi transmitido (ambiente_mdfe; o desktop chegou a gravar 0) ou, sem ele, o da empresa. */
const ambienteDoMdfe = async (cab) => ([1, 2].includes(int(cab.ambiente_mdfe)) ? ambienteApi(cab.ambiente_mdfe) : lerAmbiente(cab.filial));

const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
/** Tabela que os bancos mais antigos não têm (cad_mdfe_mun_descarga, mdfe_seguros): sem linhas. */
const opcional = (promessa) => promessa.catch((e) => {
	if (TABELA_AUSENTE.includes((e.original && e.original.code) || (e.parent && e.parent.code) || e.code)) return [];
	throw e;
});

const nomeMunicipio = async (ibge, t) => {
	const [m] = int(ibge) ? await b.consultar(`SELECT NOME AS nome FROM ${PUB()}.municipios WHERE CODIGO_IBGE = :c LIMIT 1`, { c: int(ibge) }, t) : [];
	return m ? texto(m.nome) : '';
};

/** Cidade de destino de cada documento (MunicipioDestinoDocumentoMDFe do desktop): fim da prestação do CT-e ou cidade do cliente/fornecedor da NF-e. */
async function destinoDoDocumento(doc, t) {
	const [l] = doc.tipo === 'CTE'
		? await b.consultar(`SELECT C.COD_MUN_FIM AS ibge FROM ${PRI()}.cad_cte C WHERE ${int(doc.codigo) ? 'C.ID_CTE = :codigo' : 'C.CHAVE_CTE = :chave'} LIMIT 1`, { codigo: int(doc.codigo), chave: doc.chave }, t)
		: await b.consultar(`SELECT IF(N.CLI_FOR = 'C', C.COD_CIDADE_IBGE, F.COD_CIDADE_IBGE) AS ibge FROM ${PRI()}.cad_nf N
			LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'C'
			LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'F'
			WHERE N.CHAVE_NFE = :chave LIMIT 1`, { chave: doc.chave }, t);
	return l ? int(so(l.ibge)) : 0;
}

/** Tudo que o corpo de emissão precisa, lido do banco (mesmas consultas do ADDMDFe). */
async function carregarDados(id, { t = null, agora = new Date() } = {}) {
	const [linha] = await b.consultar(`SELECT M.*, S.MOD_SINTEGRA AS modelo_serie, S.ORIGEM AS origem_serie, S.EMISSAO_NFE AS emissao_serie
		FROM ${PRI()}.cad_mdfe M LEFT JOIN ${PRI()}.series S ON S.CODIGO = M.serie AND S.FILIAL = M.filial WHERE M.codigo = :id AND M.codigo <> 0`, { id: int(id) }, t);
	if (!linha) throw new ErroDocumento(404, 'MDF-e não encontrado.');
	const mdfe = minusculas(linha);
	const valores = { id: int(id) };
	const empresa = await lerEmpresa(mdfe.filial, t);
	const ambiente = await lerAmbiente(mdfe.filial, t);
	const municipios = {
		empresa: await nomeMunicipio(empresa.COD_CIDADE_IBGE, t), carregamento: await nomeMunicipio(mdfe.municipio_carregamento, t),
		descarregamento: await nomeMunicipio(mdfe.municipio_descarregamento, t),
	};
	const fracionada = texto(mdfe.carga_fracionada) === 'S';
	const descarga = fracionada ? await opcional(b.consultar(`SELECT D.CODIGO_MUNICIPIO AS ibge, M.NOME AS nome FROM ${PRI()}.cad_mdfe_mun_descarga D
		LEFT JOIN ${PUB()}.municipios M ON M.CODIGO_IBGE = D.CODIGO_MUNICIPIO WHERE D.CODIGO_MDFE = :id ORDER BY D.ID`, valores, t)) : [];
	const condutores = await b.consultar(`SELECT nome, cpfcnpj AS cpf FROM ${PRI()}.cad_mdfe_condutor WHERE codigo_mdfe = :id ORDER BY codigo`, valores, t);
	const ciots = await b.consultar(`SELECT numero, cpfcnpj AS documento FROM ${PRI()}.cad_mdfe_ciot WHERE codigo_mdfe = :id ORDER BY codigo`, valores, t);
	const percurso = await b.consultar(`SELECT E.SIGLA AS uf FROM ${PRI()}.cad_mdfe_trajeto X JOIN ${PUB()}.estados E ON E.CODIGO = X.codigo_uf WHERE X.codigo_mdfe = :id ORDER BY X.codigo`, valores, t);
	const seguros = await opcional(b.consultar(`SELECT S.NOME AS nome, S.CNPJ AS cnpj, S.CPF_RESPONSAVEL AS responsavel, X.APOLICE AS apolice, X.AVERBACAO AS averbacao
		FROM ${PRI()}.mdfe_seguros X LEFT JOIN ${PRI()}.seguradora S ON S.ID = X.ID_SEGURADORA WHERE X.CODIGO_MDFE = :id ORDER BY X.ID`, valores, t));
	const documentos = (await b.consultar(`SELECT tipo_doc AS tipo, chave_mvto AS codigo, chave_acesso AS chave FROM ${PRI()}.cad_mdfe_xml WHERE codigo_mdfe = :id ORDER BY codigo`, valores, t))
		.map((x) => {
			const chave = so(x.chave);
			// O modelo da chave (posições 21 e 22) vale mais que o tipo gravado: o desktop chegou a gravar CT-e como NF-e
			const doModelo = { 55: 'NFE', 57: 'CTE' }[chave.slice(20, 22)];
			return { tipo: doModelo || texto(x.tipo).toUpperCase(), codigo: int(x.codigo), chave };
		});
	if (new Set(descarga.map((x) => int(x.ibge))).size > 1) {
		for (const doc of documentos) {
			doc.municipio_destino = await destinoDoDocumento(doc, t);
			doc.nome_destino = descarga.some((x) => int(x.ibge) === doc.municipio_destino) ? '' : await nomeMunicipio(doc.municipio_destino, t);
		}
	}
	// Com pagamento informado no MDF-e, vale só ele: o das parcelas do CT-e nem é lido
	const pagamentosMdfe = await pagamentoFrete.ler(b.consultar, id, t);
	const pagamentos = pagamentosMdfe.length ? [] : await pagamento.doMdfe(b.consultar, mdfe.filial, documentos, t);
	return { mdfe, empresa, ambiente, municipios, descarga, condutores, ciots, trajeto: percurso.map((x) => texto(x.uf)), seguros, documentos, pagamentos, pagamentosMdfe, agora };
}

// ------------------------------------------------------------------ regras de estado e configuração

function exigirConfiguracao(config, env) {
	if (!config.emite('mdfe')) throw new ErroDocumento(409, 'A empresa não está habilitada para emitir MDF-e pelo SysNF (Empresas > Parâmetros da empresa > SysNF).', { codigo: 'mdfe_nao_habilitado' });
	if (!config.token) throw new ErroDocumento(409, 'O token da aplicação do SysNF (SYSNF_TOKEN) não está configurado no servidor.');
	if (!config.tokenEmitente) throw new ErroDocumento(409, 'O emitente ainda não foi cadastrado no SysNF (token do emitente ausente).');
	if (!chamadaPermitida(config.url, env || process.env)) throw new ErroDocumento(503, 'As chamadas ao SysNF real não estão liberadas neste servidor (SYSNF_LIBERADO).', { codigo: 'sysnf_nao_liberado' });
}

function conferirSituacaoParaEmitir(cab) {
	const s = cab.situacao;
	if (s === 'C') throw new ErroDocumento(409, 'Este MDF-e está cancelado.', { situacao: s });
	if (s === 'A') throw new ErroDocumento(409, `Este MDF-e já foi autorizado${cab.chave ? ` (chave ${cab.chave})` : ''}. Não é permitido transmitir de novo; use "Consultar na SEFAZ" para conferir.`, { situacao: s });
	if (s === 'T') throw new ErroDocumento(409, 'Este MDF-e está sendo transmitido. Aguarde ou use "Consultar na SEFAZ".', { situacao: s });
	if (s === 'P') throw new ErroDocumento(409, 'Este MDF-e ficou pendente (sem resposta conclusiva). Use "Consultar na SEFAZ" antes de transmitir de novo: ele pode ter sido autorizado.', { situacao: s });
	if (!PODE_EMITIR.includes(s)) throw new ErroDocumento(409, `Este MDF-e está ${SITUACOES[s] || s}: não pode ser transmitido.`, { situacao: s });
	if (cab.protocolo) throw new ErroDocumento(409, 'Este MDF-e já tem protocolo da SEFAZ. Use "Consultar na SEFAZ" para atualizar a situação.', { situacao: s });
}

/** A transmissão ainda pode estar esperando a resposta do SysNF? Aí a consulta não pode liberar o MDF-e ("não consta"). */
function emAndamento(cab, agora) {
	if (cab.situacao !== 'T' || !/^[1-9]\d{3}-/.test(texto(cab.data_transmissao))) return false;
	const idade = agora.getTime() - new Date(`${cab.data_transmissao}T${texto(cab.hora_transmissao) || '00:00:00'}-03:00`).getTime();
	return idade >= 0 && idade < ESPERA_MS;
}

// ------------------------------------------------------------------ gravação

/** Trava o MDF-e (T) e grava a chave que vai ser transmitida e a hora da tentativa (ver emAndamento). */
async function travar(cab, chave, agora) {
	const h = dataHora(agora.toISOString());
	const travou = await b.executar(`UPDATE ${PRI()}.cad_mdfe SET situacao_mdfe = 'T', chave_mdfe = :chave, data_transmissao = :data, hora_transmissao = :hora
		WHERE codigo = :c AND situacao_mdfe IN ('N', 'R', '') AND COALESCE(CANCELADA, 'N') <> 'S' AND COALESCE(protocolo_mdfe, 0) = 0`, { c: int(cab.codigo), chave, data: h.data, hora: h.hora });
	if (!travou) throw new ErroDocumento(409, 'Este MDF-e está sendo transmitido ou já foi transmitido.');
}

/** Devolve o MDF-e a N ou R. `campos`: outras colunas a gravar junto (a chave, a data...). */
async function liberar(cab, situacao, motivo, campos = {}) {
	try {
		await b.executar(`UPDATE ${PRI()}.cad_mdfe SET situacao_mdfe = :s, ult_motivo_mdfe = :m${Object.keys(campos).map((k) => `, ${k} = :${k}`).join('')} WHERE codigo = :c AND situacao_mdfe IN ('T', 'P')`,
			{ s: situacao, m: cortar(motivo), c: int(cab.codigo), ...campos });
	} catch (e) { console.error(`${NOME}: não foi possível liberar o MDF-e após o erro:`, e.message); }
}

async function marcarPendente(cab, motivo, chave = '') {
	try {
		await b.executar(`UPDATE ${PRI()}.cad_mdfe SET situacao_mdfe = 'P', ult_motivo_mdfe = :m${chaveValida(chave) ? ', chave_mdfe = :chave' : ''} WHERE codigo = :c`,
			{ m: cortar(motivo), c: int(cab.codigo), ...(chaveValida(chave) ? { chave: so(chave) } : {}) });
	} catch (e) { console.error(`${NOME}: não foi possível marcar o MDF-e como pendente:`, e.message); }
}

/** Colunas de cad_mdfe que este banco tem (o desktop mistura maiúsculas e minúsculas), por empresa. */
const colunasCache = bancoEmpresa.porEmpresa(() => ({}));
async function atualizar(id, valores, t = null) {
	const cache = colunasCache();
	if (!cache.colunas) cache.colunas = new Map((await b.consultar(`SHOW COLUMNS FROM ${PRI()}.cad_mdfe`, {}, t)).map((c) => [String(c.Field).toLowerCase(), c.Field]));
	const pares = Object.entries(valores).filter(([k, v]) => v !== undefined && cache.colunas.has(k));
	return b.executar(`UPDATE ${PRI()}.cad_mdfe SET ${pares.map(([k]) => `\`${cache.colunas.get(k)}\` = :${k}`).join(', ')} WHERE codigo = :id_mdfe`,
		{ ...Object.fromEntries(pares), id_mdfe: int(id) }, t);
}

/** Guarda o XML em xml_mdfe.XML_NFE: uma linha por MDF-e (FATUR é único), sem apagar o do cancelamento. */
async function gravarXml(id, xml) {
	const [x] = await b.consultar(`SELECT CODIGO FROM ${PRI()}.xml_mdfe WHERE FATUR = :c LIMIT 1`, { c: int(id) });
	if (x) await b.executar(`UPDATE ${PRI()}.xml_mdfe SET XML_NFE = :xml WHERE CODIGO = :i`, { xml, i: int(x.CODIGO) });
	else await b.executar(`INSERT INTO ${PRI()}.xml_mdfe (FATUR, XML_NFE) VALUES (:c, :xml)`, { c: int(id), xml });
}

/** Guarda o XML do evento de cancelamento em xml_mdfe.XML_PED_CANC; ignora o que não for o XML do evento. */
async function gravarXmlCancelamento(id, xml, t = null) {
	if (!/<(\w+:)?eventoMDFe[\s>]/.test(xml)) return;
	const [x] = await b.consultar(`SELECT CODIGO FROM ${PRI()}.xml_mdfe WHERE FATUR = :c LIMIT 1`, { c: int(id) }, t);
	const valores = { xml: xmlAscii(xml), c: int(id) };
	if (x) await b.executar(`UPDATE ${PRI()}.xml_mdfe SET XML_PED_CANC = :xml WHERE FATUR = :c`, valores, t);
	else await b.executar(`INSERT INTO ${PRI()}.xml_mdfe (FATUR, XML_PED_CANC) VALUES (:c, :xml)`, valores, t);
}

/** Data e hora de Brasília ({ data, hora }) de um ISO com fuso, ou null. */
function dataHora(iso) {
	const s = texto(iso);
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
	const d = /([+-]\d{2}:?\d{2}|Z)$/.test(s) ? new Date(s) : null;
	const local = d && !Number.isNaN(d.getTime()) ? new Date(d.getTime() - 3 * 3600000).toISOString() : s;
	return { data: local.slice(0, 10), hora: local.slice(11, 19).padEnd(8, ':00') };
}

/** Colunas comuns do MDF-e que chegou à SEFAZ. O protocolo só entra quando ainda não há um: ele é sempre o da autorização. */
function valoresAutorizacao(cab, { chave, protocolo, digest, ambiente, recebidoEm }) {
	const recebido = dataHora(recebidoEm);
	return {
		chave_mdfe: chave, protocolo_mdfe: !cab.protocolo && so(protocolo) ? so(protocolo) : undefined, ambiente_mdfe: ambiente === 'producao' ? 1 : 2, emissao_mdfe: 1,
		digest_value_mdfe: texto(digest) ? cortar(digest, 100) : undefined, data_transmissao: recebido ? recebido.data : undefined, hora_transmissao: recebido ? recebido.hora : undefined,
	};
}

/** Grava o MDF-e autorizado. A data/hora de emissão passa a ser a enviada à SEFAZ. */
async function gravarAutorizada(cab, dados) {
	const emitido = dataHora(dados.emitidoEm);
	await atualizar(cab.codigo, {
		...valoresAutorizacao(cab, dados), situacao_mdfe: 'A', ult_motivo_mdfe: cortar(dados.motivo || '(100) Autorizado o uso do MDF-e'),
		data_emissao: emitido ? emitido.data : undefined, hora_emissao: emitido ? emitido.hora : undefined,
	});
}

/** Busca o XML (mdfeProc) no SysNF e guarda em xml_mdfe. Falha não desfaz nada: devolve false. */
async function guardarXml(config, cab, chave, opcoes) {
	try {
		const r = await requisitar(config, { caminho: `/api/v1/mdfe/${chave}/xml`, binario: true, http: opcoes.http, env: opcoes.env || process.env });
		const xml = r.arquivo && r.arquivo.buffer ? r.arquivo.buffer.toString('utf8') : '';
		if (!/<mdfeProc/.test(xml)) return false;
		await gravarXml(cab.codigo, xmlAscii(xml));
		return true;
	} catch (e) { console.error(`${NOME}: XML autorizado não foi guardado:`, e.message); return false; }
}

async function lerXml(id) {
	const [x] = await b.consultar(`SELECT XML_NFE AS autorizado, XML_PED_CANC AS cancelamento FROM ${PRI()}.xml_mdfe WHERE FATUR = :c LIMIT 1`, { c: int(id) });
	const ler = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? ''));
	return { autorizado: x ? ler(x.autorizado) : '', cancelamento: x ? ler(x.cancelamento) : '' };
}

/** nProt do protMDFe do XML guardado: nos MDF-e antigos, o desktop gravou o protocolo do evento por cima do da autorização. */
function protocoloDoXml(xml) {
	const prot = /<protMDFe[\s\S]*?<\/protMDFe>/.exec(String(xml || ''));
	const n = prot && /<nProt>(\d+)<\/nProt>/.exec(prot[0]);
	return n ? n[1] : '';
}

/** Protocolo e data do evento no retorno guardado (retEventoMDFe): { protocolo?, quando? }. */
function dadosDoEvento(xml) {
	const ret = (/<retEvento[\s\S]*/.exec(String(xml || '')) || [''])[0];
	const protocolo = /<nProt>(\d+)<\/nProt>/.exec(ret);
	const quando = /<dhRegEvento>([^<]+)<\/dhRegEvento>/.exec(ret);
	return { ...(protocolo ? { protocolo: protocolo[1] } : {}), ...(quando ? { quando: quando[1] } : {}) };
}

// ------------------------------------------------------------------ resposta do SysNF

const situacaoDe = (d) => SITUACAO_SYSNF[texto(d && (d.situacao || d.status)).toLowerCase()] || '';
const protocoloDe = (d) => so((d && d.protocolo) || '');
const chaveDe = (d) => so((d && d.chave_acesso) || '');
const mensagemDoSysnf = (d, e) => {
	const c = d || {};
	const erros = Array.isArray(c.erros) ? c.erros.map((x) => (typeof x === 'string' ? x : [x.codigo, x.campo, x.descricao || x.mensagem, x.correcao].filter(Boolean).join(' '))).filter(Boolean) : [];
	const cstat = c.cStat ? `(${c.cStat}) ` : '';
	return [c.mensagem ? `${cstat}${c.mensagem}` : '', c.erro, ...erros].filter(Boolean).join(' | ') || (e && e.message) || '';
};

// ------------------------------------------------------------------ prévia e transmissão

/** O que seria enviado (sem enviar e sem travar), com todas as pendências de uma vez e os avisos que não impedem. */
async function previa(id, { env, agora = new Date() } = {}) {
	const cab = await lerCabecalho(id);
	const config = await parametros.ler(cab.filial);
	const configuracao = [];
	try { exigirConfiguracao(config, env); } catch (e) { configuracao.push(e.message); }
	const situacao = [];
	try { conferirSituacaoParaEmitir(cab); } catch (e) { situacao.push(e.message); }
	const dados = await carregarDados(id, { agora });
	const erros = payload.conferirDados(dados);
	let corpo = null;
	if (!erros.length) {
		try { ({ corpo } = payload.montarCorpo(dados)); } catch (e) { erros.push(`Não foi possível montar o MDF-e: ${e.message}`); }
	}
	const pendencias = [...configuracao, ...situacao, ...erros];
	return {
		pronto: !pendencias.length, pendencias, erros, configuracao, avisos: payload.avisos(dados), pagamento_origem: payload.origemPagamento(dados), situacao: cab.situacao, usa_sysnf: !configuracao.length,
		ambiente: dados.ambiente, numero: int(cab.numero_mdfe), serie: String(int(cab.serie)), corpo,
	};
}

/** Código numérico da chave (cMDF): 8 dígitos sorteados, diferente do número do MDF-e (a SEFAZ recusa igual). */
function sortearCodigo(numero) {
	const doNumero = String(int(numero)).padStart(8, '0').slice(-8);
	let codigo;
	do { codigo = String(randomInt(1, 100000000)).padStart(8, '0'); } while (codigo === doNumero);
	return codigo;
}

/**
 * Transmite o MDF-e. Devolve { situacao: 'A', ... } quando autorizado. Erro: 409 já transmitido / em andamento / pendente /
 * empresa sem MDF-e pelo SysNF / ambiente divergente; 422 cadastro incompleto ou rejeitado (situacao R); 504 sem resposta
 * conclusiva (situacao P: use consultar); 502/503 falha do SysNF.
 */
async function emitir(id, opcoes = {}) {
	const { env, agora = new Date() } = opcoes;
	const cab = await lerCabecalho(id);
	const config = await parametros.ler(cab.filial);
	exigirConfiguracao(config, env);
	conferirSituacaoParaEmitir(cab);
	const dados = await carregarDados(id, { agora });
	const erros = payload.conferirDados(dados);
	if (erros.length) throw new ErroDocumento(422, erros.join(' '), { erros, situacao: cab.situacao });
	let corpo; let chave;
	try {
		({ corpo } = payload.montarCorpo(dados));
		corpo.codigo_numerico = sortearCodigo(cab.numero_mdfe);
		chave = payload.montarChave(corpo, corpo.codigo_numerico);
	} catch (e) { throw new ErroDocumento(422, `Não foi possível montar o MDF-e: ${e.message}`, { situacao: cab.situacao }); }

	await travar(cab, chave, agora);
	const contexto = { ambiente: dados.ambiente, anterior: cab.situacao === 'R' ? 'R' : 'N', emitidoEm: corpo.data_emissao, chave };
	// Cada tentativa leva a hora de emissão: chave própria (o número do MDF-e, reservado no SysNF, é a trava principal)
	const idempotencia = `sax-mdfe-${cab.filial}-${cab.codigo}-${int(cab.numero_mdfe)}-${agora.getTime()}`;
	let d;
	try {
		d = (await requisitar(config, { metodo: 'POST', caminho: '/api/v1/mdfe/emitir', corpo, idempotencia, tempoLimiteMs: LIMITE_MS, http: opcoes.http, env: env || process.env })).dados;
	} catch (e) {
		return tratarErroDeEmissao(e, cab, config, contexto, opcoes);
	}
	return concluirEmissao(cab, config, d, contexto, opcoes);
}

function resultadoAutorizado(cab, chave, protocolo, contexto, xml) {
	return { situacao: 'A', mensagem: 'MDF-e autorizado.', numero: int(cab.numero_mdfe), serie: String(int(cab.serie)), chave_acesso: chave, protocolo: protocolo || null, ambiente: contexto.ambiente, xml_gravado: xml };
}

async function concluirEmissao(cab, config, d, contexto, opcoes) {
	const s = situacaoDe(d);
	const chave = chaveValida(chaveDe(d)) ? chaveDe(d) : contexto.chave;
	if (s === 'A') {
		try {
			await gravarAutorizada(cab, { chave, protocolo: protocoloDe(d), digest: d.digest_value, ambiente: contexto.ambiente, motivo: mensagemDoSysnf(d), emitidoEm: contexto.emitidoEm, recebidoEm: d.data_autorizacao || contexto.emitidoEm });
		} catch (e) {
			console.error('MDF-e autorizado, falha ao gravar:', e.message);
			await marcarPendente(cab, 'MDF-e autorizado, mas o resultado não foi gravado. Use consultar na SEFAZ.', chave);
			throw new ErroDocumento(500, 'O MDF-e foi autorizado, mas não foi possível gravar o resultado. Use "Consultar na SEFAZ" para completar os dados (não transmita de novo).', { situacao: 'P', chave_acesso: chave });
		}
		const xml = await guardarXml(config, cab, chave, opcoes);
		return resultadoAutorizado(cab, chave, protocoloDe(d), contexto, xml);
	}
	const motivo = mensagemDoSysnf(d) || 'MDF-e não autorizado.';
	if (s === 'R') {
		await liberar(cab, 'R', motivo, { chave_mdfe: chave });
		throw new ErroDocumento(422, motivo, { situacao: 'R', chave_acesso: chave, erros: (d && d.erros) || [] });
	}
	if (s === 'D') {
		await atualizar(cab.codigo, { situacao_mdfe: 'D', ult_motivo_mdfe: cortar(motivo), chave_mdfe: chave });
		throw new ErroDocumento(422, `MDF-e denegado pela SEFAZ: ${motivo}`, { situacao: 'D' });
	}
	// Pendente ou resposta sem situação conhecida: pode ter sido autorizado
	await marcarPendente(cab, 'O MDF-e foi enviado sem resposta conclusiva. Use consultar na SEFAZ.', chave);
	throw new ErroDocumento(504, 'O MDF-e ficou pendente (sem resposta conclusiva da SEFAZ). Use "Consultar na SEFAZ" antes de transmitir de novo.', { situacao: 'P', chave_acesso: chave });
}

async function tratarErroDeEmissao(e, cab, config, contexto, opcoes) {
	const corpo = e.corpo || {};
	const s = situacaoDe(corpo);
	const codigo = e.codigo || corpo.codigo;
	// Número já usado no SysNF: confere a situação da chave de lá antes de desistir
	if (e.status === 409 && codigo === 'numero_ja_utilizado') {
		const chave = chaveDe(corpo);
		const numero = int(cab.numero_mdfe);
		if (chaveValida(chave)) {
			try { return await concluirPelaConsulta(cab, config, chave, contexto, opcoes); } catch (e2) { /* segue para pendente */ }
		}
		await marcarPendente(cab, `Número ${numero} já utilizado no SysNF. Use consultar na SEFAZ.`, chave);
		throw new ErroDocumento(409, `O número ${numero} já foi usado no SysNF. Use "Consultar na SEFAZ" antes de transmitir de novo.`, { situacao: 'P', codigo, chave_acesso: chaveValida(chave) ? chave : contexto.chave });
	}
	// Daqui para baixo, "liberar" devolve também a chave, a data e a hora de antes da tentativa: nada chegou à SEFAZ
	const liberarSemEnvio = (motivo) => liberar(cab, contexto.anterior, motivo, {
		chave_mdfe: cab.chave || null, data_transmissao: cab.data_transmissao || '0000-00-00', hora_transmissao: texto(cab.hora_transmissao) || '00:00:00',
	});
	if (codigo === 'tipo_nao_habilitado' || codigo === 'assinatura_invalida') {
		await liberarSemEnvio(mensagemDoSysnf(corpo, e) || e.message);
		throw new ErroDocumento(codigo === 'tipo_nao_habilitado' ? 409 : 502, codigo === 'tipo_nao_habilitado'
			? 'O emitente não está habilitado para MDF-e no SysNF. Em Empresas > Parâmetros da empresa > SysNF, marque MDF-e e grave de novo o cadastro do emitente.'
			: `O SysNF não conseguiu assinar o MDF-e (certificado do emitente). Nada foi transmitido. ${mensagemDoSysnf(corpo, e)}`.trim(), { situacao: contexto.anterior, codigo });
	}
	if (e.status === 503 && SEM_ENVIO_5XX[codigo]) {
		await liberarSemEnvio(SEM_ENVIO_5XX[codigo]);
		throw new ErroDocumento(503, SEM_ENVIO_5XX[codigo], { situacao: contexto.anterior, codigo });
	}
	if (e.status < 500 && !e.rede) {
		if (['P', 'D', 'R', 'A'].includes(s)) return concluirEmissao(cab, config, corpo, contexto, opcoes);
		// recusado antes de enviar à SEFAZ (400 numero_obrigatorio/uf_divergente, 422 xml_fora_do_schema/dados_invalidos, 409 ambiente_divergente...): nada foi emitido
		await liberarSemEnvio(mensagemDoSysnf(corpo, e) || e.message);
		const t = traduzir(e);
		if (codigo === 'ambiente_divergente') {
			t.message = `O ambiente do emitente no SysNF é diferente do parâmetro da empresa (param_nfe em ${contexto.ambiente}). Acerte um dos dois antes de transmitir.`;
		}
		t.situacao = contexto.anterior;
		if (codigo) t.codigo = codigo;
		throw t;
	}
	// sem resposta (rede, tempo esgotado) ou erro do próprio SysNF (5xx): o MDF-e pode ter sido enviado
	const chave = chaveValida(chaveDe(corpo)) ? chaveDe(corpo) : contexto.chave;
	await marcarPendente(cab, 'Envio sem resposta conclusiva do SysNF. Use consultar na SEFAZ.', chave);
	throw new ErroDocumento(504, 'O SysNF não respondeu de forma conclusiva. O MDF-e pode ter sido autorizado: use "Consultar na SEFAZ" antes de transmitir de novo.', { situacao: 'P', codigo: e.codigo || null, chave_acesso: chave });
}

/** Consulta a SEFAZ pela chave (vale também para MDF-e transmitido pelo desktop). */
async function consultarNaSefaz(config, chave, ambiente, opcoes) {
	const caminho = `/api/v1/mdfe/${chave}?sefaz=1${ambiente ? `&ambiente=${ambiente}` : ''}`;
	let d;
	try { d = (await requisitar(config, { caminho, http: opcoes.http, env: opcoes.env || process.env })).dados; } catch (e) {
		if (e.status === 404 && e.corpo && (e.corpo.sefaz || e.corpo.situacao)) d = e.corpo; else throw e;
	}
	const sefaz = d.sefaz || {};
	const cstat = texto(sefaz.cStat);
	const daSefaz = { 100: 'autorizada', 101: 'cancelada', 132: 'encerrada', 217: 'nao_consta' };
	let situacao = daSefaz[cstat] || texto(sefaz.situacao).toLowerCase();
	// sem o bloco sefaz (falha da consulta), vale a situação do topo só se for uma das da SEFAZ
	if (!situacao && ['autorizada', 'encerrada', 'cancelada', 'denegada', 'nao_consta'].includes(texto(d.situacao).toLowerCase()) && d.local === false) situacao = texto(d.situacao).toLowerCase();
	if (!situacao) situacao = 'desconhecida';
	const eventos = (Array.isArray(sefaz.eventos) ? sefaz.eventos : []).filter(Boolean);
	const evento = (tipo) => eventos.filter((x) => texto(x.tipo_evento) === tipo).pop() || null;
	// O protocolo de um evento nunca passa por protocolo da autorização
	const deEvento = new Set(eventos.map((x) => so(x.protocolo)).filter(Boolean));
	const protocolo = [so(sefaz.protocolo), protocoloDe(d)].find((p) => p && !deEvento.has(p)) || '';
	return {
		situacao, cstat, protocolo, digest_sefaz: texto(sefaz.digest_value), protocolo_xml: texto(sefaz.prot_mdfe_xml), digest: texto(sefaz.digest_value || d.digest_value), motivo: texto(sefaz.xMotivo || sefaz.mensagem || d.mensagem), recebidoEm: sefaz.data_autorizacao || d.data_autorizacao,
		encerramento: evento(EVENTO.encerramento), cancelamento: evento(EVENTO.cancelamento),
	};
}

async function concluirPelaConsulta(cab, config, chave, contexto, opcoes) {
	const r = await consultarNaSefaz(config, chave, contexto.ambiente, opcoes);
	if (r.situacao === 'autorizada') {
		await gravarAutorizada(cab, { chave, protocolo: r.protocolo, digest: r.digest, ambiente: contexto.ambiente, motivo: `(${r.cstat || 100}) ${r.motivo || 'Autorizado o uso do MDF-e'}`, emitidoEm: contexto.emitidoEm, recebidoEm: r.recebidoEm });
		const xml = await guardarXml(config, cab, chave, opcoes);
		return resultadoAutorizado(cab, chave, r.protocolo, contexto, xml);
	}
	throw new ErroDocumento(409, `A situação do MDF-e na SEFAZ é ${r.situacao}.`, { situacao: 'P', chave_acesso: chave });
}

// ------------------------------------------------------------------ consulta

/**
 * MDF-e encerrado só no SAX (o desktop marcava E com qualquer retorno): volta a A, com a data do encerramento zerada. A linha é
 * travada e conferida de novo: cancelado nunca reabre. Devolve se reabriu.
 */
async function reabrir(id, valores) {
	let reabriu = false;
	await b.emTransacao(null, async (t) => {
		const [m] = await b.consultar(`SELECT situacao_mdfe, CANCELADA FROM ${PRI()}.cad_mdfe WHERE codigo = :c FOR UPDATE`, { c: int(id) }, t);
		if (!m || texto(m.situacao_mdfe) !== 'E' || texto(m.CANCELADA) === 'S') return;
		await atualizar(id, { ...valores, situacao_mdfe: 'A', data_encerramento: '0000-00-00', hora_encerramento: '00:00:00' }, t);
		reabriu = true;
	});
	return reabriu;
}

const REABERTO = 'O MDF-e continua ABERTO na SEFAZ: ela não tem o encerramento. A situação voltou para autorizado e ele precisa ser encerrado.';

const TEXTOS = {
	autorizada: 'MDF-e AUTORIZADO.', encerrada: 'MDF-e ENCERRADO.', cancelada: 'MDF-e CANCELADO.', denegada: 'MDF-e DENEGADO.',
	nao_consta: 'A SEFAZ NÃO CONHECE esta chave (o MDF-e não foi recebido).', pendente: 'MDF-e SEM CONFIRMAÇÃO da SEFAZ até agora.',
	desconhecida: 'A SEFAZ não informou a situação do MDF-e agora: nada foi alterado. Consulte de novo mais tarde.',
};

/**
 * Consulta o MDF-e na SEFAZ e atualiza o cad_mdfe: 100 autorizado completa os dados (inclusive o que ficou T/P), 132 encerrado
 * marca E com a data do encerramento, 101 cancelado marca C e CANCELADA = 'S', e 217 "não consta" libera uma transmissão T/P (R).
 * O encerrado só no SAX (100, sem evento de encerramento) volta a A; o cancelado, nunca.
 * O que o desktop fazia com os demais retornos (gravar R) não se copia: falha de consulta não muda a situação.
 */
async function consultar(id, { http, env, agora = new Date() } = {}) {
	const cab = await lerCabecalho(id);
	const config = await parametros.ler(cab.filial);
	exigirConfiguracao(config, env);
	const { chave } = cab;
	if (!chave) throw new ErroDocumento(422, SEM_CHAVE, { situacao: cab.situacao });
	if (emAndamento(cab, agora)) throw new ErroDocumento(409, 'Este MDF-e está sendo transmitido agora. Aguarde dois minutos e consulte de novo.', { situacao: 'T' });
	const ambiente = await ambienteDoMdfe(cab);
	const opcoes = { http, env };

	let r;
	try { r = await consultarNaSefaz(config, chave, ambiente, opcoes); } catch (e) { throw traduzir(e); }
	let { situacao } = cab;
	let atualizado = false;
	let reaberto = false;
	const motivo = `${r.cstat ? `(${r.cstat}) ` : ''}${r.motivo}`.trim();
	const comuns = valoresAutorizacao(cab, { chave, protocolo: r.protocolo, digest: r.digest, ambiente, recebidoEm: r.recebidoEm });
	const { autorizado: xmlGuardado, cancelamento: cancelamentoGuardado } = await lerXml(cab.codigo);
	const completarXml = async () => { if (!/<mdfeProc/.test(xmlGuardado)) await guardarXml(config, cab, chave, opcoes); };
	if (r.situacao === 'autorizada' && !['A', 'E', 'C'].includes(situacao)) {
		await atualizar(cab.codigo, { ...comuns, situacao_mdfe: 'A', ult_motivo_mdfe: cortar(motivo) });
		await completarXml();
		situacao = 'A'; atualizado = true;
	} else if (r.situacao === 'autorizada' && situacao === 'A' && (!cab.protocolo || !xmlGuardado)) {
		// Autorizado incompleto (o desktop marcava A antes de conferir): só completa o que falta
		if (!cab.protocolo && r.protocolo) { await atualizar(cab.codigo, comuns); atualizado = true; }
		await completarXml();
	} else if (situacao === 'E' && r.cstat === '100' && !r.encerramento && !r.cancelamento) {
		reaberto = await reabrir(cab.codigo, { ...comuns, ult_motivo_mdfe: cortar(motivo) });
		if (reaberto) { await completarXml(); situacao = 'A'; atualizado = true; }
	} else if (r.situacao === 'encerrada' && !['E', 'C'].includes(situacao)) {
		const fim = dataHora(r.encerramento && r.encerramento.data);
		// A data do encerramento é a do evento (dtEnc); a do registro vale quando a SEFAZ não devolve o XML dele
		const [, dtEnc] = /<dtEnc>(\d{4}-\d{2}-\d{2})<\/dtEnc>/.exec(texto(r.encerramento && r.encerramento.xml)) || [];
		await atualizar(cab.codigo, {
			...comuns, situacao_mdfe: 'E', ult_motivo_mdfe: cortar(motivo), data_encerramento: dtEnc || (fim ? fim.data : undefined), hora_encerramento: fim ? fim.hora : undefined,
		});
		await completarXml();
		situacao = 'E'; atualizado = true;
	} else if (r.situacao === 'cancelada' && (cab.situacao_gravada !== 'C' || !cab.cancelada)) {
		await atualizar(cab.codigo, { ...comuns, situacao_mdfe: 'C', cancelada: 'S', ult_motivo_mdfe: cortar(motivo) });
		await completarXml();
		if (!cancelamentoGuardado && r.cancelamento) {
			await gravarXmlCancelamento(cab.codigo, texto(r.cancelamento.xml)).catch((e) => console.error(`${NOME}: XML do cancelamento não foi guardado:`, e.message));
		}
		situacao = 'C'; atualizado = true;
	} else if (r.situacao === 'denegada' && situacao !== 'D') {
		await atualizar(cab.codigo, { situacao_mdfe: 'D', ult_motivo_mdfe: cortar(motivo) });
		situacao = 'D'; atualizado = true;
	} else if (r.situacao === 'nao_consta' && (situacao === 'T' || situacao === 'P')) {
		await liberar(cab, 'R', motivo || 'A SEFAZ não recebeu o MDF-e.');
		situacao = 'R'; atualizado = true;
	}
	return {
		situacao, situacao_sefaz: r.situacao, mensagem: reaberto ? REABERTO : TEXTOS[r.situacao] || `Situação do MDF-e na SEFAZ: ${r.situacao}.`, atualizado,
		chave_acesso: chave, protocolo: r.protocolo || protocoloDoXml(xmlGuardado) || cab.protocolo || null, cstat: r.cstat || null, motivo: r.motivo || null, ambiente, ...(reaberto ? { reaberto } : {}),
	};
}

// ------------------------------------------------------------------ DAMDFE

/**
 * DAMDFE em PDF. Como o desktop, só de série própria e nunca de MDF-e não transmitido, rejeitado ou sem confirmação. Primeiro o
 * do SysNF (GET /mdfe/<chave>/pdf); o que o SysNF não tem (transmitido pelo desktop) ou o cancelado sai do XML guardado em
 * xml_mdfe (POST /mdfe/damdfe).
 */
async function damdfe(id, { http, env } = {}) {
	const cab = await lerCabecalho(id);
	const s = cab.situacao;
	if (texto(cab.origem_serie) === 'T') throw new ErroDocumento(422, 'Este MDF-e não é de emissão própria.');
	if (s === 'N') throw new ErroDocumento(409, 'Não é possível imprimir um MDF-e não transmitido.', { situacao: s });
	if (!['A', 'E', 'C'].includes(s)) throw new ErroDocumento(409, 'Não é possível imprimir um MDF-e rejeitado, denegado ou aguardando autorização.', { situacao: s });
	if (!cab.chave) throw new ErroDocumento(422, 'O MDF-e não tem a chave de acesso gravada.');
	const config = await parametros.ler(cab.filial);
	exigirConfiguracao(config, env);
	const cancelado = s === 'C';
	const opcoes = { http, env: env || process.env };

	let r = null;
	if (!cancelado) {
		try { r = await requisitar(config, { caminho: `/api/v1/mdfe/${cab.chave}/pdf`, binario: true, ...opcoes }); } catch (e) {
			if (e.status !== 404) throw traduzir(e);
		}
	}
	if (!r) {
		const xml = await lerXml(cab.codigo);
		if (!/<MDFe|<mdfeProc/.test(xml.autorizado)) throw new ErroDocumento(404, 'O XML deste MDF-e não está guardado no MaestriaTech nem no SysNF: não é possível gerar o DAMDFE.', { codigo: 'sem_xml' });
		const empresa = await lerEmpresa(cab.filial);
		const corpo = { empresa_cnpj: so(empresa.CNPJ), xml: xml.autorizado };
		if (cancelado) {
			// O protocolo do cancelamento só existe no XML do evento (o do cad_mdfe é o da autorização)
			corpo.cancelado = dadosDoEvento(xml.cancelamento);
		} else if (s === 'E') {
			// O protocolo do encerramento só é conhecido nos MDF-e em que o desktop o gravou por cima do da autorização
			const autorizacao = protocoloDoXml(xml.autorizado);
			const quando = /^[1-9]\d{3}-/.test(texto(cab.data_encerramento)) ? `${cab.data_encerramento}T${texto(cab.hora_encerramento) || '00:00:00'}-03:00` : '';
			corpo.encerrado = { ...(autorizacao && cab.protocolo && cab.protocolo !== autorizacao ? { protocolo: cab.protocolo } : {}), ...(quando ? { quando } : {}) };
		}
		try { r = await requisitar(config, { metodo: 'POST', caminho: '/api/v1/mdfe/damdfe', corpo, binario: true, ...opcoes }); } catch (e) { throw traduzir(e); }
	}
	if (!r.arquivo || !r.arquivo.buffer || String(r.arquivo.buffer.slice(0, 4)) !== '%PDF') throw new ErroDocumento(502, 'O SysNF não devolveu o DAMDFE em PDF.');
	return { buffer: r.arquivo.buffer, nome: `DAMDFE_${cab.chave}.pdf`, tipo: 'application/pdf' };
}

/** A empresa emite MDF-e pelo SysNF (para a tela mostrar as ações ou o aviso). */
async function usaSysnf(filial) {
	try { return (await parametros.ler(filial)).emite('mdfe'); } catch (e) { return false; }
}

module.exports = {
	SITUACOES, acoes, previa, emitir, consultar, damdfe, usaSysnf,
	// internos expostos para teste
	carregarDados, sortearCodigo,
	// usados por mdfe_eventos.js, mdfe_recuperar.js e mdfe_abertos.js
	lerCabecalho, lerXml, ambienteDoMdfe, exigirConfiguracao, atualizar, protocoloDoXml, gravarXmlCancelamento, dataHora,
	lerAmbiente, consultarNaSefaz, gravarXml, xmlAscii,
};

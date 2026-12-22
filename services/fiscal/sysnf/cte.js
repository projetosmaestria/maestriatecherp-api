const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const colunas = require('../../vendas/nota_saida_nucleo/colunas');
const parametros = require('./parametros');
const { requisitar, chamadaPermitida } = require('./cliente');
const payload = require('./cte_payload');
const cancelado = require('./cte_cancelado');
const { ErroDocumento, traduzir } = require('./erros');

/*
 * CT-e (modelo 57, só rodoviário) pelo SysNF: prévia, transmitir, consultar a situação na SEFAZ e DACTE (o XML autorizado
 * fica em xml_cte e é baixado pela rota que já existe na Consulta CTE). Cancelamento e carta de correção: cte_eventos.js. Segue o desktop (VENDAS/CTe.pas,
 * RecepcaoCte e consultaSituacaoCTe): número e série vêm do cad_cte, o ambiente é o da param_nfe (1 produção, 2 homologação)
 * e o resultado fica em cad_cte (CHAVE_CTE, PROTOCOLO_CTE, SITUACAO_CTE, AMBIENTE_CTE, EMISSAO_CTE, DIGEST_VALUE_CTE,
 * ULT_MOTIVO_CTE) e xml_cte.XML_CTE. Contrato do SysNF: docs/cte_modelo57.md do SysNF.
 *
 * Situação em cad_cte.SITUACAO_CTE: N não transmitido, T transmissão em andamento, R rejeitado, P pendente, A autorizado,
 * D denegado, C cancelado. Regras de segurança (as mesmas da NF-e, nfe.js):
 *   - o CT-e é travado (T) antes de chamar o SysNF: duas transmissões do mesmo CT-e nunca correm juntas;
 *   - rejeição definitiva devolve o CT-e a R (o número fica livre para nova tentativa);
 *   - envio sem resposta conclusiva (rede, 5xx, "pendente") vira P e NUNCA é reenviado: só "consultar na SEFAZ" resolve;
 *   - 409 numero_ja_utilizado: confere a chave na SEFAZ antes de desistir.
 * Contingência SVC (emitir com { contingencia: { justificativa } }): o SysNF escolhe a SEFAZ virtual que atende a UF (EMISSAO_CTE
 * 7 = SVC-RS, 8 = SVC-SP) e só envia se ela estiver ativa. O desktop usava sempre a SVC-RS. JUST_CONT, DATA_ENTRADA_CONT e
 * HORA_ENTRADA_CONT só ficam gravados no CT-e enviado em contingência: o ADDCTe do desktop os manda no XML quando preenchidos.
 * CT-e pendente nunca vai para a contingência: a chave muda e o mesmo transporte poderia ser autorizado duas vezes.
 *
 * No desktop, P também é o CT-e emitido em contingência (EMISSAO_CTE 4 ou 5) ainda não transmitido: a consulta não o libera.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const NOME = 'CT-e';
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const cortar = (v, n = 255) => String(v ?? '').slice(0, n);
const ambienteApi = (a) => (int(a) === 1 ? 'producao' : 'homologacao');
const chaveValida = (c) => /^\d{44}$/.test(so(c)) && !/^0+$/.test(so(c)) && so(c) === texto(c);
/** XML só com ASCII (xml_cte é latin1): letras acentuadas viram referências numéricas, como em xml_fatur. */
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');
const brasilia = (agora) => new Date(agora.getTime() - 3 * 3600000).toISOString();

const SITUACOES = { N: 'não transmitido', T: 'transmissão em andamento', R: 'rejeitado', P: 'pendente', A: 'autorizado', D: 'denegado', C: 'cancelado' };
const PODE_EMITIR = ['', 'N', 'R'];
const SITUACAO_SYSNF = { autorizada: 'A', autorizado: 'A', cancelada: 'C', cancelado: 'C', denegada: 'D', denegado: 'D', rejeitada: 'R', rejeitado: 'R', pendente: 'P' };
/** Contingência do desktop (EPEC/FS-DA): o CT-e fica P até ser transmitido pelo desktop. */
const JUSTIFICATIVA = { min: 15, max: 250 };      // xJust aceita 255; JUST_CONT é varchar(250)
const TEMPO_SVC_MS = 90000;                        // na SVC o SysNF consulta duas SEFAZ, e a da UF costuma estar parada
const SVC = { 7: 'SVC-RS', 8: 'SVC-SP' };
/** Forma de emissão que está na chave (35ª posição): 1 normal, 7 SVC-RS, 8 SVC-SP. */
const emissaoDaChave = (chave) => (chaveValida(chave) ? int(so(chave)[34]) || 1 : 1);
const ehContingencia = (cab) => [4, 5].includes(int(cab.EMISSAO_CTE)) && cab.SITUACAO_CTE === 'P';

// ------------------------------------------------------------------ leitura

async function lerCabecalho(id, t = null) {
	const [c] = await b.consultar(`SELECT C.ID_CTE, C.LIG_ID_FILIAL AS FILIAL, C.NUMERO_CTE, C.SITUACAO_CTE, C.CHAVE_CTE, C.PROTOCOLO_CTE, C.DIGEST_VALUE_CTE, C.AMBIENTE_CTE,
			C.EMISSAO_CTE, C.ULT_MOTIVO_CTE, C.CANCELADA, C.DATA_EMISSAO, C.TIPO_CTE, S.SERIE AS SERIE_NUM, S.MOD_SINTEGRA AS MODELO_SERIE, S.ORIGEM AS ORIGEM_SERIE,
			S.TIPO_IMPR, S.EMISSAO_NFE AS EMISSAO_SERIE
		FROM ${PRI()}.cad_cte C LEFT JOIN ${PRI()}.series S ON S.CODIGO = C.LIG_ID_SERIE AND S.FILIAL = C.LIG_ID_FILIAL WHERE C.ID_CTE = :id AND C.ID_CTE <> 0`, { id: int(id) }, t);
	if (!c) throw new ErroDocumento(404, 'CT-e não encontrado.');
	return { ...c, SITUACAO_CTE: texto(c.SITUACAO_CTE) || 'N', CHAVE_CTE: chaveValida(c.CHAVE_CTE) ? so(c.CHAVE_CTE) : '' };
}

async function lerEmpresa(filial, t = null) {
	const [e] = await b.consultar(`SELECT * FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: int(filial) }, t);
	if (!e) throw new ErroDocumento(404, 'Empresa não encontrada.');
	return e;
}

async function lerAmbiente(filial, t = null) {
	const [p] = await b.consultar(`SELECT AMBIENTE FROM ${PRI()}.param_nfe WHERE FILIAL = :f LIMIT 1`, { f: int(filial) }, t);
	if (!p) throw new ErroDocumento(409, 'A empresa não tem os parâmetros de NF-e (param_nfe), de onde o CT-e tira o ambiente.');
	return ambienteApi(p.AMBIENTE);
}

/** Ambiente em que o CT-e foi transmitido (AMBIENTE_CTE) ou, sem ele, o da empresa. */
const ambienteDoCte = async (cab) => ([1, 2].includes(int(cab.AMBIENTE_CTE)) ? ambienteApi(cab.AMBIENTE_CTE) : lerAmbiente(cab.FILIAL));

const SQL_CLIENTE = () => `SELECT C.CPF AS documento, C.RG AS inscricao, C.NOME AS nome, C.ENDERECO AS endereco, C.NUMERO AS numero, C.COMPLEMENTO AS complemento,
		C.BAIRRO AS bairro, C.COD_CIDADE_IBGE AS municipio_ibge, COALESCE(M.NOME, C.CIDADE) AS municipio, C.ESTADO AS uf, C.CEP AS cep, C.TELEFONE_COM AS telefone,
		COALESCE(NULLIF(C.EMAIL_FISCAL, ''), C.EMAIL) AS email
	FROM ${PUB()}.cad_clie C LEFT JOIN ${PUB()}.municipios M ON M.CODIGO_IBGE = C.COD_CIDADE_IBGE WHERE C.CODIGO = :c`;
const SQL_FORNECEDOR = () => `SELECT F.CNPJ AS documento, F.INSCRICAO AS inscricao, F.RAZAO_SOCIAL AS nome, F.ENDERECO AS endereco, F.NUMERO AS numero, F.COMPLEMENTO AS complemento,
		F.BAIRRO AS bairro, F.COD_CIDADE_IBGE AS municipio_ibge, COALESCE(M.NOME, F.CIDADE) AS municipio, F.ESTADO AS uf, F.CEP AS cep, F.TELEFONE AS telefone, F.email AS email
	FROM ${PUB()}.cad_forn F LEFT JOIN ${PUB()}.municipios M ON M.CODIGO_IBGE = F.COD_CIDADE_IBGE WHERE F.CODIGO = :c`;

/** Remetente, destinatário e tomador "outros" são clientes; expedidor e recebedor são fornecedores (desktop, ADDCTe). */
async function lerParte(sql, codigo, t) {
	if (!(int(codigo) > 0)) return null;
	const [p] = await b.consultar(sql(), { c: int(codigo) }, t);
	return p || null;
}

/** Tudo que o corpo de emissão precisa, lido do banco (mesmas consultas do ADDCTe). */
async function carregarDados(id, { t = null, agora = new Date() } = {}) {
	const [c] = await b.consultar(`SELECT C.*, T.NATUREZA, PC.TIPO_DACTE, PC.RNTRC AS RNTRC_EMPRESA, S.SERIE AS SERIE_NUM, S.MOD_SINTEGRA AS MODELO_SERIE,
			S.ORIGEM AS ORIGEM_SERIE, S.EMISSAO_NFE AS EMISSAO_SERIE, ENV.NOME AS NOME_MUN_ENVIO, INI.NOME AS NOME_MUN_INI, FIM.NOME AS NOME_MUN_FIM
		FROM ${PRI()}.cad_cte C
		LEFT JOIN ${PRI()}.transacoes T ON T.CODIGO = C.LIG_ID_TRANSACAO AND T.FILIAL = C.LIG_ID_FILIAL
		LEFT JOIN ${PRI()}.param_cte PC ON PC.FILIAL = C.LIG_ID_FILIAL
		LEFT JOIN ${PRI()}.series S ON S.CODIGO = C.LIG_ID_SERIE AND S.FILIAL = C.LIG_ID_FILIAL
		LEFT JOIN ${PUB()}.municipios ENV ON ENV.CODIGO_IBGE = C.COD_MUN_ENVIO
		LEFT JOIN ${PUB()}.municipios INI ON INI.CODIGO_IBGE = C.COD_MUN_INI
		LEFT JOIN ${PUB()}.municipios FIM ON FIM.CODIGO_IBGE = C.COD_MUN_FIM
		WHERE C.ID_CTE = :id AND C.ID_CTE <> 0`, { id: int(id) }, t);
	if (!c) throw new ErroDocumento(404, 'CT-e não encontrado.');
	const filial = int(c.LIG_ID_FILIAL);
	const empresa = await lerEmpresa(filial, t);
	const ambiente = await lerAmbiente(filial, t);
	const [mun] = await b.consultar(`SELECT NOME FROM ${PUB()}.municipios WHERE CODIGO_IBGE = :c LIMIT 1`, { c: int(empresa.COD_CIDADE_IBGE) }, t);

	const partes = {
		rem: await lerParte(SQL_CLIENTE, c.ID_REMETENTE, t),
		exped: await lerParte(SQL_FORNECEDOR, c.ID_EXPEDIDOR, t),
		receb: await lerParte(SQL_FORNECEDOR, c.ID_RECEBEDOR, t),
		dest: await lerParte(SQL_CLIENTE, c.ID_DESTINATARIO_CLIENTE, t),
		toma: texto(c.TOMADOR_RESPONSAVEL) === '4' ? await lerParte(SQL_CLIENTE, c.LIG_ID_TOMADOR, t) : null,
	};
	const composicao = await b.consultar(`SELECT VALOR, DESCRICAO FROM ${PRI()}.cte_composicao_servico WHERE LIG_ID_CTE = :id ORDER BY ID`, { id: int(id) }, t);
	const carga = await b.consultar(`SELECT QUANTIDADE, UNIDADE, TIPO_MEDIDA FROM ${PRI()}.cte_itens_carga WHERE LIG_ID_CTE = :id ORDER BY ID`, { id: int(id) }, t);
	// Documento ligado a um faturamento do SAX usa os dados da nota (como o desktop); avulso, os digitados. No SUB e no ANU
	// LIG_ID_NOTA é o código do CT-e, não de uma nota
	const documentos = await b.consultar(`SELECT A.TIPO_DOC, COALESCE(NULLIF(N.CHAVE_NFE, ''), A.CHAVE_NFE) AS CHAVE, COALESCE(NULLIF(N.NUMERO_NF, 0), A.NUMERO_DOC) AS NUMERO,
			COALESCE(N.DATA_EMISSAO, A.DATA_EMISSAO) AS DATA_EMISSAO, COALESCE(NULLIF(N.TOTAL_NF, 0), A.TOTAL_NOTA) AS TOTAL, S.SERIE,
			COALESCE(NULLIF(IF(N.CLI_FOR = 'C', CL.CPF, FO.CNPJ), ''), A.CNPJ_EMISSOR) AS DOCUMENTO_EMISSOR,
			COALESCE(NULLIF(IF(N.CLI_FOR = 'C', CL.NOME, FO.RAZAO_SOCIAL), ''), A.NOME_EMISSOR) AS NOME_EMISSOR,
			COALESCE(NULLIF(IF(N.CLI_FOR = 'C', CL.RG, FO.INSCRICAO), ''), A.IE_EMISSOR) AS IE_EMISSOR,
			COALESCE(NULLIF(IF(N.CLI_FOR = 'C', CL.ESTADO, FO.ESTADO), ''), A.UF_EMISSOR) AS UF_EMISSOR
		FROM ${PRI()}.cte_documentos_anexos A
		LEFT JOIN ${PRI()}.cad_nf N ON N.CODIGO = A.LIG_ID_NOTA AND A.LIG_ID_NOTA <> 0 AND A.TIPO_DOC NOT IN ('SUB', 'ANU')
		LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
		LEFT JOIN ${PUB()}.cad_clie CL ON CL.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'C'
		LEFT JOIN ${PUB()}.cad_forn FO ON FO.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'F'
		WHERE A.LIG_ID_CTE = :id ORDER BY A.ID`, { id: int(id) }, t);
	const [comp] = texto(c.TIPO_CTE) === '1'
		? await b.consultar(`SELECT R.CHAVE_CTE FROM ${PRI()}.cte_complementar A JOIN ${PRI()}.cad_cte R ON R.ID_CTE = A.ID_CTE_REFERENCIADO WHERE A.LIG_ID_CTE = :id ORDER BY A.ID LIMIT 1`, { id: int(id) }, t)
		: [];
	const [substituido] = texto(c.TIPO_CTE) === '3'
		? await b.consultar(`SELECT R.TOMADOR_RESPONSAVEL, R.LIG_ID_TOMADOR FROM ${PRI()}.cte_documentos_anexos A JOIN ${PRI()}.cad_cte R ON R.ID_CTE = A.LIG_ID_NOTA WHERE A.LIG_ID_CTE = :id AND A.TIPO_DOC = 'SUB' ORDER BY A.ID LIMIT 1`, { id: int(id) }, t)
		: [];
	const [ibscbs] = await b.consultar(`SELECT I.*, (SELECT COUNT(*) FROM ${PRI()}.classificacao_tributaria_ibscbs K WHERE K.SITUACAO_TRIBUTARIA_IBSCBS_ID = I.SITUACAO_TRIBUTARIA_IBSCBS
				AND TRIM(K.CODIGO) = TRIM(I.CLASSIFICACAO_TRIBUTARIA_IBSCBS) AND K.TRIBUTACAO_REGULAR = 'OBRIGATORIO') AS EXIGE_REGULAR
		FROM ${PRI()}.cte_ibscbs I WHERE I.CTE_ID = :id ORDER BY I.ID DESC LIMIT 1`, { id: int(id) }, t);

	return {
		cte: c, empresa, ambiente, municipioEmpresa: mun && mun.NOME, partes, composicao, carga, documentos,
		complementado: comp ? so(comp.CHAVE_CTE) : '', substituido: substituido || null, ibscbs: ibscbs || null, rntrc: so(c.RNTRC) || so(c.RNTRC_EMPRESA), agora,
	};
}

// ------------------------------------------------------------------ regras de estado e configuração

function exigirConfiguracao(config, env) {
	if (!config.emite('cte')) throw new ErroDocumento(409, 'A empresa não está habilitada para emitir CT-e pelo SysNF (Empresas > Parâmetros da empresa > SysNF).', { codigo: 'cte_nao_habilitado' });
	if (!config.token) throw new ErroDocumento(409, 'O token da aplicação do SysNF (SYSNF_TOKEN) não está configurado no servidor.');
	if (!config.tokenEmitente) throw new ErroDocumento(409, 'O emitente ainda não foi cadastrado no SysNF (token do emitente ausente).');
	if (!chamadaPermitida(config.url, env || process.env)) throw new ErroDocumento(503, 'As chamadas ao SysNF real não estão liberadas neste servidor (SYSNF_LIBERADO).', { codigo: 'sysnf_nao_liberado' });
}

/** Desktop: rejeitado também guarda a chave; o que impede emitir é a situação, não a chave. */
function conferirSituacaoParaEmitir(cab) {
	const s = cab.SITUACAO_CTE;
	if (texto(cab.CANCELADA) === 'S' || s === 'C') throw new ErroDocumento(409, 'Este CT-e está cancelado.', { situacao: s });
	if (s === 'A') throw new ErroDocumento(409, `Este CT-e já foi autorizado${cab.CHAVE_CTE ? ` (chave ${cab.CHAVE_CTE})` : ''}. Não é permitido transmitir de novo; use "Consultar na SEFAZ" para conferir.`, { situacao: s });
	if (s === 'T') throw new ErroDocumento(409, 'Este CT-e está sendo transmitido. Aguarde ou use "Consultar na SEFAZ".', { situacao: s });
	if (s === 'P') throw new ErroDocumento(409, 'Este CT-e ficou pendente (sem resposta conclusiva). Use "Consultar na SEFAZ" antes de transmitir de novo: ele pode ter sido autorizado.', { situacao: s });
	if (!PODE_EMITIR.includes(s)) throw new ErroDocumento(409, `Este CT-e está ${SITUACOES[s] || s}: não pode ser transmitido.`, { situacao: s });
}

// ------------------------------------------------------------------ gravação

const SEM_CONTINGENCIA = "JUST_CONT = '', DATA_ENTRADA_CONT = DEFAULT, HORA_ENTRADA_CONT = DEFAULT";

/** Trava o CT-e (T) e grava, ou limpa, os dados da contingência desta tentativa. */
async function travar(cab, contingencia = null) {
	const travou = await b.executar(`UPDATE ${PRI()}.cad_cte SET SITUACAO_CTE = 'T',
			${contingencia ? 'JUST_CONT = :j, DATA_ENTRADA_CONT = :d, HORA_ENTRADA_CONT = :h' : SEM_CONTINGENCIA}
		WHERE ID_CTE = :c AND COALESCE(SITUACAO_CTE, 'N') IN ('N', 'R', '')`, {
		c: int(cab.ID_CTE), ...(contingencia ? { j: contingencia.justificativa, d: contingencia.data.slice(0, 10), h: contingencia.data.slice(11, 19) } : {}),
	});
	if (!travou) throw new ErroDocumento(409, 'Este CT-e está sendo transmitido ou já foi transmitido.');
}

async function liberar(cab, situacao, motivo) {
	try {
		await b.executar(`UPDATE ${PRI()}.cad_cte SET SITUACAO_CTE = :s, ULT_MOTIVO_CTE = :m, ${SEM_CONTINGENCIA} WHERE ID_CTE = :c AND SITUACAO_CTE IN ('T', 'P')`,
			{ s: situacao, m: cortar(motivo), c: int(cab.ID_CTE) });
	} catch (e) { console.error(`${NOME}: não foi possível liberar o CT-e após o erro:`, e.message); }
}

async function marcarPendente(cab, motivo, chave = '') {
	try {
		await b.executar(`UPDATE ${PRI()}.cad_cte SET SITUACAO_CTE = 'P', ULT_MOTIVO_CTE = :m${chaveValida(chave) ? ', CHAVE_CTE = :chave, EMISSAO_CTE = :emissao' : ''} WHERE ID_CTE = :c`,
			{ m: cortar(motivo), c: int(cab.ID_CTE), ...(chaveValida(chave) ? { chave: so(chave), emissao: emissaoDaChave(chave) } : {}) });
	} catch (e) { console.error(`${NOME}: não foi possível marcar o CT-e como pendente:`, e.message); }
}

/** Guarda o XML em xml_cte (uma linha por CT-e, como o Replace Into do desktop). */
async function gravarXml(t, id, xml) {
	const [x] = await b.consultar(`SELECT ID FROM ${PRI()}.xml_cte WHERE LIG_ID_CTE = :c ORDER BY ID DESC LIMIT 1`, { c: int(id) }, t);
	if (x) await b.executar(`UPDATE ${PRI()}.xml_cte SET XML_CTE = :xml, DATA_CADASTRO = CURRENT_DATE WHERE ID = :i`, { xml, i: int(x.ID) }, t);
	else await b.executar(`INSERT INTO ${PRI()}.xml_cte (LIG_ID_CTE, XML_CTE, DATA_CADASTRO) VALUES (:c, :xml, CURRENT_DATE)`, { c: int(id), xml }, t);
}

/** Grava o CT-e autorizado (tudo ou nada). A data/hora de emissão passa a ser a enviada à SEFAZ. */
async function gravarAutorizada(cab, { chave, protocolo, digest, ambiente, motivo, emitidoEm }) {
	const valores = {
		CHAVE_CTE: so(chave), PROTOCOLO_CTE: Number(so(protocolo)) || 0, EMISSAO_CTE: emissaoDaChave(chave), AMBIENTE_CTE: ambiente === 'producao' ? 1 : 2,
		SITUACAO_CTE: 'A', ULT_MOTIVO_CTE: cortar(motivo || '(100) Autorizado o uso do CT-e'),
	};
	if (texto(digest)) valores.DIGEST_VALUE_CTE = cortar(digest, 100);
	if (emitidoEm) { valores.DATA_EMISSAO = emitidoEm.slice(0, 10); valores.HORA_EMISSAO = emitidoEm.slice(11, 19); }
	await b.emTransacao(null, (t) => colunas.atualizar(t, PRI, 'cad_cte', valores, { ID_CTE: int(cab.ID_CTE) }));
}

async function gravarSituacao(cab, situacao, motivo, d = null) {
	const valores = { SITUACAO_CTE: situacao, ULT_MOTIVO_CTE: cortar(motivo) };
	const chave = chaveDe(d);
	if (chaveValida(chave)) valores.CHAVE_CTE = chave;
	if (protocoloDe(d)) valores.PROTOCOLO_CTE = Number(protocoloDe(d)) || 0;
	await b.emTransacao(null, (t) => colunas.atualizar(t, PRI, 'cad_cte', valores, { ID_CTE: int(cab.ID_CTE) }));
}

/** Busca o XML (cteProc) no SysNF e guarda em xml_cte. Falha não desfaz nada: devolve false. */
async function guardarXml(config, cab, chave, opcoes) {
	try {
		const r = await requisitar(config, { caminho: `/api/v1/cte/${chave}/xml`, binario: true, http: opcoes.http, env: opcoes.env || process.env });
		const xml = r.arquivo && r.arquivo.buffer ? r.arquivo.buffer.toString('utf8') : '';
		if (!/<CTe|<cteProc/.test(xml)) return false;
		await gravarXml(null, cab.ID_CTE, xmlAscii(xml));
		return true;
	} catch (e) { console.error(`${NOME}: XML autorizado não foi guardado:`, e.message); return false; }
}

// ------------------------------------------------------------------ resposta do SysNF

const situacaoDe = (d) => SITUACAO_SYSNF[texto(d && (d.situacao || d.status)).toLowerCase()] || '';
const protocoloDe = (d) => so((d && d.protocolo) || (d && d.sefaz && d.sefaz.protocolo) || '');
const chaveDe = (d) => so((d && d.chave_acesso) || '');
const digestDe = (d) => texto((d && d.digest_value) || (d && d.sefaz && d.sefaz.digest_value) || '');
const mensagemDoSysnf = (d, e) => {
	const c = d || {};
	const erros = Array.isArray(c.erros) ? c.erros.map((x) => (typeof x === 'string' ? x : [x.codigo, x.campo, x.descricao || x.mensagem, x.correcao].filter(Boolean).join(' '))).filter(Boolean) : [];
	const cstat = c.cStat ? `(${c.cStat}) ` : '';
	return [c.mensagem ? `${cstat}${c.mensagem}` : '', c.erro, ...erros].filter(Boolean).join(' | ') || (e && e.message) || '';
};

// ------------------------------------------------------------------ prévia e transmissão

/** O que seria enviado (sem enviar e sem travar), com as pendências do cadastro. */
async function previa(id, { env, agora = new Date() } = {}) {
	const cab = await lerCabecalho(id);
	const config = await parametros.ler(cab.FILIAL);
	const configuracao = [];
	try { exigirConfiguracao(config, env); } catch (e) { configuracao.push(e.message); }
	const situacao = [];
	try { conferirSituacaoParaEmitir(cab); } catch (e) { situacao.push(e.message); }
	const dados = await carregarDados(id, { agora });
	const erros = payload.conferirDados(dados);
	let corpo = null;
	if (!erros.length) {
		try { ({ corpo } = payload.montarCorpo(dados)); } catch (e) { erros.push(`Não foi possível montar o CT-e: ${e.message}`); }
	}
	const pendencias = [...configuracao, ...situacao, ...erros];
	return {
		pronto: !pendencias.length, pendencias, erros, configuracao, situacao: cab.SITUACAO_CTE, usa_sysnf: !configuracao.length,
		ambiente: dados.ambiente, numero: int(cab.NUMERO_CTE), serie: texto(cab.SERIE_NUM), corpo,
	};
}

/** Justificativa da contingência, sem espaços repetidos. 422 fora do tamanho aceito. */
function lerJustificativa(valor) {
	const j = String(valor ?? '').replace(/\s+/g, ' ').trim();
	if (j.length < JUSTIFICATIVA.min || j.length > JUSTIFICATIVA.max) {
		throw new ErroDocumento(422, `Informe a justificativa da contingência, de ${JUSTIFICATIVA.min} a ${JUSTIFICATIVA.max} caracteres.`, { codigo: 'justificativa_invalida' });
	}
	return j;
}

const SO_NORMAL_NA_SVC = 'A SEFAZ de contingência só aceita CT-e normal: transmita o complemento ou o substituto quando a SEFAZ da UF voltar.';

/** O que impede transmitir e se a SEFAZ da UF e a de contingência (SVC) estão em operação agora. Não envia nada. */
async function previaContingencia(id, { http, env, agora } = {}) {
	const { corpo, ...p } = await previa(id, { env, agora });
	const r = { ...p, sefaz: null, liberada: false, limites: JUSTIFICATIVA };
	if (!p.pronto) return r;
	const cab = await lerCabecalho(id);
	if (texto(cab.TIPO_CTE) !== '0') return { ...r, pronto: false, erros: [...(p.erros || []), SO_NORMAL_NA_SVC] };
	const config = await parametros.ler(cab.FILIAL);
	const caminho = `/api/v1/cte/status?empresa_cnpj=${corpo.empresa_cnpj}&uf=${encodeURIComponent(corpo.emit.enderEmit.UF)}`;
	let d;
	try { d = (await requisitar(config, { caminho, tempoLimiteMs: TEMPO_SVC_MS, http, env: env || process.env })).dados; } catch (e) { throw traduzir(e); }
	const bloco = (x) => ({ em_operacao: Boolean(x && x.em_operacao), autorizador: texto(x && x.autorizador), mensagem: texto(x && x.mensagem).replace(/^CTe\w+: /, ''), previsao_retorno: texto(x && x.previsao_retorno) || null });
	r.sefaz = { uf: texto(d.uf), normal: bloco(d.normal), contingencia: bloco(d.contingencia) };
	r.liberada = r.sefaz.contingencia.em_operacao;
	return r;
}

/**
 * Transmite o CT-e, em emissão normal ou, com opcoes.contingencia { justificativa }, na SVC da UF. Devolve { situacao: 'A', ... } quando autorizado. Erro: 409 já transmitido / em andamento / pendente /
 * empresa sem CT-e pelo SysNF / ambiente divergente; 422 cadastro incompleto ou rejeitado (situacao R); 504 sem resposta
 * conclusiva (situacao P: use consultar); 502/503 falha do SysNF. Na contingência, 409 svc_indisponivel quando a SVC não está ativa.
 */
async function emitir(id, opcoes = {}) {
	const { env, agora = new Date() } = opcoes;
	const cab = await lerCabecalho(id);
	const config = await parametros.ler(cab.FILIAL);
	exigirConfiguracao(config, env);
	conferirSituacaoParaEmitir(cab);
	const justificativa = opcoes.contingencia ? lerJustificativa(opcoes.contingencia.justificativa) : null;
	if (justificativa && texto(cab.TIPO_CTE) !== '0') throw new ErroDocumento(422, SO_NORMAL_NA_SVC, { codigo: 'svc_so_normal' });

	const dados = await carregarDados(id, { agora });
	const erros = payload.conferirDados(dados);
	if (erros.length) throw new ErroDocumento(422, erros.join(' '), { erros, situacao: cab.SITUACAO_CTE });
	let corpo;
	try { ({ corpo } = payload.montarCorpo(dados)); } catch (e) { throw new ErroDocumento(422, `Não foi possível montar o CT-e: ${e.message}`, { situacao: cab.SITUACAO_CTE }); }

	const contingencia = justificativa ? { justificativa, data: corpo.data_emissao } : null;
	if (contingencia) corpo.contingencia = contingencia;
	await travar(cab, contingencia);
	const anterior = cab.SITUACAO_CTE === 'R' ? 'R' : 'N';
	const contexto = { ambiente: dados.ambiente, anterior, emitidoEm: corpo.data_emissao };
	// Cada tentativa leva a hora de emissão: chave própria (o número do CT-e, reservado no SysNF, é a trava principal)
	const idempotencia = `sax-cte-${cab.FILIAL}-${cab.ID_CTE}-${int(cab.NUMERO_CTE)}-${agora.getTime()}`;
	let d;
	try {
		d = (await requisitar(config, { metodo: 'POST', caminho: '/api/v1/cte/emitir', corpo, idempotencia, tempoLimiteMs: 90000, http: opcoes.http, env: env || process.env })).dados;
	} catch (e) {
		return tratarErroDeEmissao(e, cab, config, contexto, opcoes);
	}
	return concluirEmissao(cab, config, d, contexto, opcoes);
}

function resultadoAutorizado(cab, chave, protocolo, contexto, xml) {
	const svc = SVC[emissaoDaChave(chave)] || null;
	return { situacao: 'A', mensagem: svc ? `CT-e autorizado em contingência (${svc}).` : 'CT-e autorizado.', contingencia: svc, numero: int(cab.NUMERO_CTE), serie: texto(cab.SERIE_NUM), chave_acesso: chave, protocolo: protocolo || null, ambiente: contexto.ambiente, xml_gravado: xml };
}

async function concluirEmissao(cab, config, d, contexto, opcoes) {
	const s = situacaoDe(d);
	const chave = chaveDe(d);
	if (s === 'A') {
		if (!chaveValida(chave)) {
			await marcarPendente(cab, 'O SysNF autorizou o CT-e mas não devolveu a chave de acesso. Use consultar na SEFAZ.');
			throw new ErroDocumento(409, 'O SysNF autorizou o CT-e, mas não devolveu a chave de acesso. Use "Consultar na SEFAZ" para completar os dados.', { situacao: 'P' });
		}
		try {
			await gravarAutorizada(cab, { chave, protocolo: protocoloDe(d), digest: digestDe(d), ambiente: contexto.ambiente, motivo: mensagemDoSysnf(d), emitidoEm: contexto.emitidoEm });
		} catch (e) {
			console.error('CT-e autorizado, falha ao gravar:', e.message);
			await marcarPendente(cab, 'CT-e autorizado, mas o resultado não foi gravado. Use consultar na SEFAZ.', chave);
			throw new ErroDocumento(500, 'O CT-e foi autorizado, mas não foi possível gravar o resultado. Use "Consultar na SEFAZ" para completar os dados (não transmita de novo).', { situacao: 'P', chave_acesso: chave });
		}
		const xml = await guardarXml(config, cab, chave, opcoes);
		return resultadoAutorizado(cab, chave, protocoloDe(d), contexto, xml);
	}
	if (s === 'P') {
		await marcarPendente(cab, 'O CT-e foi enviado sem resposta conclusiva. Use consultar na SEFAZ.', chave);
		throw new ErroDocumento(504, 'O CT-e ficou pendente (sem resposta conclusiva da SEFAZ). Use "Consultar na SEFAZ" antes de transmitir de novo.', { situacao: 'P', chave_acesso: chave || null });
	}
	const motivo = mensagemDoSysnf(d) || 'CT-e não autorizado.';
	if (s === 'D') {
		await gravarSituacao(cab, 'D', motivo, d);
		throw new ErroDocumento(422, `CT-e denegado pela SEFAZ: ${motivo}`, { situacao: 'D' });
	}
	await liberar(cab, s === 'R' ? 'R' : contexto.anterior, motivo);
	throw new ErroDocumento(422, motivo, { situacao: s === 'R' ? 'R' : contexto.anterior, erros: (d && d.erros) || [] });
}

async function tratarErroDeEmissao(e, cab, config, contexto, opcoes) {
	const corpo = e.corpo || {};
	const s = situacaoDe(corpo);
	const chave = chaveDe(corpo);
	const codigo = e.codigo || corpo.codigo;
	// Número já usado no SysNF: confere a situação da chave antes de desistir
	if (e.status === 409 && codigo === 'numero_ja_utilizado') {
		if (chaveValida(chave)) {
			try { return await concluirPelaConsulta(cab, config, chave, contexto, opcoes); } catch (e2) { /* segue para pendente */ }
		}
		await marcarPendente(cab, `Número ${int(cab.NUMERO_CTE)} já utilizado no SysNF. Use consultar na SEFAZ.`, chave);
		throw new ErroDocumento(409, `O número ${int(cab.NUMERO_CTE)} já foi usado no SysNF. Use "Consultar na SEFAZ" antes de transmitir de novo.`, { situacao: 'P', chave_acesso: chaveValida(chave) ? chave : null });
	}
	// Recusas do SysNF que garantem que nada foi transmitido (403 tipo_nao_habilitado, 500 assinatura_invalida)
	if (codigo === 'tipo_nao_habilitado' || codigo === 'assinatura_invalida') {
		await liberar(cab, contexto.anterior, mensagemDoSysnf(corpo, e) || e.message);
		throw new ErroDocumento(codigo === 'tipo_nao_habilitado' ? 409 : 502, codigo === 'tipo_nao_habilitado'
			? 'O emitente não está habilitado para CT-e no SysNF. Em Empresas > Parâmetros da empresa > SysNF, marque CT-e e grave de novo o cadastro do emitente.'
			: `O SysNF não conseguiu assinar o CT-e (certificado do emitente). Nada foi transmitido. ${mensagemDoSysnf(corpo, e)}`.trim(), { situacao: contexto.anterior, codigo });
	}
	if (e.status < 500 && !e.rede) {
		if (s === 'P' || s === 'D' || s === 'R' || s === 'A') return concluirEmissao(cab, config, corpo, contexto, opcoes);
		// recusado antes de enviar à SEFAZ (422 xml_fora_do_schema/campo_desconhecido, 409 ambiente_divergente...): nada foi emitido
		await liberar(cab, contexto.anterior, mensagemDoSysnf(corpo, e) || e.message);
		const t = traduzir(e);
		if (codigo === 'ambiente_divergente') {
			t.message = `O ambiente do emitente no SysNF é diferente do parâmetro da empresa (param_nfe em ${contexto.ambiente}). Acerte um dos dois antes de transmitir.`;
		}
		if (codigo === 'svc_indisponivel') t.message = `${(texto(corpo.erro) || 'A SEFAZ de contingência não está ativa').replace(/\.$/, '')}. Nada foi transmitido.`;
		t.situacao = contexto.anterior;
		if (codigo) t.codigo = codigo;
		throw t;
	}
	// sem resposta (rede, tempo esgotado) ou erro do próprio SysNF (5xx): o CT-e pode ter sido enviado
	await marcarPendente(cab, 'Envio sem resposta conclusiva do SysNF. Use consultar na SEFAZ.', chave);
	throw new ErroDocumento(504, 'O SysNF não respondeu de forma conclusiva. O CT-e pode ter sido autorizado: use "Consultar na SEFAZ" antes de transmitir de novo.', { situacao: 'P', codigo: e.codigo || null, chave_acesso: chaveValida(chave) ? chave : null });
}

/** Consulta a SEFAZ pela chave (vale também para CT-e transmitido pelo desktop). */
async function consultarNaSefaz(config, chave, ambiente, opcoes) {
	const caminho = `/api/v1/cte/${chave}?sefaz=1${ambiente ? `&ambiente=${ambiente}` : ''}`;
	let d;
	const limite = SVC[emissaoDaChave(chave)] ? { tempoLimiteMs: TEMPO_SVC_MS } : {};
	try { d = (await requisitar(config, { caminho, ...limite, http: opcoes.http, env: opcoes.env || process.env })).dados; } catch (e) {
		if (e.status === 404 && e.corpo && (e.corpo.sefaz || e.corpo.situacao)) d = e.corpo; else throw e;
	}
	const sefaz = d.sefaz || {};
	const cstat = texto(sefaz.cStat);
	let situacao = texto(sefaz.situacao).toLowerCase();
	if (cstat === '100') situacao = 'autorizada';
	if (cstat === '101') situacao = 'cancelada';
	if (cstat === '217') situacao = 'nao_consta';
	// sem o bloco sefaz (falha da consulta), vale a situação do topo só se for uma das da SEFAZ
	if (!situacao && ['autorizada', 'cancelada', 'denegada', 'nao_consta'].includes(texto(d.situacao).toLowerCase()) && d.local === false) situacao = texto(d.situacao).toLowerCase();
	if (!situacao) situacao = 'desconhecida';
	const evento = (Array.isArray(sefaz.eventos) ? sefaz.eventos : []).filter((x) => x && texto(x.tipo_evento) === '110111').pop();
	return { situacao, cstat, protocolo_cancelamento: so(evento && evento.protocolo), protocolo: so(sefaz.protocolo) || protocoloDe(d), digest: texto(sefaz.digest_value) || digestDe(d), protocolo_xml: texto(sefaz.prot_cte_xml), motivo: texto(sefaz.xMotivo || sefaz.mensagem || d.mensagem), local: d.local !== false };
}

async function concluirPelaConsulta(cab, config, chave, contexto, opcoes) {
	const r = await consultarNaSefaz(config, chave, contexto.ambiente, opcoes);
	if (r.situacao === 'autorizada') {
		await gravarAutorizada(cab, { chave, protocolo: r.protocolo, digest: r.digest, ambiente: contexto.ambiente, motivo: `(${r.cstat || 100}) ${r.motivo || 'Autorizado o uso do CT-e'}`, emitidoEm: contexto.emitidoEm });
		const xml = await guardarXml(config, cab, chave, opcoes);
		return resultadoAutorizado(cab, chave, r.protocolo, contexto, xml);
	}
	throw new ErroDocumento(409, `A situação do CT-e na SEFAZ é ${r.situacao}.`, { situacao: 'P', chave_acesso: chave });
}

// ------------------------------------------------------------------ consulta

/**
 * Consulta o CT-e na SEFAZ e atualiza o cad_cte (como o consultaSituacaoCTe do desktop): autorizado completa os dados
 * (inclusive o que ficou T/P), cancelado marca C e exclui os títulos em aberto (cte_cancelado.js), denegado marca D e "não consta" (217) libera uma transmissão T/P (R).
 * O ambiente da consulta é o gravado no CT-e (AMBIENTE_CTE) ou, sem ele, o da param_nfe.
 */
async function consultar(id, { http, env } = {}) {
	const cab = await lerCabecalho(id);
	const config = await parametros.ler(cab.FILIAL);
	exigirConfiguracao(config, env);
	const chave = cab.CHAVE_CTE;
	if (!chave) throw new ErroDocumento(422, 'O CT-e não tem a chave de acesso: ainda não foi transmitido.', { situacao: cab.SITUACAO_CTE });
	const ambiente = await ambienteDoCte(cab);
	const opcoes = { http, env };

	let r;
	try { r = await consultarNaSefaz(config, chave, ambiente, opcoes); } catch (e) { throw traduzir(e); }
	let situacao = cab.SITUACAO_CTE;
	let atualizado = false;
	let titulos = {};
	const motivo = `${r.cstat ? `(${r.cstat}) ` : ''}${r.motivo}`.trim();
	if (r.situacao === 'autorizada' && situacao !== 'A' && situacao !== 'C') {
		await gravarAutorizada(cab, { chave, protocolo: r.protocolo, digest: r.digest, ambiente, motivo });
		await guardarXml(config, cab, chave, opcoes);
		situacao = 'A'; atualizado = true;
	} else if (r.situacao === 'cancelada' && (situacao !== 'C' || texto(cab.CANCELADA) !== 'S')) {
		titulos = await cancelado.concluir(cab.ID_CTE, { protocolo: r.protocolo_cancelamento, motivo });
		situacao = 'C'; atualizado = true;
	} else if (r.situacao === 'denegada' && situacao !== 'D') {
		await gravarSituacao(cab, 'D', motivo, { chave_acesso: chave, protocolo: r.protocolo });
		situacao = 'D'; atualizado = true;
	} else if (r.situacao === 'nao_consta' && (situacao === 'T' || situacao === 'P') && !ehContingencia(cab)) {
		await liberar(cab, 'R', motivo || 'A SEFAZ não recebeu o CT-e.');
		situacao = 'R'; atualizado = true;
	}
	const textos = { autorizada: 'CT-e AUTORIZADO.', cancelada: 'CT-e CANCELADO.', denegada: 'CT-e DENEGADO.', nao_consta: 'A SEFAZ NÃO CONHECE esta chave (o CT-e não foi recebido).', pendente: 'CT-e SEM CONFIRMAÇÃO da SEFAZ até agora.' };
	return {
		situacao, situacao_sefaz: r.situacao, mensagem: textos[r.situacao] || `Situação do CT-e na SEFAZ: ${r.situacao}.`, atualizado,
		chave_acesso: chave, protocolo: r.protocolo || null, cstat: r.cstat || null, motivo: r.motivo || null, ambiente, ...titulos,
	};
}

// ------------------------------------------------------------------ DACTE

/**
 * DACTE em PDF. Como o btnImprimir do desktop: só série própria e configurada para impressão, e nunca CT-e não transmitido,
 * rejeitado ou em transmissão. Primeiro o do SysNF (GET /cte/<chave>/pdf); CT-e que o SysNF não tem (transmitido pelo desktop)
 * ou cancelado sai do XML guardado em xml_cte (POST /cte/dacte).
 */
async function dacte(id, { http, env } = {}) {
	const cab = await lerCabecalho(id);
	if (texto(cab.TIPO_IMPR) === 'N') throw new ErroDocumento(422, 'A série deste CT-e não está configurada para impressão.');
	if (texto(cab.ORIGEM_SERIE) === 'T') throw new ErroDocumento(422, 'Este CT-e não é de emissão própria.');
	if (cab.SITUACAO_CTE === 'N') throw new ErroDocumento(409, 'Não é possível imprimir um CT-e não transmitido.', { situacao: 'N' });
	if (['R', 'T'].includes(cab.SITUACAO_CTE)) throw new ErroDocumento(409, 'Não é possível imprimir um CT-e rejeitado ou aguardando autorização.', { situacao: cab.SITUACAO_CTE });
	if (!cab.CHAVE_CTE) throw new ErroDocumento(422, 'O CT-e não tem a chave de acesso gravada.');
	const config = await parametros.ler(cab.FILIAL);
	exigirConfiguracao(config, env);
	const cancelado = cab.SITUACAO_CTE === 'C' || texto(cab.CANCELADA) === 'S';
	const opcoes = { http, env: env || process.env };

	let r = null;
	if (!cancelado) {
		try { r = await requisitar(config, { caminho: `/api/v1/cte/${cab.CHAVE_CTE}/pdf`, binario: true, ...opcoes }); } catch (e) {
			if (e.status !== 404) throw traduzir(e);
		}
	}
	if (!r) {
		const [x] = await b.consultar(`SELECT XML_CTE FROM ${PRI()}.xml_cte WHERE LIG_ID_CTE = :c AND IFNULL(XML_CTE, '') <> '' ORDER BY ID DESC LIMIT 1`, { c: int(cab.ID_CTE) });
		const xml = x ? (Buffer.isBuffer(x.XML_CTE) ? x.XML_CTE.toString('utf8') : String(x.XML_CTE)) : '';
		if (!/<CTe|<cteProc/.test(xml)) throw new ErroDocumento(404, 'O XML deste CT-e não está guardado no MaestriaTech nem no SysNF: não é possível gerar o DACTE.');
		const empresa = await lerEmpresa(cab.FILIAL);
		const corpo = { empresa_cnpj: so(empresa.CNPJ), xml };
		if (cancelado) corpo.cancelado = { protocolo: int(cab.PROTOCOLO_CTE) ? String(cab.PROTOCOLO_CTE) : undefined };
		try { r = await requisitar(config, { metodo: 'POST', caminho: '/api/v1/cte/dacte', corpo, binario: true, ...opcoes }); } catch (e) { throw traduzir(e); }
	}
	if (!r.arquivo || !r.arquivo.buffer || String(r.arquivo.buffer.slice(0, 4)) !== '%PDF') throw new ErroDocumento(502, 'O SysNF não devolveu o DACTE em PDF.');
	return { buffer: r.arquivo.buffer, nome: `DACTE_${cab.CHAVE_CTE}.pdf`, tipo: 'application/pdf' };
}

/** A empresa do CT-e emite CT-e pelo SysNF (para a tela mostrar as ações ou o aviso). */
async function usaSysnf(filial) {
	try { return (await parametros.ler(filial)).emite('cte'); } catch (e) { return false; }
}

module.exports = {
	SITUACOES, previa, previaContingencia, emitir, consultar, dacte, usaSysnf,
	// internos expostos para teste
	carregarDados, conferirSituacaoParaEmitir, exigirConfiguracao, consultarNaSefaz,
	// usados por cte_eventos.js
	lerCabecalho, ambienteDoCte, xmlAscii, brasilia,
	// usado por cte_xml.js
	gravarXml,
};

const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar } = require('./cliente');
const { ErroDocumento, traduzir } = require('./erros');
const mdfe = require('./mdfe');
const { lerAutorizado } = require('./mdfe_xml');
const { LIMITES, limpo } = require('./cte_campos');

/*
 * Eventos do MDF-e pelo SysNF: encerrar, encerrar por XML e cancelar (desktop: NFe.ConfirmaMDFe, ConfirmaMDFeXML e
 * CancelarMDFe_ACBR). Valem também para o MDF-e transmitido pelo desktop: o SysNF recebe o protocolo e o XML guardados.
 *
 * Diferenças para o desktop:
 *   - o MDF-e só muda depois do aceite da SEFAZ (o desktop marcava E com qualquer retorno);
 *   - protocolo_mdfe continua o da autorização; o do evento fica no histórico e no XML do evento;
 *   - o ambiente é o do MDF-e, e não o do parâmetro da empresa;
 *   - o cancelamento grava a situação C e o XML do evento, além de CANCELADA; o encerramento por XML grava a situação E.
 *
 * Evento que a SEFAZ já tinha (de um envio anterior ou de outro sistema): valem os dados do evento registrado, não os da tela.
 * Quando o SysNF só diz que o MDF-e já está encerrado ou cancelado (409), a situação é acertada por "Consultar na SEFAZ".
 *
 * Envio sem resposta conclusiva não muda o MDF-e: repetir é seguro, porque o SysNF recupera na SEFAZ o evento já registrado.
 */
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const TEMPO = 90000;
const hojeEm = (agora) => mdfe.dataHora(agora.toISOString());
const dataReal = (d) => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const dataBr = (d) => d.split('-').reverse().join('/');

const ENCERRAR = { verbo: 'encerrado', nome: 'o encerramento', feito: 'MDF-e encerrado.', ja: 'O encerramento já estava registrado na SEFAZ', caminho: 'encerrar', sysnf: 'encerrada', situacao: 'E' };
const CANCELAR = { verbo: 'cancelado', nome: 'o cancelamento', feito: 'MDF-e cancelado.', ja: 'O cancelamento já estava registrado na SEFAZ', caminho: 'cancelar', sysnf: 'cancelada', situacao: 'C' }
const JA_FINALIZADO = { ja_encerrado: ENCERRAR, ja_cancelado: CANCELAR };;

// ------------------------------------------------------------------ leitura

async function municipioPorCodigo(ibge) {
	const [m] = /^\d{7}$/.test(texto(ibge)) ? await b.consultar(`SELECT TRIM(M.NOME) AS nome, E.SIGLA AS uf FROM ${PUB()}.municipios M JOIN ${PUB()}.estados E ON E.CODIGO = M.UF
		WHERE M.CODIGO_IBGE = :c LIMIT 1`, { c: texto(ibge) }) : [];
	return m ? { codigo: Number(ibge), nome: texto(m.nome), uf: texto(m.uf) } : null;
}

/** Data de hoje e a cidade de descarregamento (null quando não está no cadastro de municípios). */
async function sugerir(ibge, uf, agora) {
	const m = await municipioPorCodigo(ibge);
	return { data: hojeEm(agora).data, uf: m ? m.uf : texto(uf), municipio: m ? m.codigo : null, municipio_nome: m ? m.nome : '' };
}

function impedimentoDaSituacao(cab, evento) {
	const s = cab.situacao;
	if (s === 'C') return 'O MDF-e já está cancelado.';
	if (s === 'E') return evento === CANCELAR ? 'O MDF-e está encerrado: não pode mais ser cancelado.' : 'O MDF-e já está encerrado.';
	if (s !== 'A') return `O MDF-e está ${mdfe.SITUACOES[s] || s}: só o autorizado pela SEFAZ pode ser ${evento.verbo}.${['T', 'P'].includes(s) ? ' Use "Consultar na SEFAZ".' : ''}`;
	return cab.chave ? '' : 'O MDF-e não tem a chave de acesso gravada.';
}

const impedir = (impedimentos) => {
	if (impedimentos.length) throw new ErroDocumento(409, impedimentos[0], { erros: impedimentos });
};

async function configurar(filial, env, impedimentos) {
	const config = await parametros.ler(filial);
	try { mdfe.exigirConfiguracao(config, env); } catch (e) { impedimentos.push(e.message); }
	return config;
}

/**
 * MDF-e do SAX, o que impede o evento e o que o SysNF precisa para o que ele não emitiu (protocolo, XML e ambiente).
 * O XML guardado vale mais que as colunas: nos antigos, o desktop pôs o protocolo do evento no lugar do da autorização.
 * `enviado`: XML conferido do "Encerrar por XML", para quando não há o XML guardado.
 */
async function carregar(id, evento, env, enviado = null) {
	const cab = await mdfe.lerCabecalho(id);
	const impedimentos = [];
	const config = await configurar(cab.filial, env, impedimentos);
	const situacao = impedimentoDaSituacao(cab, evento);
	if (situacao) impedimentos.push(situacao);
	const { autorizado } = await mdfe.lerXml(cab.codigo);
	const doMdfe = cab.chave && autorizado.includes(`Id="MDFe${cab.chave}"`) ? autorizado : '';
	const xml = doMdfe && mdfe.protocoloDoXml(doMdfe) ? doMdfe : (enviado && enviado.xml) || doMdfe;
	const tpAmb = (/<tpAmb>([12])<\/tpAmb>/.exec(xml) || [])[1];
	const dados = { ambiente: tpAmb ? { 1: 'producao', 2: 'homologacao' }[tpAmb] : await mdfe.ambienteDoMdfe(cab) };
	const protocolo = mdfe.protocoloDoXml(xml) || cab.protocolo;
	if (protocolo) dados.protocolo = protocolo;
	if (xml) dados.xml = xml;
	return { id: cab.codigo, cab, chave: cab.chave, config, impedimentos, dados, emissao: enviado ? enviado.emissao : texto(cab.data_emissao) };
}

const identificacao = (d) => ({ numero: int(d.cab.numero_mdfe), serie: String(int(d.cab.serie)), ambiente: d.dados.ambiente, chave: d.chave });

// ------------------------------------------------------------------ envio

/** Erro do envio, com a mensagem para o usuário. */
function erroDoEvento(e, evento) {
	const corpo = e.corpo || {};
	const codigo = e.codigo || corpo.codigo;
	if (codigo === 'assinatura_invalida') return new ErroDocumento(502, 'O SysNF não conseguiu assinar o evento (certificado do emitente). Nada foi enviado.', { codigo });
	if (codigo === 'banco_indisponivel') return new ErroDocumento(503, 'O SysNF está sem o banco de dados. Nada foi enviado: tente de novo mais tarde.', { codigo });
	if (codigo === 'leiaute_indisponivel') return new ErroDocumento(503, 'O SysNF está sem os arquivos de leiaute do MDF-e. Nada foi enviado: avise o suporte.', { codigo });
	if (codigo === 'evento_pendente' || e.rede || Number(e.status) >= 500) return pendente(evento);
	// Sem cStat, a conexão com a SEFAZ nem abriu
	if (codigo === 'evento_recusado' && !texto(corpo.cStat)) return new ErroDocumento(503, `Não foi possível conectar à SEFAZ e nada foi enviado: ${corpo.erro || e.message}`, { codigo: 'sefaz_sem_conexao' });
	if (codigo === 'evento_recusado') return new ErroDocumento(422, `A SEFAZ recusou ${evento.nome}: ${corpo.erro || corpo.xMotivo || e.message}`, { codigo, cstat: corpo.cStat || null });
	if (codigo === 'tipo_nao_habilitado') return new ErroDocumento(409, 'O emitente não está habilitado para MDF-e no SysNF. Em Empresas > Parâmetros da empresa > SysNF, marque MDF-e e grave de novo o cadastro do emitente.', { codigo });
	if (codigo === 'emitente_nao_cadastrado') return new ErroDocumento(409, 'O emitente deste MDF-e não está cadastrado no SysNF (Empresas > Parâmetros da empresa > SysNF).', { codigo });
	if (codigo === 'nao_encontrado' || codigo === 'sem_protocolo') return new ErroDocumento(422, 'O MDF-e não tem o protocolo de autorização gravado. Use "Consultar na SEFAZ" antes.', { codigo });
	return traduzir(e);
}
const pendente = (evento) => new ErroDocumento(504, `A SEFAZ não respondeu de forma conclusiva: ${evento.nome} pode ter sido registrado. Espere um pouco e envie de novo; se já estiver registrado, o MaestriaTech recupera o registro.`, { codigo: 'evento_pendente' });

/**
 * O SysNF respondeu que o MDF-e já está encerrado ou cancelado na SEFAZ. O que está no SAX é acertado pela mesma rotina de
 * "Consultar na SEFAZ". Se o que há lá é o evento pedido, devolve o registro (`jaGravado`); se é o outro, 409 com a explicação.
 */
async function jaFinalizado(d, evento, e, opcoes) {
	const registrado = JA_FINALIZADO[e.codigo];
	const corpo = e.corpo || {};
	const recusar = (complemento, extra = {}) => { throw new ErroDocumento(409, `O MDF-e já está ${registrado.verbo} na SEFAZ.${complemento}`, { codigo: e.codigo, ...extra }); };
	if (!d.id) return registrado === evento ? { ...corpo, recuperado: true } : recusar('');
	let r = null;
	try { r = await mdfe.consultar(d.id, opcoes); } catch (e2) { console.error('MDF-e: a consulta depois do evento já registrado falhou:', e2.message); }
	if (!r || r.situacao !== registrado.situacao) return recusar(' Não foi possível atualizar o MaestriaTech agora: use "Consultar na SEFAZ" mais tarde.');
	if (registrado === CANCELAR) await completarXmlCancelamento(d, opcoes);
	if (registrado !== evento) return recusar(' A situação no MaestriaTech foi atualizada pela consulta na SEFAZ.', { situacao: r.situacao, atualizado: true });
	return { ...corpo, recuperado: true, jaGravado: true };
}

/** O XML do cancelamento que a consulta não trouxe vem do SysNF. Falha não desfaz nada. */
async function completarXmlCancelamento(d, { http, env }) {
	try {
		if ((await mdfe.lerXml(d.id)).cancelamento) return;
		const r = await requisitar(d.config, { caminho: `/api/v1/mdfe/${d.chave}/xml?tipo=cancelamento`, binario: true, http, env: env || process.env });
		if (r.arquivo && r.arquivo.buffer) await mdfe.gravarXmlCancelamento(d.id, r.arquivo.buffer.toString('utf8'));
	} catch (e) { console.error('MDF-e: XML do cancelamento não foi guardado:', e.message); }
}

/** Envia o evento. Devolve a resposta do SysNF só quando a SEFAZ registrou (agora ou antes: `recuperado`). */
async function enviar(d, evento, corpo, { http, env, agora }) {
	let r;
	try {
		r = (await requisitar(d.config, {
			metodo: 'POST', caminho: `/api/v1/mdfe/${d.chave}/${evento.caminho}`, corpo: { ...corpo, ...d.dados }, tempoLimiteMs: TEMPO, http, env: env || process.env,
		})).dados;
	} catch (e) {
		if (JA_FINALIZADO[e.codigo]) return jaFinalizado(d, evento, e, { http, env, agora });
		throw erroDoEvento(e, evento);
	}
	// 200 sem dizer que o evento foi registrado não é aceite
	if (texto(r.situacao).toLowerCase() !== evento.sysnf) throw pendente(evento);
	return r;
}

const motivoDe = (r, evento) => {
	const mensagem = texto(r.mensagem) || (r.recuperado ? `${evento === ENCERRAR ? 'Encerramento' : 'Cancelamento'} já registrado na SEFAZ` : evento.feito);
	const cstat = texto(r.cStat);
	return `${cstat && !mensagem.startsWith(`(${cstat})`) ? `(${cstat}) ` : ''}${mensagem}`;
};

/** Trava a linha e confere a situação de novo: outra tela, a consulta na SEFAZ ou o desktop podem ter mudado o MDF-e. */
async function gravarEvento(id, evento, t, valores) {
	const [m] = await b.consultar(`SELECT situacao_mdfe, CANCELADA FROM ${PRI()}.cad_mdfe WHERE codigo = :c FOR UPDATE`, { c: int(id) }, t);
	const s = m ? (texto(m.CANCELADA) === 'S' ? 'C' : texto(m.situacao_mdfe)) : '';
	if (s !== 'A' && s !== evento.situacao) throw new Error(`a situação do MDF-e mudou para ${s || 'inexistente'} durante o envio`);
	// Já gravado por outra tela ou pela consulta na SEFAZ: a data de lá é a do registro
	if (s === 'E') return;
	await mdfe.atualizar(id, { ...valores, situacao_mdfe: evento.situacao }, t);
}

async function concluir(evento, protocolo, rotina) {
	try { await b.emTransacao(null, rotina); } catch (e) {
		console.error(`MDF-e ${evento.verbo} na SEFAZ, falha ao gravar:`, e.message);
		throw new ErroDocumento(500, `O MDF-e foi ${evento.verbo} na SEFAZ${protocolo ? ` (protocolo ${protocolo})` : ''}, mas não foi possível gravar no MaestriaTech. Use "Consultar na SEFAZ" para completar.`, { codigo: 'nao_gravado' });
	}
}

/** Resposta para a tela. */
const resposta = (r, evento, noSax = true) => ({
	success: true, message: r.recuperado ? `${evento.ja}${noSax ? ' e foi gravado no MaestriaTech' : ''}.` : evento.feito, situacao: evento.situacao, protocolo_evento: so(r.protocolo) || null, data_registro: texto(r.data_registro) || null,
	...(r.simulado ? { simulado: true } : {}), ...(r.aviso ? { aviso: texto(r.aviso) } : {}), ...(r.recuperado ? { recuperado: true } : {}),
});

// ------------------------------------------------------------------ encerramento

/** Data e cidade confirmadas pelo usuário: devolve { data, municipio } ou 422 com todos os problemas. */
async function conferirEncerramento({ data, municipio } = {}, emissao, agora) {
	const erros = [];
	const dia = texto(data);
	const hoje = hojeEm(agora).data;
	if (!dataReal(dia)) erros.push('Informe a data do encerramento.');
	else if (dia > hoje) erros.push('A data do encerramento não pode ser depois de hoje.');
	else if (dataReal(emissao) && dia < emissao) erros.push(`A data do encerramento não pode ser antes da emissão do MDF-e (${dataBr(emissao)}).`);
	const cidade = await municipioPorCodigo(municipio);
	if (!cidade) erros.push(texto(municipio) ? 'A cidade do encerramento não foi encontrada.' : 'Informe a cidade do encerramento.');
	if (erros.length) throw new ErroDocumento(422, erros.join(' '), { erros });
	return { data: dia, municipio: cidade };
}

/** Envia o encerramento e, se o MDF-e está no SAX (d.id), grava. Devolve { resposta, log }. */
async function executarEncerramento(d, dados, { http, env, agora }) {
	impedir(d.impedimentos);
	const { data, municipio } = await conferirEncerramento(dados, d.emissao, agora);
	const r = await enviar(d, ENCERRAR, { data_encerramento: data, codigo_municipio: String(municipio.codigo) }, { http, env, agora });
	// Vale o evento registrado: no recuperado de um envio anterior, a data e a cidade podem não ser as de agora
	let gravada = dataReal(texto(r.data_encerramento)) ? texto(r.data_encerramento) : r.jaGravado || (r.recuperado && !d.id) ? '' : data;
	const registrada = so(r.codigo_municipio);
	let cidade = registrada && registrada !== String(municipio.codigo) ? await municipioPorCodigo(registrada) : municipio;
	if (!registrada && !gravada) cidade = null;
	if (r.jaGravado) gravada = texto((await mdfe.lerCabecalho(d.id)).data_encerramento);
	const quando = mdfe.dataHora(r.data_registro) || hojeEm(agora);
	const protocolo = so(r.protocolo);
	if (d.id && !r.jaGravado) {
		await concluir(ENCERRAR, protocolo, (t) => gravarEvento(d.id, ENCERRAR, t, { data_encerramento: gravada, hora_encerramento: quando.hora, ult_motivo_mdfe: motivoDe(r, ENCERRAR).slice(0, 255) }));
	}
	return { resposta: resposta(r, ENCERRAR, Boolean(d.id)), log: { protocolo, data: gravada, cidade: cidade ? `${cidade.nome}/${cidade.uf}` : registrada, ambiente: d.dados.ambiente, chave: d.chave } };
}

/** Prévia do encerramento: o que impede e a data e a cidade sugeridas. */
async function previaEncerramento(id, { env, agora = new Date() } = {}) {
	const d = await carregar(id, ENCERRAR, env);
	return {
		pode: !d.impedimentos.length, impedimentos: d.impedimentos, ...identificacao(d), data_emissao: dataReal(d.emissao) ? d.emissao : '',
		sugestao: await sugerir(d.cab.municipio_descarregamento, d.cab.uf_descarregamento, agora),
	};
}

/** Encerra o MDF-e do SAX: { data: 'AAAA-MM-DD', municipio: código IBGE }. */
async function encerrar(id, dados = {}, { http, env, agora = new Date() } = {}) {
	return executarEncerramento(await carregar(id, ENCERRAR, env), dados, { http, env, agora });
}

// ------------------------------------------------------------------ encerramento por XML

const NAO_LIBERADA = 'O MDF-e do arquivo não é de uma empresa liberada para você.';

/**
 * Lê o arquivo e acha a empresa (CNPJ da chave) e o MDF-e no SAX, se houver. Empresa que não existe, não liberada, ou MDF-e
 * gravado em empresa não liberada dão a mesma resposta (404), sem dizer qual é o caso.
 */
async function carregarDoXml(arquivo, { filialLiberada, env }) {
	const x = lerAutorizado(arquivo);
	const emitido = mdfe.dataHora(x.emitido_em);
	const enviado = { ...x, emissao: emitido ? emitido.data : '' };
	const liberadas = async (linhas) => {
		const lista = [];
		for (const l of linhas) if (await filialLiberada(l.filial)) lista.push(l);
		return lista;
	};
	const [empresa] = await liberadas(await b.consultar(`SELECT FILIAL AS filial, COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL), '') AS nome FROM ${PRI()}.empresas
		WHERE REPLACE(REPLACE(REPLACE(TRIM(CNPJ), '.', ''), '/', ''), '-', '') = :cnpj ORDER BY SITUACAO = 'A' DESC, FILIAL`, { cnpj: x.cnpj }));
	const noSax = await b.consultar(`SELECT codigo, filial FROM ${PRI()}.cad_mdfe WHERE chave_mdfe = :chave AND codigo <> 0 ORDER BY codigo DESC`, { chave: x.chave });
	const [registro] = await liberadas(noSax);
	if (!empresa || (noSax.length && !registro)) throw new ErroDocumento(404, NAO_LIBERADA, { codigo: 'empresa_nao_liberada' });
	if (registro) return { ...(await carregar(registro.codigo, ENCERRAR, env, enviado)), enviado, empresa };
	const impedimentos = [];
	const config = await configurar(empresa.filial, env, impedimentos);
	return { id: null, cab: null, chave: x.chave, config, impedimentos, dados: { ambiente: x.ambiente, protocolo: x.protocolo, xml: x.xml }, emissao: enviado.emissao, enviado, empresa };
}

/** Prévia do encerramento por XML. `id`: código no SAX (sem codificar) ou null. */
async function previaXml(arquivo, { filialLiberada, env, agora = new Date() } = {}) {
	const d = await carregarDoXml(arquivo, { filialLiberada, env });
	const { enviado: x } = d;
	const sugestao = await sugerir(x.municipio, x.uf_fim, agora);
	return {
		pode: !d.impedimentos.length, impedimentos: d.impedimentos, chave: x.chave, numero: x.numero, serie: x.serie, ambiente: d.dados.ambiente, protocolo: x.protocolo, data_emissao: x.emissao,
		filial: int(d.empresa.filial), empresa_nome: texto(d.empresa.nome), id: d.id, sugestao,
	};
}

/** Encerra pelo XML: { xml, data, municipio }. Devolve também { id, numero, serie } para a auditoria. */
async function encerrarXml({ xml, data, municipio } = {}, { filialLiberada, http, env, agora = new Date() } = {}) {
	const d = await carregarDoXml(xml, { filialLiberada, env });
	try {
		const r = await executarEncerramento(d, { data, municipio }, { http, env, agora });
		return { ...r, id: d.id, numero: d.enviado.numero, serie: d.enviado.serie };
	} catch (e) { throw Object.assign(e, { chave_acesso: d.chave, registro_id: d.id }); }
}

// ------------------------------------------------------------------ cancelamento

/** Prévia do cancelamento: o que impede. */
async function previaCancelamento(id, { env } = {}) {
	const d = await carregar(id, CANCELAR, env);
	return { pode: !d.impedimentos.length, impedimentos: d.impedimentos, ...identificacao(d) };
}

/** Cancela o MDF-e na SEFAZ: { justificativa } de 15 a 255 caracteres. */
async function cancelar(id, dados = {}, { http, env, agora = new Date() } = {}) {
	const justificativa = limpo((dados || {}).justificativa);
	const { minimo, maximo } = LIMITES.justificativa;
	if (justificativa.length < minimo || justificativa.length > maximo) {
		throw new ErroDocumento(422, `A justificativa deve ter de ${minimo} a ${maximo} caracteres (tem ${justificativa.length}).`);
	}
	const d = await carregar(id, CANCELAR, env);
	impedir(d.impedimentos);
	const r = await enviar(d, CANCELAR, { justificativa }, { http, env, agora });
	const protocolo = so(r.protocolo);
	if (!r.jaGravado) await concluir(CANCELAR, protocolo, async (t) => {
		await gravarEvento(d.id, CANCELAR, t, { cancelada: 'S', ult_motivo_mdfe: motivoDe(r, CANCELAR).slice(0, 255) });
		await mdfe.gravarXmlCancelamento(d.id, texto(r.xml), t);
	});
	return { resposta: resposta(r, CANCELAR), log: { protocolo, justificativa: (r.recuperado && texto(r.justificativa)) || justificativa, ambiente: d.dados.ambiente, chave: d.chave } };
}

module.exports = { previaEncerramento, encerrar, previaXml, encerrarXml, previaCancelamento, cancelar };

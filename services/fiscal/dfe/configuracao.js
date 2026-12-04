const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const certificado = require('./certificado');
const cofre = require('./cofre');
const { UFS, PRAZOS, ROTULOS_AMBIENTE } = require('./constantes');

/*
 * Configuração por empresa (${DB_PREFIX}_principal.dfe_configuracao, uma linha por FILIAL) + o NSU que continua nas
 * tabelas do desktop (param_nfe.ULTIMO_NSU_NFE/MAX_NSU_NFE/DATA_ULTIMA_CONSULTA_NSU_NFE/DATA_BLOQUEIO_NSU_NFE e
 * param_cte.ULTIMO_NSU_CTE), para a volta ao desktop continuar de onde a web parou.
 *
 *   PROCESSADO_POR  DESKTOP (padrão, inclusive sem linha ou sem a tabela) ou WEB. Nunca os dois: com WEB o desktop pula a
 *                   empresa (ajuste do desktop), e a web só consulta/manifesta empresas WEB.
 *   Empresa com a Qive ativa (integracao_qive.ATIVO = 'S') não pode passar para WEB (decisão 5: a Qive também consome a
 *   Distribuição DF-e com o certificado do cliente; duas consumidoras no mesmo CNPJ geram o bloqueio 656).
 *   O certificado A1 fica cifrado (cofre.js); a tela recebe só titular, CNPJ, emissor, validade e "possui senha".
 */

class ErroConfiguracao extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const PRI = () => bancoEmpresa.banco('principal');
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const semTabela = (e, tabela) => new RegExp(tabela).test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && e.message));
const dataOuNull = (v) => {
	if (!v) return null;
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
	const t = String(v);
	if (t.startsWith('0000')) return null;
	const d = new Date(t.replace(' ', 'T'));
	return Number.isNaN(d.getTime()) ? null : d;
};
const paraBanco = (d) => {
	if (!d) return null;
	const x = d instanceof Date ? d : new Date(d);
	const p = (n) => String(n).padStart(2, '0');
	return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())} ${p(x.getHours())}:${p(x.getMinutes())}:${p(x.getSeconds())}`;
};

/** A empresa tem a Qive ativa? (false quando o banco nem tem a tabela) */
async function qiveAtiva(filial) {
	try {
		const [l] = await b.consultar(`SELECT 1 AS ok FROM ${PRI()}.integracao_qive WHERE EMPRESA_ID = :f AND ATIVO = 'S' LIMIT 1`, { f: Number(filial) });
		return !!l;
	} catch (e) {
		if (semTabela(e, 'integracao_qive')) return false;
		throw e;
	}
}

/** O banco já recebeu o script (dfe_configuracao existe)? Guardado por empresa. */
const estrutura = bancoEmpresa.porEmpresa(() => ({ ok: null }));
async function bancoAtualizado() {
	const e = estrutura();
	if (e.ok === null) {
		const [l] = await b.consultar(`SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :s AND TABLE_NAME IN ('dfe_configuracao', 'dfe_documento_xml')`, { s: `${bancoEmpresa.prefixo()}_principal` });
		e.ok = Number(l.n) === 2;
	}
	return e.ok;
}
const SEM_SCRIPT = 'O banco desta empresa ainda não recebeu a atualização dos documentos fiscais recebidos (script_manifesto_destinatario). Fale com o suporte da Xkey.';

/** Monta a configuração (com os segredos cifrados — uso interno). */
function montar(l) {
	const filial = Number(l.FILIAL_EMPRESA);
	const uf = String(l.ESTADO || '').trim().toUpperCase();
	return {
		filial,
		existe: !!l.ID,
		nome: String(l.NOME_REDUZ || '').trim(),
		cnpj: soDigitos(l.CNPJ),
		uf,
		cUF: UFS[uf] || 0,
		processadoPor: l.PROCESSADO_POR === 'WEB' ? 'WEB' : 'DESKTOP',
		ambiente: Number(l.AMBIENTE_WEB) === 1 ? 1 : 2,
		agendado: l.AGENDADO === 'S',
		consultarCte: l.CONSULTAR_CTE !== 'N',
		prazosReduzidos: l.PRAZOS_REDUZIDOS === 'S',
		prazoConclusivaDias: l.PRAZO_CONCLUSIVA_DIAS ? Number(l.PRAZO_CONCLUSIVA_DIAS) : null,
		certificado: l.CERTIFICADO_PFX ? {
			titular: l.CERTIFICADO_TITULAR || '', cnpj: l.CERTIFICADO_CNPJ || '', emissor: l.CERTIFICADO_EMISSOR || '', serie: l.CERTIFICADO_SERIE || '',
			validoDe: dataOuNull(l.CERTIFICADO_VALIDO_DE), validade: dataOuNull(l.CERTIFICADO_VALIDADE), enviadoEm: dataOuNull(l.CERTIFICADO_ENVIADO_EM),
			enviadoPor: Number(l.CERTIFICADO_ENVIADO_POR) || null, possuiSenha: !!l.CERTIFICADO_SENHA,
		} : null,
		cifrado: { pfx: l.CERTIFICADO_PFX || null, senha: l.CERTIFICADO_SENHA || null },
		avisoVencimento: l.AVISO_VENCIMENTO || '',
		nfe: {
			ultNsu: String(l.ULTIMO_NSU_NFE || '0'), maxNsu: String(l.MAX_NSU_NFE || '0'), ultimaConsulta: dataOuNull(l.DATA_ULTIMA_CONSULTA_NSU_NFE),
			bloqueio: dataOuNull(l.DATA_BLOQUEIO_NSU_NFE), proxima: dataOuNull(l.PROXIMA_CONSULTA_NFE), ultimoRetorno: l.ULTIMO_RETORNO_NFE || '',
			temParametro: l.PARAM_NFE !== null && l.PARAM_NFE !== undefined,
		},
		cte: {
			ultNsu: String(l.ULTIMO_NSU_CTE || '0'), maxNsu: String(l.MAX_NSU_CTE || '0'), ultimaConsulta: dataOuNull(l.DATA_ULTIMA_CONSULTA_CTE),
			bloqueio: dataOuNull(l.DATA_BLOQUEIO_CTE), proxima: dataOuNull(l.PROXIMA_CONSULTA_CTE), ultimoRetorno: l.ULTIMO_RETORNO_CTE || '',
			temParametro: l.PARAM_CTE !== null && l.PARAM_CTE !== undefined,
		},
		consultandoAte: dataOuNull(l.CONSULTANDO_ATE),
		alteradoEm: dataOuNull(l.DATA_ALTERACAO_WEB),
		qiveAtiva: !!l.QIVE_ATIVA,
	};
}

const SELECT = () => `SELECT e.FILIAL AS FILIAL_EMPRESA, e.NOME_REDUZ, e.CNPJ, e.ESTADO, c.*,
		pn.FILIAL AS PARAM_NFE, pn.ULTIMO_NSU_NFE, pn.MAX_NSU_NFE, pn.DATA_ULTIMA_CONSULTA_NSU_NFE, pn.DATA_BLOQUEIO_NSU_NFE,
		pc.FILIAL AS PARAM_CTE, pc.ULTIMO_NSU_CTE,
		QIVE_ATIVA
	FROM ${PRI()}.empresas e
	LEFT JOIN ${PRI()}.dfe_configuracao c ON c.FILIAL = e.FILIAL
	LEFT JOIN ${PRI()}.param_nfe pn ON pn.FILIAL = e.FILIAL
	LEFT JOIN ${PRI()}.param_cte pc ON pc.FILIAL = e.FILIAL`;

async function selectQive() {
	try {
		await b.consultar(`SELECT 1 FROM ${PRI()}.integracao_qive LIMIT 0`);
		return `(SELECT COUNT(*) FROM ${PRI()}.integracao_qive q WHERE q.EMPRESA_ID = e.FILIAL AND q.ATIVO = 'S')`;
	} catch (e) {
		return '0';
	}
}

/** Configuração de uma empresa (null se a empresa não existe). */
async function ler(filial, t = null) {
	if (!await bancoAtualizado()) throw new ErroConfiguracao(409, SEM_SCRIPT, { semScript: true });
	const qive = await selectQive();
	const [l] = await b.consultar(`${SELECT().replace('QIVE_ATIVA', `${qive} AS QIVE_ATIVA`)} WHERE e.FILIAL = :f`, { f: Number(filial) || 0 }, t);
	return l ? montar(l) : null;
}

/** Todas as empresas (filtradas pela lista de filiais liberadas, null = todas). */
async function listar(filiais = null) {
	if (!await bancoAtualizado()) throw new ErroConfiguracao(409, SEM_SCRIPT, { semScript: true });
	const qive = await selectQive();
	const filtro = Array.isArray(filiais) ? (filiais.length ? `WHERE e.FILIAL IN (${filiais.map(Number).join(',')})` : 'WHERE 1 = 0') : '';
	const linhas = await b.consultar(`${SELECT().replace('QIVE_ATIVA', `${qive} AS QIVE_ATIVA`)} ${filtro} ORDER BY e.FILIAL`);
	return linhas.map(montar);
}

/** Empresas processadas pela web com o agendamento ligado (rotina automática). */
async function empresasAgendadas() {
	if (!await bancoAtualizado()) return [];
	return (await listar()).filter((c) => c.processadoPor === 'WEB' && c.agendado && c.certificado && !c.qiveAtiva);
}

const iso = (d) => (d ? paraBanco(d) : null);

/** Para a tela (nunca o certificado, a senha ou a chave). */
function paraTela(c, agora = new Date()) {
	const cert = c.certificado;
	return {
		filial: c.filial, nome: c.nome, cnpj: c.cnpj, uf: c.uf, processado_por: c.processadoPor, ambiente: c.ambiente, ambiente_rotulo: ROTULOS_AMBIENTE[c.ambiente],
		agendado: c.agendado, consultar_cte: c.consultarCte, prazos_reduzidos: c.prazosReduzidos, prazo_conclusiva_dias: c.prazoConclusivaDias,
		qive_ativa: c.qiveAtiva, configurada: c.existe,
		certificado: cert ? {
			titular: cert.titular, cnpj: cert.cnpj, emissor: cert.emissor, serie: cert.serie, valido_de: iso(cert.validoDe), validade: iso(cert.validade),
			enviado_em: iso(cert.enviadoEm), possui_senha: cert.possuiSenha, dias_para_vencer: certificado.diasParaVencer(cert.validade, agora),
			vencido: !!(cert.validade && cert.validade < agora),
		} : null,
		nfe: { ult_nsu: c.nfe.ultNsu, max_nsu: c.nfe.maxNsu, ultima_consulta: iso(c.nfe.ultimaConsulta), bloqueio: iso(c.nfe.bloqueio), proxima: iso(c.nfe.proxima), ultimo_retorno: c.nfe.ultimoRetorno },
		cte: { ult_nsu: c.cte.ultNsu, max_nsu: c.cte.maxNsu, ultima_consulta: iso(c.cte.ultimaConsulta), bloqueio: iso(c.cte.bloqueio), proxima: iso(c.cte.proxima), ultimo_retorno: c.cte.ultimoRetorno },
		motivos_desktop: motivosDesktop(c, agora),
		alterado_em: iso(c.alteradoEm),
	};
}

/** Por que a empresa não pode (ou não está) processada pela web. [] = pode. */
function motivosDesktop(c, agora = new Date()) {
	const m = [];
	if (c.qiveAtiva) m.push('A empresa tem a integração Qive ativa: a Qive já busca os documentos na SEFAZ com o certificado da empresa, e duas buscas no mesmo CNPJ fazem a SEFAZ bloquear as consultas (656). Fica no desktop/Qive até a Qive confirmar como consome.');
	if (!c.certificado) m.push('Envie o certificado digital A1 (.pfx) da empresa. Certificado A3 (cartão ou token) não funciona no servidor: a empresa continua no MaestriaTech desktop.');
	else if (c.certificado.validade && c.certificado.validade < agora) m.push('O certificado digital está vencido.');
	if (!c.cnpj) m.push('A empresa não tem CNPJ no cadastro.');
	if (!c.cUF) m.push('A empresa não tem a UF no cadastro (a SEFAZ pede a UF do interessado).');
	return m;
}

/** Abre o certificado da empresa (chave e certificado em PEM). Guardado em memória por 10 minutos. */
const abertos = bancoEmpresa.porEmpresa(() => new Map());
function certificadoAberto(c, { env = process.env, agora = Date.now() } = {}) {
	if (!c.certificado || !c.cifrado.pfx) throw new ErroConfiguracao(422, 'A empresa ainda não tem o certificado digital enviado.');
	const chave = `${c.filial}:${c.certificado.serie}:${c.cifrado.pfx.length}`;
	const mapa = abertos();
	const guardado = mapa.get(chave);
	if (guardado && guardado.ate > agora) return guardado.valor;
	let aberto;
	try {
		const { pfx, senha } = cofre.decifrar(c.filial, c.cifrado.pfx, c.cifrado.senha, env);
		aberto = certificado.abrir(pfx, senha);
	} catch (e) {
		throw new ErroConfiguracao(422, e.message);
	}
	mapa.set(chave, { valor: aberto, ate: agora + 600000 });
	return aberto;
}

async function garantirLinha(filial, t) {
	await b.executar(`INSERT IGNORE INTO ${PRI()}.dfe_configuracao (FILIAL) VALUES (:f)`, { f: Number(filial) }, t);
}

/**
 * Grava a configuração. dados: { processado_por, ambiente, agendado, consultar_cte, prazos_reduzidos, prazo_conclusiva_dias }.
 * Devolve { antes, depois } (paraTela). 422 com a lista dos problemas.
 */
async function gravar(filial, dados, usuario) {
	const antes = await ler(filial);
	if (!antes) throw new ErroConfiguracao(404, 'Empresa não encontrada.');
	const problemas = [];
	const sn = (v, atual) => (v === undefined ? atual : v === true || v === 'S' || v === 1 || v === '1');
	const processadoPor = dados.processado_por === undefined ? antes.processadoPor : String(dados.processado_por).toUpperCase();
	if (!['DESKTOP', 'WEB'].includes(processadoPor)) problemas.push('Escolha quem processa: MaestriaTech desktop ou MaestriaTech.');
	const ambiente = dados.ambiente === undefined ? antes.ambiente : Number(dados.ambiente);
	if (![1, 2].includes(ambiente)) problemas.push('Escolha o ambiente: produção ou homologação.');
	const agendado = sn(dados.agendado, antes.agendado);
	const consultarCte = sn(dados.consultar_cte, antes.consultarCte);
	const reduzidos = sn(dados.prazos_reduzidos, antes.prazosReduzidos);
	let prazo = dados.prazo_conclusiva_dias === undefined ? antes.prazoConclusivaDias : (dados.prazo_conclusiva_dias === '' || dados.prazo_conclusiva_dias === null ? null : Number(dados.prazo_conclusiva_dias));
	if (reduzidos) {
		if (!Number.isInteger(prazo) || prazo < PRAZOS.reduzidaMin || prazo > PRAZOS.reduzidaMax) problemas.push(`Informe o prazo da manifestação conclusiva entre ${PRAZOS.reduzidaMin} e ${PRAZOS.reduzidaMax} dias (empresa obrigada à manifestação).`);
	} else prazo = null;
	if (processadoPor === 'WEB' && antes.processadoPor !== 'WEB') problemas.push(...motivosDesktop(antes));
	else if (processadoPor === 'WEB' && antes.qiveAtiva) problemas.push(motivosDesktop(antes)[0]);
	if (problemas.length) throw new ErroConfiguracao(422, problemas.length === 1 ? problemas[0] : 'Confira a configuração dos documentos fiscais recebidos.', { erros: problemas });
	await b.emTransacao(null, async (t) => {
		await garantirLinha(filial, t);
		await b.executar(`UPDATE ${PRI()}.dfe_configuracao SET PROCESSADO_POR = :p, AMBIENTE_WEB = :a, AGENDADO = :ag, CONSULTAR_CTE = :ct, PRAZOS_REDUZIDOS = :r,
			PRAZO_CONCLUSIVA_DIAS = :pr, DATA_ALTERACAO_WEB = NOW(), ALTERADO_POR = :u WHERE FILIAL = :f`, {
			p: processadoPor, a: ambiente, ag: agendado ? 'S' : 'N', ct: consultarCte ? 'S' : 'N', r: reduzidos ? 'S' : 'N', pr: prazo, u: Number(usuario) || null, f: Number(filial),
		}, t);
	});
	return { antes: paraTela(antes), depois: paraTela(await ler(filial)) };
}

/** Recebe o .pfx e a senha: confere (senha, validade, CNPJ da empresa), cifra e grava. Devolve { antes, depois }. */
async function gravarCertificado(filial, pfx, senha, usuario, { env = process.env, agora = new Date() } = {}) {
	const antes = await ler(filial);
	if (!antes) throw new ErroConfiguracao(404, 'Empresa não encontrada.');
	let info;
	try {
		info = certificado.abrir(pfx, senha);
	} catch (e) {
		throw new ErroConfiguracao(422, e.message, { erros: [e.message] });
	}
	const problemas = certificado.conferir(info, antes.cnpj, agora);
	if (problemas.length) throw new ErroConfiguracao(422, problemas[0], { erros: problemas });
	let cifrado;
	try { cifrado = cofre.cifrar(filial, pfx, senha, env); } catch (e) { throw new ErroConfiguracao(503, e.message); }
	await b.emTransacao(null, async (t) => {
		await garantirLinha(filial, t);
		await b.executar(`UPDATE ${PRI()}.dfe_configuracao SET CERTIFICADO_PFX = :pfx, CERTIFICADO_SENHA = :senha, CERTIFICADO_TITULAR = :tit, CERTIFICADO_CNPJ = :cnpj,
			CERTIFICADO_EMISSOR = :em, CERTIFICADO_SERIE = :serie, CERTIFICADO_VALIDO_DE = :de, CERTIFICADO_VALIDADE = :ate, CERTIFICADO_ENVIADO_EM = NOW(),
			CERTIFICADO_ENVIADO_POR = :u, AVISO_VENCIMENTO = NULL, DATA_ALTERACAO_WEB = NOW(), ALTERADO_POR = :u WHERE FILIAL = :f`, {
			pfx: cifrado.pfx, senha: cifrado.senha, tit: info.titular.slice(0, 255), cnpj: info.cnpj, em: info.emissor.slice(0, 255), serie: info.serie.slice(0, 64),
			de: paraBanco(info.validoDe), ate: paraBanco(info.validade), u: Number(usuario) || null, f: Number(filial),
		}, t);
	});
	abertos().clear();
	return { antes: paraTela(antes), depois: paraTela(await ler(filial)) };
}

/** Remove o certificado (só com a empresa no desktop). */
async function removerCertificado(filial, usuario) {
	const antes = await ler(filial);
	if (!antes) throw new ErroConfiguracao(404, 'Empresa não encontrada.');
	if (antes.processadoPor === 'WEB') throw new ErroConfiguracao(409, 'A empresa está sendo processada pelo MaestriaTech: volte-a para o MaestriaTech desktop antes de remover o certificado.');
	await b.executar(`UPDATE ${PRI()}.dfe_configuracao SET CERTIFICADO_PFX = NULL, CERTIFICADO_SENHA = NULL, CERTIFICADO_TITULAR = NULL, CERTIFICADO_CNPJ = NULL,
		CERTIFICADO_EMISSOR = NULL, CERTIFICADO_SERIE = NULL, CERTIFICADO_VALIDO_DE = NULL, CERTIFICADO_VALIDADE = NULL, AVISO_VENCIMENTO = NULL,
		DATA_ALTERACAO_WEB = NOW(), ALTERADO_POR = :u WHERE FILIAL = :f`, { u: Number(usuario) || null, f: Number(filial) });
	abertos().clear();
	return { antes: paraTela(antes), depois: paraTela(await ler(filial)) };
}

/**
 * Trava da consulta: uma por empresa de cada vez (UPDATE atômico; vence sozinha em 10 min se a API cair no meio) e uma
 * por CNPJ nesta instância. Devolve true quando conseguiu.
 */
const emAndamento = new Set();
async function travar(c) {
	const chave = `${bancoEmpresa.prefixo()}:${c.cnpj}`;
	if (emAndamento.has(chave)) return false;
	emAndamento.add(chave);
	try {
		await garantirLinha(c.filial);
		const n = await b.executar(`UPDATE ${PRI()}.dfe_configuracao SET CONSULTANDO_ATE = DATE_ADD(NOW(), INTERVAL 10 MINUTE)
			WHERE FILIAL = :f AND (CONSULTANDO_ATE IS NULL OR CONSULTANDO_ATE < NOW())`, { f: c.filial });
		if (!n) { emAndamento.delete(chave); return false; }
		return true;
	} catch (e) {
		emAndamento.delete(chave);
		throw e;
	}
}
async function soltar(c) {
	emAndamento.delete(`${bancoEmpresa.prefixo()}:${c.cnpj}`);
	await b.executar(`UPDATE ${PRI()}.dfe_configuracao SET CONSULTANDO_ATE = NULL WHERE FILIAL = :f`, { f: c.filial });
}

/** Grava o estado do NSU depois de um lote (NF-e: param_nfe + dfe_configuracao; CT-e: param_cte + dfe_configuracao). */
async function gravarNsu(c, tipo, estado) {
	const f = c.filial;
	const retorno = String(estado.ultimoRetorno || '').slice(0, 255);
	if (tipo === 'NFE') {
		await b.executar(`INSERT IGNORE INTO ${PRI()}.param_nfe (FILIAL) VALUES (:f)`, { f });
		await b.executar(`UPDATE ${PRI()}.param_nfe SET ULTIMO_NSU_NFE = :ult, MAX_NSU_NFE = :max, DATA_ULTIMA_CONSULTA_NSU_NFE = NOW()
			${estado.bloqueio ? ', DATA_BLOQUEIO_NSU_NFE = :bloq' : ''} WHERE FILIAL = :f`, { ult: estado.ultNsu, max: estado.maxNsu, bloq: paraBanco(estado.bloqueio), f });
		await b.executar(`UPDATE ${PRI()}.dfe_configuracao SET PROXIMA_CONSULTA_NFE = :prox, ULTIMO_RETORNO_NFE = :ret WHERE FILIAL = :f`, { prox: paraBanco(estado.proxima), ret: retorno, f });
	} else {
		await b.executar(`INSERT IGNORE INTO ${PRI()}.param_cte (FILIAL) VALUES (:f)`, { f });
		await b.executar(`UPDATE ${PRI()}.param_cte SET ULTIMO_NSU_CTE = :ult WHERE FILIAL = :f`, { ult: estado.ultNsu, f });
		await b.executar(`UPDATE ${PRI()}.dfe_configuracao SET MAX_NSU_CTE = :max, DATA_ULTIMA_CONSULTA_CTE = NOW(), PROXIMA_CONSULTA_CTE = :prox, ULTIMO_RETORNO_CTE = :ret
			${estado.bloqueio ? ', DATA_BLOQUEIO_CTE = :bloq' : ''} WHERE FILIAL = :f`, { max: estado.maxNsu, prox: paraBanco(estado.proxima), ret: retorno, bloq: paraBanco(estado.bloqueio), f });
	}
}

async function gravarAvisoVencimento(filial, aviso) {
	await b.executar(`UPDATE ${PRI()}.dfe_configuracao SET AVISO_VENCIMENTO = :a WHERE FILIAL = :f`, { a: aviso, f: Number(filial) });
}

module.exports = {
	ler, listar, empresasAgendadas, paraTela, motivosDesktop, certificadoAberto, gravar, gravarCertificado, removerCertificado,
	travar, soltar, gravarNsu, gravarAvisoVencimento, qiveAtiva, bancoAtualizado, paraBanco, ErroConfiguracao, SEM_SCRIPT,
};

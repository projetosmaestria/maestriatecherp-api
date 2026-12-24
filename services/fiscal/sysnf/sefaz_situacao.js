const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar, ErroSysnf } = require('./cliente');
const { DOCUMENTOS } = require('./constantes');
const { ErroDocumento } = require('./erros');

/*
 * Situação da SEFAZ (serviço de autorização no ar ou parado) para a NF-e e a NFC-e de uma empresa, pelo SysNF (desktop: "Verificar
 * status dos Web Services > Para emissão Normal", ConsNF.pas). Só consulta: não emite nem altera nada. Ver docs/sysnf/situacao_sefaz.md.
 *
 * A NF-e e a NFC-e têm endereço e ambiente próprios e uma pode parar sem a outra, por isso são duas consultas. O SysNF antigo ignora
 * `modelo` e responde sempre pela NFC-e: a resposta só vale para a NF-e quando ele confirma `modelo: "nfe"`.
 *
 * Situações: operando (cStat 107), paralisada (108 e 109), recusada (a SEFAZ respondeu outra coisa), sem_resposta (o SysNF não conseguiu
 * falar com a SEFAZ) e nao_consultada (nem saiu do SAX ou do SysNF: configuração, token, SysNF fora do ar).
 */
const PRI = () => bancoEmpresa.banco('principal');
const texto = (v) => String(v ?? '').trim();
const TIPOS = ['nfe', 'nfce'];
const TEMPO_LIMITE_MS = 40000;

/** A SEFAZ pede intervalo entre consultas: a resposta dela vale por 1 minuto (por banco, empresa e documento). */
const VALIDADE_MS = 60000;
const guardadas = new Map();

const TEXTOS = {
	operando: 'Em operação', paralisada: 'Paralisada', recusada: 'Consulta recusada', sem_resposta: 'Sem resposta', nao_consultada: 'Não consultada',
};
const resultado = (situacao, mensagem, extra = {}) => ({ situacao, situacao_texto: TEXTOS[situacao], mensagem, ...extra });

/** Lê o corpo do SysNF (200 ou 503) e devolve a situação. */
function interpretar(corpo, tipo) {
	const { nome } = DOCUMENTOS[tipo];
	if (tipo === 'nfe' && texto(corpo.modelo) !== 'nfe') {
		return resultado('nao_consultada', 'A versão do SysNF em uso só consulta a NFC-e. Atualize o SysNF para ver a situação da NF-e.', { codigo: 'sysnf_desatualizado' });
	}
	const d = corpo.dados || {};
	const cstat = texto(d.cStat);
	const extra = {
		cstat, motivo: texto(d.xMotivo), ambiente: texto(corpo.ambiente || d.ambiente), autorizador: texto(d.autorizador),
		previsao_retorno: texto(d.previsao_retorno), observacao: texto(d.observacao),
	};
	if (cstat === '107') return resultado('operando', `A SEFAZ está recebendo a ${nome} normalmente.`, extra);
	if (cstat === '108') return resultado('paralisada', `A SEFAZ parou de receber a ${nome} por um momento. Aguarde e consulte de novo antes de transmitir.`, extra);
	if (cstat === '109') return resultado('paralisada', `A SEFAZ parou de receber a ${nome}, sem previsão de volta.`, extra);
	if (cstat) return resultado('recusada', `A SEFAZ respondeu, mas não informou a situação: ${cstat}${extra.motivo ? ` - ${extra.motivo}` : ''}.`, extra);
	return resultado('sem_resposta', 'O SysNF não conseguiu falar com a SEFAZ. Pode ser queda da SEFAZ, da internet ou problema no certificado digital da empresa.', { ...extra, motivo: texto(corpo.mensagem) });
}

async function consultarDocumento(config, uf, tipo, { http, env, agora = Date.now } = {}) {
	const chave = [bancoEmpresa.prefixo(), config.filial, config.cnpj, config.url, uf, tipo].join('|');
	const antes = guardadas.get(chave);
	if (antes && agora() - antes.quando < VALIDADE_MS) return { ...antes.dados, consultado_em: new Date(antes.quando).toISOString() };
	const base = { tipo, nome: DOCUMENTOS[tipo].nome };
	let r;
	try {
		const { dados } = await requisitar(config, { caminho: `/api/v1/sefaz/status?uf=${encodeURIComponent(uf)}&cnpj=${encodeURIComponent(config.cnpj)}&modelo=${tipo}`, tempoLimiteMs: TEMPO_LIMITE_MS, http, env });
		r = interpretar(dados, tipo);
	} catch (e) {
		if (!(e instanceof ErroSysnf)) throw e;
		// O SysNF responde 503 com o que a SEFAZ disse quando o serviço não está em operação
		r = e.status === 503 && e.corpo && e.corpo.dados ? interpretar(e.corpo, tipo) : resultado('nao_consultada', e.message, { codigo: e.codigo || undefined });
	}
	const quando = agora();
	const dados = { ...base, ...r };
	if (['operando', 'paralisada', 'recusada'].includes(r.situacao)) guardadas.set(chave, { quando, dados });
	return { ...dados, consultado_em: new Date(quando).toISOString() };
}

/** Empresas ativas que o usuário pode ver (condicao: utils/filiais_usuario.js), com a que usa o SysNF para NF-e ou NFC-e primeiro. */
async function empresas(condicao = '') {
	const ler = (usa) => b.consultar(`SELECT FILIAL AS filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS nome, UPPER(TRIM(ESTADO)) AS uf,
			${usa} AS usa_sysnf FROM ${PRI()}.empresas WHERE SITUACAO = 'A'${condicao} ORDER BY FILIAL`);
	const tem = (t) => `FIND_IN_SET('${t}', REPLACE(COALESCE(SYSNF_TIPOS, ''), ' ', ''))`;
	let linhas;
	try {
		linhas = await ler(`IF(TRIM(COALESCE(SYSNF_URL, '')) <> '' AND (${TIPOS.map(tem).join(' OR ')}), 1, 0)`);
	} catch (e) {
		// Base sem o script_sysnf.sql: nenhuma empresa usa o SysNF
		if (!/Unknown column 'SYSNF_/.test(e.message)) throw e;
		linhas = await ler('0');
	}
	return linhas.map((l) => ({ filial: Number(l.filial), nome: texto(l.nome), uf: texto(l.uf), usa_sysnf: Number(l.usa_sysnf) === 1 }));
}

/**
 * Situação da SEFAZ para a empresa: { filial, empresa, uf, usa_sysnf, mensagem, documentos, empresas }. Sem `filial`, a primeira que usa o
 * SysNF. Empresa sem o SysNF não é erro: volta usa_sysnf false com a orientação.
 */
async function situacao(filial, { condicao = '', ...opcoes } = {}) {
	const lista = await empresas(condicao);
	const pedida = Number(filial) || 0;
	const e = pedida ? lista.find((x) => x.filial === pedida) : lista.find((x) => x.usa_sysnf) || lista[0];
	if (!e) throw new ErroDocumento(404, pedida ? 'Empresa não encontrada.' : 'Nenhuma empresa liberada para você.');
	const saida = { filial: e.filial, empresa: e.nome, uf: e.uf, usa_sysnf: e.usa_sysnf, mensagem: '', documentos: [], empresas: lista };
	if (!e.usa_sysnf) {
		saida.mensagem = 'Esta empresa não emite NF-e nem NFC-e pelo SysNF. Para consultar a SEFAZ por aqui, é preciso ativá-lo; até lá, use o MaestriaTech desktop.';
		return saida;
	}
	if (!/^[A-Z]{2}$/.test(e.uf)) throw new ErroDocumento(422, 'A UF da empresa não está preenchida no cadastro.');
	const config = await parametros.ler(e.filial);
	saida.documentos = await Promise.all(TIPOS.filter((t) => config.emite(t)).map((t) => consultarDocumento(config, e.uf, t, opcoes)));
	return saida;
}

module.exports = { situacao, interpretar, limparGuardadas: () => guardadas.clear() };

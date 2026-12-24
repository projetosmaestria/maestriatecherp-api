const cliente = require('../dfe/cliente');
const certificado = require('../dfe/certificado');
const configuracao = require('../dfe/configuracao');
const m = require('./mensagens');

/*
 * Chamada aos serviços do Portal GNRE com o certificado A1 já guardado para os documentos recebidos (cofre do DF-e).
 *
 *   GNRE_LIBERADO=S          libera as chamadas para fora da máquina. É separada da DFE_LIBERADO: consultar documentos não
 *                            autoriza o servidor a transmitir guias. Sem ela só o simulador local responde.
 *   GNRE_URL_<RECEPCAO|RESULTADO>_<PRODUCAO|HOMOLOGACAO>   troca o endereço (simulador)
 *   DFE_CA_ARQUIVO e o registro em xlog.log_dfe são os mesmos dos documentos recebidos.
 *
 * O envio nunca é repetido sozinho: repetir pode criar outra guia no portal.
 */

const URLS = {
	RECEPCAO: { PRODUCAO: 'https://www.gnre.pe.gov.br/gnreWS/services/GnreLoteRecepcao', HOMOLOGACAO: 'https://www.testegnre.pe.gov.br/gnreWS/services/GnreLoteRecepcao' },
	RESULTADO: { PRODUCAO: 'https://www.gnre.pe.gov.br/gnreWS/services/GnreResultadoLote', HOMOLOGACAO: 'https://www.testegnre.pe.gov.br/gnreWS/services/GnreResultadoLote' },
};
// O repasse do SAX Web espera 60 s: a API responde antes, com a situação já gravada
const TEMPO_LIMITE_MS = 40000;

/** `recebida`: false = o portal com certeza não recebeu; null = não dá para saber. */
class ErroPortal extends Error {
	constructor(mensagem, { recebida = false, status = 422 } = {}) { super(mensagem); this.recebida = recebida; this.status = status; }
}

const nomeAmbiente = (ambiente) => (Number(ambiente) === 1 ? 'PRODUCAO' : 'HOMOLOGACAO');
const endereco = (servico, ambiente, env = process.env) => env[`GNRE_URL_${servico}_${nomeAmbiente(ambiente)}`] || URLS[servico][nomeAmbiente(ambiente)];

/** Certificado da empresa aberto e conferido (validade e CNPJ). */
async function certificadoDaEmpresa(filial, env = process.env) {
	const caminho = 'Envie o certificado A1 na configuração dos documentos fiscais recebidos da empresa.';
	let c;
	try { c = await configuracao.ler(filial); } catch (e) { throw new ErroPortal(e.message); }
	if (!c || !c.certificado) throw new ErroPortal(`A empresa da nota ainda não tem o certificado digital no MaestriaTech. ${caminho}`);
	let aberto;
	try { aberto = configuracao.certificadoAberto(c, { env }); } catch (e) { throw new ErroPortal(e.message); }
	const problemas = certificado.conferir(aberto, c.cnpj);
	if (problemas.length) throw new ErroPortal(`${problemas.join(' ')} ${caminho}`);
	return aberto;
}

// Falhas em que a conexão nem se completou: o portal não chegou a receber a mensagem
const SEM_CONEXAO = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPROTO|ERR_SSL|certificado do servidor/;

async function chamar(servico, corpo, { filial, ambiente, usuario, certificado: cert, ler, env = process.env }) {
	const url = endereco(servico, ambiente, env);
	if (!cliente.enderecoLocal(url) && env.GNRE_LIBERADO !== 'S') {
		throw new ErroPortal('A transmissão da GNRE está desligada neste servidor. Peça ao suporte para liberar (GNRE_LIBERADO=S).');
	}
	if (Buffer.byteLength(corpo) > m.TAMANHO_MAXIMO) throw new ErroPortal('O lote passa do tamanho máximo do Portal GNRE (600 KB).');
	try {
		return await cliente.chamar(url, corpo, m.ACOES[servico], {
			servico: `GNRE_${servico}`, empresa: filial, ambiente, usuario, origem: 'gnre', certificado: cert, repetir: servico === 'RESULTADO', tempoLimiteMs: TEMPO_LIMITE_MS,
			env: { ...env, DFE_LIBERADO: env.GNRE_LIBERADO },
			ler: (t) => { const r = ler(t); return { cStat: r.codigo, resumo: `${r.codigo} ${r.descricao}` }; },
		});
	} catch (e) {
		if (e.status === 401 || e.status === 403) throw new ErroPortal('O Portal GNRE recusou o certificado da empresa. Confira se é um e-CNPJ A1 válido e habilitado no portal.');
		if (e.status === 429) throw new ErroPortal('O Portal GNRE recebeu consultas demais. Aguarde um minuto e tente de novo.');
		if (e.status && e.status < 500) throw new ErroPortal(`O Portal GNRE não aceitou a chamada (HTTP ${e.status}).`);
		if (e.rede && SEM_CONEXAO.test(e.message)) throw new ErroPortal(/certificado do servidor/.test(e.message)
			? 'O certificado do Portal GNRE não foi reconhecido por este servidor. Fale com o suporte (DFE_CA_ARQUIVO).' : 'Não foi possível conectar ao Portal GNRE. Tente de novo em alguns minutos.');
		if (e.rede || e.status) throw new ErroPortal(`O Portal GNRE não respondeu${/tempo esgotado/.test(e.message) ? ' a tempo' : ''}.`, { recebida: null, status: 502 });
		// Falha antes de abrir a conexão (certificado que o TLS não aceita, DFE_CA_ARQUIVO ilegível): nada saiu daqui
		console.error('[gnre] chamada não iniciada:', e.message);
		throw new ErroPortal('Não foi possível abrir a conexão segura com o certificado da empresa. Envie o certificado A1 de novo ou fale com o suporte.');
	}
}

module.exports = { ErroPortal, certificadoDaEmpresa, chamar, endereco };

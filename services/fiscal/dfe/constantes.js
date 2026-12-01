/*
 * Documentos fiscais recebidos (MD-e e Distribuição DF-e) — constantes: endereços dos serviços da SEFAZ, eventos,
 * situações e prazos. Decisões em docs/manifesto_destinatario/decisoes.md.
 *
 * Endereços (conferidos em 29/11/2026; fontes no README da pasta docs/manifesto_destinatario):
 *   - NFeDistribuicaoDFe (Ambiente Nacional): produção www1.nfe.fazenda.gov.br, homologação hom1.nfe.fazenda.gov.br
 *     (aviso do Portal NF-e de 22/02/2022: o hom.nfe foi desligado em 23/05/2022 e trocado pelo hom1.nfe);
 *   - NFeRecepcaoEvento4 do AN (cOrgao 91): produção www.nfe.fazenda.gov.br, homologação hom1.nfe.fazenda.gov.br;
 *   - CTeDistribuicaoDFe: produção www1.cte.fazenda.gov.br; homologação hom1.cte.fazenda.gov.br NÃO CONFIRMADA em fonte
 *     oficial (configurável por DFE_URL_CTE_DIST_HOMOLOGACAO);
 *   - evento do tomador do CT-e (610110 Prestação do serviço em desacordo) vai para a SEFAZ AUTORIZADORA do CT-e (não
 *     para o AN): CTeRecepcaoEventoV4 da UF do emitente — só SP confirmada (portal da SEFAZ-SP); as demais ficam
 *     configuráveis por DFE_URL_CTE_EVENTO_<UF>_<PRODUCAO|HOMOLOGACAO> (sem endereço, a manifestação do CT-e explica
 *     que a UF ainda não foi configurada).
 * Toda URL pode ser trocada por variável de ambiente (DFE_URL_<SERVICO>_<AMBIENTE>), sem mudar o código.
 */

const AMBIENTES = { 1: 'PRODUCAO', 2: 'HOMOLOGACAO' };
const ROTULOS_AMBIENTE = { 1: 'Produção', 2: 'Homologação' };

const URLS = {
	NFE_DIST: {
		PRODUCAO: 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
		HOMOLOGACAO: 'https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
	},
	NFE_EVENTO: {
		PRODUCAO: 'https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
		HOMOLOGACAO: 'https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
	},
	CTE_DIST: {
		PRODUCAO: 'https://www1.cte.fazenda.gov.br/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx',
		HOMOLOGACAO: 'https://hom1.cte.fazenda.gov.br/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx',
	},
};
// CTeRecepcaoEventoV4 por UF autorizadora (só as confirmadas; as demais por variável de ambiente)
const URLS_EVENTO_CTE = {
	SP: {
		PRODUCAO: 'https://nfe.fazenda.sp.gov.br/CTeWS/WS/CTeRecepcaoEventoV4.asmx',
		HOMOLOGACAO: 'https://homologacao.nfe.fazenda.sp.gov.br/CTeWS/WS/CTeRecepcaoEventoV4.asmx',
	},
};

// Código IBGE da UF (cUFAutor e chave de acesso)
const UFS = {
	RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
	MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53,
};
const UF_DO_CODIGO = Object.fromEntries(Object.entries(UFS).map(([uf, c]) => [String(c), uf]));

/** URL de um serviço no ambiente (1 produção, 2 homologação), com a troca por variável de ambiente. */
function url(servico, ambiente, env = process.env) {
	const amb = AMBIENTES[Number(ambiente)] || 'HOMOLOGACAO';
	return env[`DFE_URL_${servico}_${amb}`] || (URLS[servico] && URLS[servico][amb]) || '';
}

/** URL do CTeRecepcaoEventoV4 da UF autorizadora ('' quando não configurada). */
function urlEventoCte(uf, ambiente, env = process.env) {
	const amb = AMBIENTES[Number(ambiente)] || 'HOMOLOGACAO';
	const sigla = String(uf || '').toUpperCase();
	return env[`DFE_URL_CTE_EVENTO_${sigla}_${amb}`] || env[`DFE_URL_CTE_EVENTO_${amb}`] || (URLS_EVENTO_CTE[sigla] && URLS_EVENTO_CTE[sigla][amb]) || '';
}

// Situação do manifesto em nfe_destinadas.SITUACAO_MANIFESTO (a mesma gravação do desktop)
const SITUACOES = {
	0: 'Sem manifestação',
	1: 'Confirmada',
	2: 'Ciência',
	3: 'Desconhecida',
	4: 'Não realizada',
};
const SITUACOES_CTE = { 0: 'Sem manifestação', 3: 'Em desacordo' };

// Eventos: código → { situacao gravada, descricao (descEvento, sem acentos como o leiaute), rotulo, conclusivo }
const EVENTOS_NFE = {
	210200: { situacao: 1, descricao: 'Confirmacao da Operacao', rotulo: 'Confirmação da operação', conclusivo: true, chave: 'confirmacao' },
	210210: { situacao: 2, descricao: 'Ciencia da Operacao', rotulo: 'Ciência da operação', conclusivo: false, chave: 'ciencia' },
	210220: { situacao: 3, descricao: 'Desconhecimento da Operacao', rotulo: 'Desconhecimento da operação', conclusivo: true, chave: 'desconhecimento' },
	210240: { situacao: 4, descricao: 'Operacao nao Realizada', rotulo: 'Operação não realizada', conclusivo: true, chave: 'nao_realizada', justificativa: true },
};
const EVENTOS_CTE = {
	610110: { situacao: 3, descricao: 'Prestacao do Servico em Desacordo', rotulo: 'Prestação do serviço em desacordo', conclusivo: true, chave: 'desacordo', justificativa: true },
};
const EVENTO_POR_CHAVE = Object.fromEntries([...Object.entries(EVENTOS_NFE), ...Object.entries(EVENTOS_CTE)].map(([c, e]) => [e.chave, Number(c)]));

const JUSTIFICATIVA = { min: 15, max: 255 };

const PRAZOS = {
	cienciaDias: 10, // ciência: 10 dias da autorização
	conclusivaDias: 90, // conclusivas: 90 dias desde 01/06/2026 (Ajuste SINIEF 14/26; antes 180)
	conclusivaDiasAntes: 180,
	inicio90: '2026-06-01',
	reduzidaPadrao: 20,
	reduzidaMin: 10,
	reduzidaMax: 70,
	desacordoCteDias: 45, // evento 610110: até 45 dias da autorização do CT-e
	avisoCiencia: [5], // dias antes de vencer
	avisoConclusiva: [15, 5],
	avisoCertificado: [30, 15, 5],
};

// Regras da NT 2014.002 (e da NT 2015.002 no CT-e)
const NSU = {
	esperaMinutos: 60, // 137 ou ultNSU = maxNSU → 1 h; 656 → bloqueio de 1 h
	intervaloRotinaMinutos: 60,
	maxLotesPorConsulta: 20, // lotes de até 50 documentos numa rodada
	consultasChavePorHora: 20, // consChNFe por CNPJ
};

const SERVICOS_LOG = ['DIST_NFE', 'DIST_CTE', 'CHAVE_NFE', 'EVENTO_NFE', 'EVENTO_CTE', 'TESTE'];

module.exports = {
	AMBIENTES, ROTULOS_AMBIENTE, URLS, URLS_EVENTO_CTE, UFS, UF_DO_CODIGO, url, urlEventoCte,
	SITUACOES, SITUACOES_CTE, EVENTOS_NFE, EVENTOS_CTE, EVENTO_POR_CHAVE, JUSTIFICATIVA, PRAZOS, NSU, SERVICOS_LOG,
};

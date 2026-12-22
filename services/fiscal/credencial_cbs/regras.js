/*
 * Credencial real e validação da integração da CBS — regras puras (decisões de 22/12/2026 em
 * docs/fiscal/credencial_cbs.md).
 */

const RESULTADOS = { ACEITA: 'Aceita pela Receita', RECUSADA: 'Recusada pela Receita', SEM_RESPOSTA: 'Sem resposta da Receita' };
const SITUACOES_VALIDACAO = { EM_ANDAMENTO: 'Em andamento', CONCLUIDA: 'Concluída', COM_FALHAS: 'Com falhas' };
const SITUACOES_PASSO = { PENDENTE: 'Pendente', EM_ANDAMENTO: 'Em andamento', OK: 'OK', FALHOU: 'Falhou', PULADO: 'Pulado' };
// Passos da validação, na ordem em que rodam
const PASSOS = [
	{ passo: 'token', rotulo: 'Chave de acesso (token)' },
	{ passo: 'creditos', rotulo: 'Créditos', tabela: 'credito_ibscbs_consulta' },
	{ passo: 'debitos', rotulo: 'Débitos', tabela: 'debito_cbs_consulta' },
	{ passo: 'pagamentos', rotulo: 'Pagamentos', tabela: 'cbs_pagamento_consulta' },
	{ passo: 'recolhimentos', rotulo: 'Recolhimentos', tabela: 'cbs_pagamento_consulta' },
	{ passo: 'darf_pcont', rotulo: 'DARF do saldo do período (PCONT)', tabela: 'cbs_darf' },
	{ passo: 'darf_rad', rotulo: 'DARF das notas do fornecedor (RAD)', tabela: 'cbs_darf' },
];
const ROTULOS_PASSO = Object.fromEntries(PASSOS.map((p) => [p.passo, p.rotulo]));
// Um passo que a Receita não conclui nesse tempo falha por tempo
const LIMITE_HORAS = 6;
const MAX_RESPOSTA = 4 * 1024 * 1024;
const DIAS_AVISO_VALIDADE = 15;

const AVISO_PRODUCAO = 'Você está trocando para a Produção da Receita. A Apuração Assistida da CBS ainda está em versão beta na Receita Federal. '
	+ 'O SAX é uma ferramenta de conferência: não substitui a apuração fiscal nem a contestação formal na Receita. '
	+ 'Os dados já buscados na produção restrita (fictícios, da Receita) saem do SAX. Confirme para continuar.';

const corte = (texto, n = 400) => String(texto || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * Resultado do teste do token a partir do erro (null = token obtido). Recusa: o que o cliente da Receita marca com
 * credencial: true (status e corpo confirmados em credito_ibscbs/recusa_token.js). O resto (rede, tempo esgotado, 5xx, 429,
 * página HTML, 4xx com corpo desconhecido, sem token na resposta, busca desligada no servidor) é SEM_RESPOSTA.
 */
function classificar(erro) {
	if (!erro) return { resultado: 'ACEITA', mensagem: 'A Receita aceitou o ClientId e o ClientSecret.' };
	if (erro.credencial === true) return { resultado: 'RECUSADA', mensagem: corte(erro.message) };
	if (erro.desligado) return { resultado: 'SEM_RESPOSTA', mensagem: 'Não foi testada: a busca na Receita está desligada neste servidor (CBS_LIBERADO). Fale com o suporte da Xkey para liberar.' };
	return { resultado: 'SEM_RESPOSTA', mensagem: corte(erro.message) || 'A Receita não respondeu.' };
}

/** Situação final da validação pelos passos (null = ainda em andamento). */
function situacaoFinal(passos) {
	if (passos.some((p) => ['PENDENTE', 'EM_ANDAMENTO'].includes(p.situacao))) return null;
	return passos.every((p) => ['OK', 'PULADO'].includes(p.situacao)) ? 'CONCLUIDA' : 'COM_FALHAS';
}

// Campos que nunca entram no relatório (token, segredo, URL assinada)
const CAMPOS_SECRETOS = /^(access_token|refresh_token|id_token|token|client_secret|clientsecret|client_id|clientid|authorization|urlassinada|urlassinadaexpiraem|senha|password)$/i;
const URL = /https?:\/\/[^\s"'<>]+/gi;
const SEM_ENDERECO = '[endereço omitido]';

function limparValor(v) {
	if (Array.isArray(v)) return v.map(limparValor);
	if (v && typeof v === 'object') {
		const o = {};
		for (const [k, x] of Object.entries(v)) { if (!CAMPOS_SECRETOS.test(k)) o[k] = limparValor(x); }
		return o;
	}
	return typeof v === 'string' ? v.replace(URL, SEM_ENDERECO) : v;
}

/**
 * Resposta bruta da Receita para guardar no passo: JSON sem token, segredo e endereços (a URL assinada e o link do PDF
 * levam a assinatura), cortado em 4 MB. Texto que não é JSON fica como texto, também sem endereços.
 */
function limparResposta(texto) {
	let saida;
	try { saida = JSON.stringify(limparValor(JSON.parse(String(texto)))); } catch (e) {
		saida = String(texto || '').replace(URL, SEM_ENDERECO).replace(/("?(?:access_token|client_secret|token)"?\s*[:=]\s*)"?[^",\s}]+"?/gi, `$1"[omitido]"`);
	}
	return saida.length > MAX_RESPOSTA ? saida.slice(0, MAX_RESPOSTA) : saida;
}

/** Resposta guardada para o relatório: o JSON (ou o texto, se foi cortado ou não era JSON). */
function respostaRelatorio(texto) {
	if (texto === null || texto === undefined) return null;
	try { return JSON.parse(texto); } catch (e) { return { texto_cortado: String(texto) }; }
}

/** Mensagem do passo concluído: tempo real e o estimado pela Receita. */
function mensagemConcluido(segundos, estimado, extra = '') {
	const est = Number(estimado) > 0 ? ` (estimativa da Receita: ${Number(estimado)} s)` : ' (a Receita não informou a estimativa)';
	return `${`Concluído em ${Number(segundos) || 0} s${est}.`}${extra ? ` ${extra}` : ''}`.slice(0, 400);
}

/** A validade da credencial merece aviso hoje? (até 15 dias antes, uma vez por validade) */
function avisarValidade({ validade, avisada, hoje }) {
	if (!validade || validade === avisada) return false;
	const limite = new Date(`${hoje}T12:00:00Z`);
	limite.setUTCDate(limite.getUTCDate() + DIAS_AVISO_VALIDADE);
	return validade <= limite.toISOString().slice(0, 10);
}

module.exports = {
	RESULTADOS, SITUACOES_VALIDACAO, SITUACOES_PASSO, PASSOS, ROTULOS_PASSO, LIMITE_HORAS, MAX_RESPOSTA, DIAS_AVISO_VALIDADE, AVISO_PRODUCAO,
	classificar, situacaoFinal, limparResposta, respostaRelatorio, mensagemConcluido, avisarValidade, corte,
};

const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras de PIS/COFINS do CT-e (SAX desktop: TFRMConsultaRegraPISCOFINSCTe / TFrmCadastroRegraPISCOFINSCTe, permissão
 * 713). Funções puras: conferência e normalização do que a tela manda e o conflito entre regras. Quem lê e grava é
 * consulta.js / gravacao.js.
 *
 * No CT-e o desktop escolhe a regra (TRegraPISCOFINSCTe.Create) pela empresa (a da empresa antes da de todas), pela UF
 * de fim da prestação (lista regra_pis_cofins_cte_uf_destino) e pelas condições do emitente e do destinatário (cada
 * uma igual à do conhecimento ou "indiferente"), sem preferência pela regra mais específica; copia as alíquotas de PIS
 * e de COFINS e grava a regra no conhecimento (cad_cte.REGRA_PIS_COFINS_ID e no espelho).
 */

const TAMANHO_DESCRICAO = 100; // VARCHAR(100)
const MAX_PERCENTUAL = 100;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = texto(v);
	if (!s) return 0;
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regra_pis_cofins_cte, sem ID), ufsDestino }.
 */
function normalizar(d) {
	const p = [];
	const descricao = texto(d.descricao);
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) p.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	const faixa = (v, rotulo) => {
		const n = numero(v);
		if (!Number.isFinite(n) || n < 0 || n > MAX_PERCENTUAL) { p.push(`${rotulo}: informe de 0 a 100%.`); return 0; }
		return Math.round(n * 100) / 100;
	};
	const colunas = {
		DESCRICAO: descricao, EMPRESA_EMITENTE_ID: inteiro(d.empresa),
		ALIQUOTA_PIS: faixa(d.aliquota_pis, 'Alíquota do PIS'), ALIQUOTA_COFINS: faixa(d.aliquota_cofins, 'Alíquota da COFINS'),
	};
	for (const c of t.CONDICOES) {
		const v = texto((d[c.parte] || {})[c.campo]).toUpperCase() || t.INDIFERENTE;
		if (!c.dominio[v]) p.push(`${c.rotulo}: valor inválido ("${v}").`);
		colunas[c.coluna] = c.dominio[v] ? v : t.INDIFERENTE;
	}
	const lista = (Array.isArray(d.ufs_destino) ? d.ufs_destino : []).map((u) => texto(u).toUpperCase()).filter(Boolean);
	const invalidas = lista.filter((u) => !t.UFS.includes(u));
	if (invalidas.length) p.push(`UF de fim da prestação inválida: ${[...new Set(invalidas)].join(', ')}.`);
	const ufsDestino = t.UFS.filter((u) => lista.includes(u));
	// Sem UF a regra nunca é escolhida (o CT-e procura a UF de término na lista)
	if (!ufsDestino.length) p.push('Marque ao menos uma UF de fim da prestação (ou todas).');
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, ufsDestino };
}

/**
 * Conflito entre a regra nova e outra: as duas valeriam para o mesmo conhecimento e o CT-e ficaria com qualquer uma
 * (ele não prefere a regra mais específica; a ordem só separa a regra da empresa da de todas as empresas). Mesma
 * empresa, cada condição que se cruza ("indiferente" cruza com tudo) e alguma UF de fim em comum. Devolve as UFs em
 * comum ([] = sem conflito). O desktop não conferia nada. `nova`/`outra` = { colunas, ufsDestino }.
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	if (Number(a.EMPRESA_EMITENTE_ID) !== Number(o.EMPRESA_EMITENTE_ID)) return [];
	const cruza = (k) => a[k] === o[k] || a[k] === t.INDIFERENTE || o[k] === t.INDIFERENTE;
	if (!t.CONDICOES.every((c) => cruza(c.coluna))) return [];
	return nova.ufsDestino.filter((u) => outra.ufsDestino.includes(u));
}

module.exports = { TAMANHO_DESCRICAO, erro, inteiro, texto, normalizar, conflito };

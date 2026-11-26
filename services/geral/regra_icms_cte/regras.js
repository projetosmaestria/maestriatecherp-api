const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras de ICMS do CT-e (SAX desktop: TFRMConsultaRegraICMSCTe / TFrmCadastroRegraICMSCTe, permissão 712). Funções
 * puras: conferência e normalização do que a tela manda e o conflito entre regras. Quem lê e grava é consulta.js /
 * gravacao.js.
 *
 * No CT-e o desktop escolhe a regra pela empresa (a da empresa antes da de todas), pela UF de início e pela UF de fim
 * da prestação (listas regra_icms_cte_uf_origem / _uf_destino) e pelo destinatário contribuinte (INDIFERENTE vale para
 * todos), e copia para o conhecimento a alíquota, a incidência (base), o CST e o código de benefício fiscal. A regra
 * escolhida fica gravada no conhecimento (cad_cte.REGRA_ICMS_CTE_ID e no espelho).
 */

const TAMANHO_DESCRICAO = 100; // VARCHAR(100)
const TAMANHO_BENEFICIO = 10; // VARCHAR(10)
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

/** UFs válidas, sem repetir, na ordem da tabela. Anota as inválidas. */
function ufsDe(brutas, rotulo, p) {
	const lista = (Array.isArray(brutas) ? brutas : []).map((u) => texto(u).toUpperCase()).filter(Boolean);
	const invalidas = lista.filter((u) => !t.UFS.includes(u));
	if (invalidas.length) p.push(`${rotulo}: UF inválida (${[...new Set(invalidas)].join(', ')}).`);
	const ufs = t.UFS.filter((u) => lista.includes(u));
	// Sem UF a regra nunca é escolhida (o cálculo procura a UF na lista)
	if (!ufs.length) p.push(`${rotulo}: marque ao menos uma UF.`);
	return ufs;
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regra_icms_cte, sem ID e datas), ufsOrigem, ufsDestino }.
 */
function normalizar(d) {
	const p = [];
	const descricao = texto(d.descricao);
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) p.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	const cst = texto(d.cst).toUpperCase() || 'SIMPLES NACIONAL';
	if (!t.NOME_CST[cst]) p.push(`CST inválido ("${cst}"): escolha um da lista.`);
	const faixa = (v, rotulo) => {
		const n = numero(v);
		if (!Number.isFinite(n) || n < 0 || n > MAX_PERCENTUAL) { p.push(`${rotulo}: informe de 0 a 100%.`); return 0; }
		return Math.round(n * 100) / 100;
	};
	const aliquota = faixa(d.aliquota, 'Alíquota do ICMS');
	const incidencia = faixa(d.incidencia ?? 100, 'Incidência do ICMS');
	const beneficio = texto(d.codigo_beneficio_fiscal).toUpperCase();
	if (beneficio.length > TAMANHO_BENEFICIO) p.push(`O código de benefício fiscal vai até ${TAMANHO_BENEFICIO} caracteres.`);
	const contribuinte = texto(d.destinatario_contribuinte).toUpperCase() || 'INDIFERENTE';
	if (!t.CONTRIBUINTE[contribuinte]) p.push('Destinatário contribuinte: escolha Indiferente, Sim ou Não.');
	const ufsOrigem = ufsDe(d.ufs_origem, 'UF de início da prestação', p);
	const ufsDestino = ufsDe(d.ufs_destino, 'UF de fim da prestação', p);
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return {
		colunas: {
			DESCRICAO: descricao, EMPRESA_ID: inteiro(d.empresa), CST: cst, ALIQUOTA_ICMS: aliquota, INCIDENCIA_ICMS: incidencia,
			CODIGO_BENEFICIO_FISCAL: beneficio || null, DESTINATARIO_CONTRIBUINTE: contribuinte,
		},
		ufsOrigem, ufsDestino,
	};
}

/**
 * Conflito entre a regra nova e outra: as duas valeriam para o mesmo conhecimento e o desktop ficaria com qualquer uma
 * (a ordem só separa a regra da empresa da de todas as empresas). Mesma empresa, destinatário contribuinte que se cruza
 * ("indiferente" cruza com sim e não) e algum par de UF de início e de fim em comum. Devolve os pares em comum
 * (até 5) e o total; [] = sem conflito. O desktop não conferia nada. `nova`/`outra` = { colunas, ufsOrigem, ufsDestino }.
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	if (Number(a.EMPRESA_ID) !== Number(o.EMPRESA_ID)) return [];
	const ca = a.DESTINATARIO_CONTRIBUINTE || 'INDIFERENTE';
	const co = o.DESTINATARIO_CONTRIBUINTE || 'INDIFERENTE';
	if (!(ca === co || ca === 'INDIFERENTE' || co === 'INDIFERENTE')) return [];
	const origens = nova.ufsOrigem.filter((u) => outra.ufsOrigem.includes(u));
	const destinos = nova.ufsDestino.filter((u) => outra.ufsDestino.includes(u));
	if (!origens.length || !destinos.length) return [];
	return origens.flatMap((og) => destinos.map((de) => `${og}→${de}`));
}

module.exports = { TAMANHO_DESCRICAO, TAMANHO_BENEFICIO, erro, inteiro, texto, normalizar, conflito };

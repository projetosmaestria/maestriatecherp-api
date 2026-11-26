const b = require('../../financeiro/baixa/banco');

/*
 * Itens da NBS (Nomenclatura Brasileira de Serviços) (SAX desktop: VENDAS/ItemListaServicoNBS.pas e
 * CadItemListaServicoNBS.pas, permissão 380). Funções puras: código NBS, nível na hierarquia e conferência do que a
 * tela manda. Quem lê e grava é consulta.js / gravacao.js.
 *
 * O item fica em publico.lista_servicos_nbs (ID, CODIGO_SERVICO_NBS, DESCRICAO). As notas, orçamentos, ordens de
 * faturamento, pré-notas e contratos guardam o ID em ITEM_SERVICO_NBS; as regras de IBS e CBS em itens_regra_ibscbs
 * (TIPO 'B'). As telas de venda só deixam escolher o código completo (12 caracteres: "1.0101.11.00").
 */

const TAMANHO_DESCRICAO_PADRAO = 2000; // DESCRICAO é TEXT: a tela limita (a maior gravada tem 201)
// Níveis do código NBS pela quantidade de dígitos (como a NCM: seção, capítulo, posição, subposições e item). O de 8
// dígitos ("1.0401.11.1") agrupa itens ("1.0401.11.11" e "1.0401.11.19"); a tabela gravada nos bancos não tem seção sozinha
const NIVEIS = [
	{ digitos: 1, nome: 'Seção' }, { digitos: 3, nome: 'Capítulo' }, { digitos: 5, nome: 'Posição' },
	{ digitos: 6, nome: 'Subposição (1º nível)' }, { digitos: 7, nome: 'Subposição (2º nível)' }, { digitos: 8, nome: 'Item (agrupador)' },
	{ digitos: 9, nome: 'Item' },
];
const DIGITOS_ITEM = 9;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
/** Só os dígitos do código ("1.0101.11.00" → "101011100"). */
const digitos = (v) => texto(v).replace(/\D/g, '');

/** Código NBS no formato oficial a partir dos dígitos ("101011100" → "1.0101.11.00"); '' quando a quantidade não é de um nível. */
function codigoNbs(v) {
	const s = texto(v);
	if (!/^[\d.]+$/.test(s)) return '';
	const d = s.replace(/\./g, '');
	if (!NIVEIS.some((n) => n.digitos === d.length)) return '';
	let r = d[0];
	if (d.length >= 3) r += `.${d.slice(1, 3)}`;
	if (d.length >= 5) r += d.slice(3, 5);
	if (d.length >= 6) r += `.${d.slice(5, 7)}`;
	if (d.length >= 8) r += `.${d.slice(7, 9)}`;
	return r;
}

/** Nível do código pela quantidade de dígitos: { digitos, nome } ou null (formato fora da NBS). */
const nivel = (codigo) => NIVEIS.find((n) => n.digitos === digitos(codigo).length) || null;

/** Dígitos dos níveis acima do código ("101011100" → ["1", "101", "10101", "101011", "1010111"]). */
const ancestrais = (codigo) => {
	const d = digitos(codigo);
	return NIVEIS.filter((n) => n.digitos < d.length).map((n) => d.slice(0, n.digitos));
};

/**
 * Item conferido e normalizado a partir do corpo da tela. `novo` = inclusão (o código só é informado na inclusão,
 * como no desktop). `tamanhoDescricao` vem da estrutura do banco. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { CODIGO_SERVICO_NBS? , DESCRICAO }.
 */
function normalizar(d, { novo = true, tamanhoDescricao = TAMANHO_DESCRICAO_PADRAO } = {}) {
	const p = [];
	const colunas = {};
	if (novo) {
		const cod = codigoNbs(d.codigo_servico_nbs);
		if (!cod) p.push('Informe o código NBS com 1, 3, 5, 6, 7, 8 ou 9 dígitos (ex.: 1.0101.11.00).');
		colunas.CODIGO_SERVICO_NBS = cod;
	}
	const descricao = texto(d.descricao).replace(/\s+/g, ' ');
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > tamanhoDescricao) p.push(`A descrição vai até ${tamanhoDescricao.toLocaleString('pt-BR')} caracteres.`);
	colunas.DESCRICAO = descricao;
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return colunas;
}

module.exports = { NIVEIS, DIGITOS_ITEM, TAMANHO_DESCRICAO_PADRAO, erro, inteiro, texto, digitos, codigoNbs, nivel, ancestrais, normalizar };

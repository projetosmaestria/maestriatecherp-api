const b = require('../../financeiro/baixa/banco');

/*
 * Itens da lista de serviços da LC 116/03 (SAX desktop: VENDAS/ItemListaServico.pas e CadItemListaServico.pas,
 * permissão 380). Funções puras: conferência e normalização do que a tela manda. Quem lê e grava é consulta.js /
 * gravacao.js.
 *
 * O item fica em publico.lista_servicos (CODIGO, CODIGO_SERVICO "NN.NN", DESCRICAO, CODIGO_SERVICO_MUNICIPIO) e os
 * códigos de tributação do município do item em principal.tributacao_municipio (CODIGO_TRIBUTACAO_MUNICIPIO e
 * DESCRICAO), usados nas regras de ISS, nas notas, orçamentos, ordens de faturamento, pré-notas e contratos.
 */

const TAMANHO_DESCRICAO = 1000; // VARCHAR(1000) (um banco tem 2000)
const TAMANHO_CODIGO_MUNICIPIO = 10; // VARCHAR(10)
const TAMANHO_TRIBUTACAO = 10; // VARCHAR(10)
const MAX_TRIBUTACOES = 500;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);

/** Código do item no formato da LC 116 ("01.01"); aceita "1.01", "0101" e "1.1". '' quando inválido. */
function codigoServico(v) {
	const s = texto(v);
	let m = s.match(/^(\d{1,2})\.(\d{1,2})$/);
	// Só números ("0101", "101"): os 2 últimos são o item
	if (!m && /^\d{3,4}$/.test(s)) m = [null, s.slice(0, s.length - 2), s.slice(-2)];
	if (!m) return '';
	const [grupo, item] = [Number(m[1]), Number(m[2])];
	if (!grupo) return '';
	return `${String(grupo).padStart(2, '0')}.${String(item).padStart(2, '0')}`;
}

/** Códigos de tributação do município: sem repetir o código, cada um com o id gravado (0 = novo). Anota os problemas. */
function tributacoes(brutas, p) {
	const lista = Array.isArray(brutas) ? brutas.slice(0, MAX_TRIBUTACOES) : [];
	const vistos = new Set();
	const saida = [];
	lista.forEach((x, i) => {
		const codigo = texto(x && x.codigo);
		const descricao = texto(x && x.descricao);
		if (!codigo && !descricao) return;
		const linha = `Código de tributação ${i + 1}`;
		if (!codigo) { p.push(`${linha}: informe o código.`); return; }
		if (codigo.length > TAMANHO_TRIBUTACAO) p.push(`${linha}: o código vai até ${TAMANHO_TRIBUTACAO} caracteres.`);
		if (descricao.length > TAMANHO_DESCRICAO) p.push(`${linha}: a descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
		if (vistos.has(codigo.toUpperCase())) { p.push(`O código de tributação ${codigo} está repetido.`); return; }
		vistos.add(codigo.toUpperCase());
		saida.push({ id: inteiro(x && x.id), codigo, descricao });
	});
	return saida;
}

/**
 * Item conferido e normalizado a partir do corpo da tela. `novo` = inclusão (o código do item só é informado na
 * inclusão, como no desktop). Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (lista_servicos, sem CODIGO), tributacoes: [{ id, codigo, descricao }] }.
 */
function normalizar(d, { novo = true } = {}) {
	const p = [];
	const colunas = {};
	if (novo) {
		const cod = codigoServico(d.codigo_servico);
		if (!cod) p.push('Informe o código do item no formato da LC 116 (ex.: 01.01).');
		colunas.CODIGO_SERVICO = cod;
	}
	const descricao = texto(d.descricao);
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) p.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	colunas.DESCRICAO = descricao;
	const municipio = texto(d.codigo_servico_municipio);
	if (municipio.length > TAMANHO_CODIGO_MUNICIPIO) p.push(`O código do serviço no município vai até ${TAMANHO_CODIGO_MUNICIPIO} caracteres.`);
	colunas.CODIGO_SERVICO_MUNICIPIO = municipio || null;
	const lista = tributacoes(d.tributacoes, p);
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, tributacoes: lista };
}

module.exports = { TAMANHO_DESCRICAO, TAMANHO_CODIGO_MUNICIPIO, TAMANHO_TRIBUTACAO, erro, inteiro, texto, codigoServico, normalizar };

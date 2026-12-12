const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { colunasExistentes } = require('../../utils/parametros_cliente');

/*
 * Regras da oportunidade do CRM ligadas aos pedidos gerados a partir dela (cad_orca.CRM = código da oportunidade:
 * orçamento, pedido, contrato ou O.S., gerados pelo "Gerar orçamento/contrato/O.S." da consulta do SAX desktop).
 *
 * Parâmetros do sistema (principal.parametros; no desktop, Parâmetros do sistema > CRM):
 *   - ALTERAR_OPORTUNIDADE_PEDIDO = 'N': a oportunidade que já gerou pedido não pode ser alterada (o desktop desabilitava
 *     o Gravar do cadastro, u_cadastrooportunidadeabas.pas). No SAX Web vale para o cadastro (dados, produtos, serviços
 *     e concorrentes); mudar a fase e incluir notas continuam livres, como na tela Detalhes do desktop.
 *   - MULTIPLOS_PEDIDOS_OPORTUNIDADE = 'N': só um pedido por oportunidade (vale ao gerar o pedido, Etapa 3b).
 */

const PRI = bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

const TIPOS_PEDIDO = { 1: 'Orçamento', 2: 'Pedido', 3: 'O.S.', 4: 'Contrato' };

/** Parâmetros do sistema da oportunidade ('S' quando a coluna não existe na base, como o padrão do banco). */
async function parametros(transaction) {
	const colunas = await colunasExistentes('parametros', ['ALTERAR_OPORTUNIDADE_PEDIDO', 'MULTIPLOS_PEDIDOS_OPORTUNIDADE']);
	if (!colunas.length) return { alterar: 'S', multiplos: 'S' };
	const [p] = await consultar(`SELECT ${colunas.join(', ')} FROM ${PRI}.parametros LIMIT 1`, {}, transaction);
	const valor = (c) => (p && String(p[c] || '').toUpperCase() === 'N' ? 'N' : 'S');
	return { alterar: valor('ALTERAR_OPORTUNIDADE_PEDIDO'), multiplos: valor('MULTIPLOS_PEDIDOS_OPORTUNIDADE') };
}

/** Orçamentos, pedidos, contratos e O.S. gerados a partir da oportunidade. */
async function pedidos(opId, transaction) {
	const linhas = await consultar(`SELECT o.CODIGO codigo, o.TIPO tipo, o.FILIAL filial FROM ${PRI}.cad_orca o WHERE o.CRM = :op ORDER BY o.CODIGO`,
		{ op: Number(opId) || 0 }, transaction);
	return linhas.map((l) => ({ codigo: Number(l.codigo), tipo: Number(l.tipo) || 1, tipo_texto: TIPOS_PEDIDO[Number(l.tipo)] || 'Orçamento', filial: Number(l.filial) || 0 }));
}

const listaPedidos = (lista) => lista.map((p) => `${p.tipo_texto.toLowerCase()} ${p.codigo}`).join(', ');

/** Mensagem quando a oportunidade já gerou pedido e o parâmetro não deixa alterá-la; null quando pode alterar. */
async function alteracaoBloqueada(opId, transaction) {
	const { alterar } = await parametros(transaction);
	if (alterar !== 'N') return null;
	const lista = await pedidos(opId, transaction);
	if (!lista.length) return null;
	return `Esta oportunidade já gerou ${listaPedidos(lista)} e não pode mais ser alterada.<br><br>`
		+ '<small>O parâmetro "Permitir alterar a oportunidade depois do pedido" está como Não em Parâmetros &gt; Parâmetros do sistema &gt; '
		+ 'CRM: estratégias, leads e oportunidades. A fase e as notas continuam podendo ser mudadas.</small>';
}

module.exports = { parametros, pedidos, listaPedidos, alteracaoBloqueada, TIPOS_PEDIDO };

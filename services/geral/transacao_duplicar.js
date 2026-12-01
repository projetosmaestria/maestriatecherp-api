const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Duplicar transação (ação "Duplicar Transação" do menu de contexto da consulta de transações do desktop,
 * VENDAS/TRANSACOES.pas, menuDuplicarTransaoClick; e o "Nova transação a partir de um modelo" do SAX Web).
 *
 * Como o desktop:
 *   - a cópia fica na mesma empresa (filial) da original, com o código seguinte ao maior código da empresa
 *     (o ID é o autoincremento; o par FILIAL + CODIGO é único);
 *   - copia a configuração da transação e também as relações de CFOP (relacao_cfop_transacao) e os grupos de
 *     serviço (transacoes_grupos_servico) da original (no SAX Web sem repetidos, sem relações sem regra e com o
 *     item dos grupos renumerado);
 *   - não copia as liberações por colaborador (transacoes_vendedor): a transação nova é liberada à parte.
 * Diferença aprovada para o SAX Web: o desktop copia uma lista fixa de colunas, que não foi atualizada quando
 * colunas novas entraram na tabela (ex.: TIPO_PESSOA, NATUREZA_BASE_CREDITO_SPED, IMPORTAR_XML_NFE, CONTROLE_SUCATA,
 * relatórios do faturamento), e essas voltavam ao valor padrão na cópia. Aqui a cópia leva todas as colunas, menos
 * as técnicas: ID, CODIGO, SINCRONIZADO (a cópia nasce "não sincronizada") e IMPORTACAO_ID (origem de importação).
 *
 * Tudo dentro da transação de banco recebida (o código seguinte é lido com FOR UPDATE).
 */

const NAO_COPIAR = new Set(['ID', 'CODIGO', 'SINCRONIZADO', 'IMPORTACAO_ID']);

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

/** Colunas de transacoes que a cópia leva (lidas do banco do cliente: bases antigas podem não ter todas). */
async function colunasCopiadas(transaction) {
	const linhas = await consultar(
		`SELECT COLUMN_NAME coluna FROM information_schema.COLUMNS
		  WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'transacoes' ORDER BY ORDINAL_POSITION`,
		{ banco: bancoEmpresa.prefixo() + '_principal' }, transaction
	);
	return linhas.map((l) => l.coluna).filter((c) => /^[A-Za-z0-9_]+$/.test(c) && !NAO_COPIAR.has(c.toUpperCase()));
}

/**
 * Cria a cópia da transação `id`. `nome` (opcional) troca o nome da cópia.
 * Devolve { id, codigo, filial, relacoesCfop, gruposServico } ou null se a original não existe.
 */
async function duplicar(id, { nome, transaction } = {}) {
	const [origem] = await consultar('SELECT ID id, FILIAL filial, CODIGO codigo FROM transacoes WHERE ID = :id', { id }, transaction);
	if (!origem) return null;

	const [{ proximo }] = await consultar('SELECT IFNULL(MAX(CODIGO), 0) + 1 proximo FROM transacoes WHERE FILIAL = :filial FOR UPDATE', { filial: origem.filial }, transaction);
	const colunas = (await colunasCopiadas(transaction)).map((c) => `\`${c}\``).join(', ');
	const [novoId] = await principal.query(
		`INSERT INTO transacoes (\`CODIGO\`, ${colunas}) SELECT :codigo, ${colunas} FROM transacoes WHERE ID = :id`,
		{ replacements: { codigo: proximo, id }, type: QueryTypes.INSERT, transaction }
	);
	if (nome !== undefined && nome !== null) {
		await principal.query('UPDATE transacoes SET NOME = :nome WHERE ID = :id', { replacements: { nome, id: novoId }, transaction });
	}

	const filhos = { filial: origem.filial, origem: origem.codigo, codigo: proximo };
	// CFOP relacional: sem repetidos e sem as relações sem regra (CFOP_ORIGEM 0), que o desktop deixa gravar
	const [, relacoesCfop] = await principal.query(
		`INSERT INTO relacao_cfop_transacao (CODIGO_TRANSACAO, FILIAL, CFOP_ORIGEM, CFOP_DESTINO)
		 SELECT DISTINCT :codigo, FILIAL, CFOP_ORIGEM, CFOP_DESTINO FROM relacao_cfop_transacao
		  WHERE CODIGO_TRANSACAO = :origem AND FILIAL = :filial AND CFOP_ORIGEM > 0`,
		{ replacements: filhos, type: QueryTypes.INSERT, transaction }
	);
	// Grupos de serviço: sem repetidos, na ordem do item da original, com o item renumerado 1..n
	const grupos = await consultar(
		`SELECT GRUPO_SERVICO grupo, MIN(ITEM) item FROM transacoes_grupos_servico
		  WHERE TRANSACAO = :origem AND FILIAL = :filial AND GRUPO_SERVICO > 0 GROUP BY GRUPO_SERVICO ORDER BY item, grupo`,
		filhos, transaction
	);
	if (grupos.length) {
		const repl = { ...filhos };
		const valores = grupos.map((g, i) => { repl[`g${i}`] = Number(g.grupo); return `(:codigo, :filial, ${i + 1}, :g${i})`; });
		await principal.query(`INSERT INTO transacoes_grupos_servico (TRANSACAO, FILIAL, ITEM, GRUPO_SERVICO) VALUES ${valores.join(', ')}`, { replacements: repl, transaction });
	}
	const gruposServico = grupos.length;
	return { id: novoId, codigo: proximo, filial: origem.filial, origemCodigo: origem.codigo, relacoesCfop: Number(relacoesCfop) || 0, gruposServico };
}

module.exports = { duplicar, colunasCopiadas, NAO_COPIAR };

const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const config = require('./config');
const calculo = require('./calculo');

/*
 * Avaliação de fornecedores: notas manuais de 1 a 5 (decisão 8 de 13/11/2026), em principal.fornecedor_avaliacao_nota,
 * uma por pedido, tipo e usuário (quem dá a nota de novo, substitui a dele).
 *   A = atendimento, dada por quem compra (ao finalizar o orçamento de compra ou em "Avaliar atendimento")
 *   C = conformidade da entrega, dada por quem recebe (ao encerrar a conferência do recebimento)
 * A obrigatoriedade vem dos parâmetros do sistema (só com a avaliação ligada).
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}, transaction = null) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db.query(sql, { replacements, transaction });

const TIPOS = {
	A: { rotulo: 'Atendimento', pergunta: 'Como foi o atendimento do fornecedor neste pedido (resposta, negociação, suporte)?', parametro: 'notaAtendimentoObrigatoria' },
	C: { rotulo: 'Conformidade da entrega', pergunta: 'Como chegou a entrega (embalagem, documentação, identificação dos produtos)?', parametro: 'notaConformidadeObrigatoria' },
};
const ESCALA = { 1: 'Péssimo', 2: 'Ruim', 3: 'Regular', 4: 'Bom', 5: 'Ótimo' };

/** Situação da nota de um tipo: { ativa, obrigatoria, pergunta, escala }. */
async function situacao(tipo) {
	const par = await config.parametros().catch(() => null);
	const t = TIPOS[tipo];
	const ativa = Boolean(par && par.ativa);
	return { tipo, ativa, obrigatoria: ativa && Boolean(par && par[t.parametro]), rotulo: t.rotulo, pergunta: t.pergunta, escala: ESCALA };
}

/**
 * Confere a nota enviada ({ nota, observacao } ou nada). Devolve { nota, observacao } ou null; lança { status: 422 }
 * se a nota for inválida ou faltar sendo obrigatória.
 */
async function conferir(tipo, valor) {
	const sit = await situacao(tipo);
	const vazio = valor === undefined || valor === null || valor === '' || (typeof valor === 'object' && (valor.nota === undefined || valor.nota === null || valor.nota === ''));
	if (!sit.ativa) return null;
	if (vazio) {
		if (sit.obrigatoria) throw Object.assign(new Error(`Dê a nota de ${sit.rotulo.toLowerCase()} do fornecedor (de 1 a 5): ela é obrigatória pelos parâmetros da avaliação de fornecedores.`), { status: 422, campo: tipo === 'A' ? 'nota_atendimento' : 'nota_conformidade' });
		return null;
	}
	const bruto = typeof valor === 'object' ? valor.nota : valor;
	const nota = Number(bruto);
	if (!Number.isInteger(nota) || nota < 1 || nota > 5) throw Object.assign(new Error(`A nota de ${sit.rotulo.toLowerCase()} vai de 1 a 5.`), { status: 422 });
	const observacao = String((typeof valor === 'object' && valor.observacao) || '').trim();
	if (observacao.length > 255) throw Object.assign(new Error('O comentário da nota vai até 255 caracteres.'), { status: 422 });
	if (nota <= 2 && !observacao && sit.obrigatoria) throw Object.assign(new Error(`Nota ${nota} (${ESCALA[nota].toLowerCase()}): conte em poucas palavras o que aconteceu.`), { status: 422 });
	return { nota, observacao };
}

/** Grava (ou substitui) a nota do usuário para o pedido. */
async function gravar({ fornecedor, pedido, tipo, nota, observacao = '', usuario }, transaction = null) {
	if (!TIPOS[tipo]) throw Object.assign(new Error('Tipo de nota inválido.'), { status: 422 });
	await executar(`INSERT INTO ${PRI()}.fornecedor_avaliacao_nota (FORNECEDOR, PEDIDO, TIPO, NOTA, OBSERVACAO, USUARIO, DATA)
		VALUES (:fornecedor, :pedido, :tipo, :nota, :observacao, :usuario, NOW())
		ON DUPLICATE KEY UPDATE FORNECEDOR = VALUES(FORNECEDOR), NOTA = VALUES(NOTA), OBSERVACAO = VALUES(OBSERVACAO), DATA = NOW()`,
	{ fornecedor: Number(fornecedor) || 0, pedido: Number(pedido) || 0, tipo, nota, observacao: String(observacao || '').slice(0, 255), usuario: Number(usuario) || 0 }, transaction);
}

/** Notas do pedido, com o nome de quem deu. */
async function doPedido(pedido) {
	const linhas = await consultar(`SELECT n.ID id, n.TIPO tipo, n.NOTA nota, n.OBSERVACAO observacao, n.USUARIO usuario,
			TRIM(COALESCE(v.NOME, '')) usuario_nome, DATE_FORMAT(n.DATA, '%Y-%m-%d %H:%i') data
		FROM ${PRI()}.fornecedor_avaliacao_nota n LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = n.USUARIO
		WHERE n.PEDIDO = :pedido ORDER BY n.TIPO, n.DATA`, { pedido: Number(pedido) || 0 }).catch(() => []);
	return linhas.map((l) => ({ ...l, nota: Number(l.nota), usuario: Number(l.usuario), rotulo: (TIPOS[l.tipo] || {}).rotulo || l.tipo, escala: ESCALA[Number(l.nota)] || '' }));
}

/** Recalcula o fornecedor em segundo plano (o contexto da empresa segue no setImmediate). */
function recalcularDepois(fornecedor, desde) {
	setImmediate(() => calculo.recalcularFornecedor(fornecedor, desde).catch((e) => console.error('[avaliacao_fornecedor] recálculo do fornecedor:', e.message)));
}

module.exports = { TIPOS, ESCALA, situacao, conferir, gravar, doPedido, recalcularDepois };

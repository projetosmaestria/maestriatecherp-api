const jwt = require('jsonwebtoken');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Desconto máximo do vendedor (pedido de 05/11/2026, retomado em 24/11/2026). Só do SAX Web e do aplicativo: o SAX
 * desktop não tem limite por vendedor (tem o do produto/tabela/unidade, o da forma de pagamento e o teto de bloq_venda,
 * que continuam em services/precos/venda.js).
 *
 * - Parâmetros da empresa em principal.empresa_parametros (Empresas > Parâmetros da empresa > Regras das telas > Vendas;
 *   catálogo utils/parametros_catalogo.js; script scripts_banco/script_desconto_vendedor.sql):
 *     desconto_vendedor_ativo   S/N (padrão N) — sem ele nada muda
 *     desconto_vendedor_maximo  % (padrão 0)
 *   Sem o script (coluna ou tabela inexistente), vale desligado.
 * - Desconto do item = 1 − líquido por unidade ÷ preço do cliente (o da tabela já com os descontos automáticos do
 *   cliente e da forma, services/precos/venda.js). Entra o desconto geral rateado e o unitário digitado abaixo do preço;
 *   os descontos automáticos não contam. Item sem preço na tabela fica fora (o UNIT_ZERADO é que barra o zero).
 * - Acima do limite o orçamento é salvo; finalizar exige a autorização de quem tem a 017.14 (supervisor passa), dada
 *   com o usuário e a senha dele (POST /pedidos_venda/autorizacao_desconto). A autorização é um código assinado, sem
 *   tabela nova: vale 30 minutos, só para quem pediu, aquele orçamento (0 = novo) e até o % autorizado. Quem autorizou
 *   fica na auditoria ao autorizar e de novo ao finalizar. Quem tem a 017.14 (e o supervisor) não tem o limite.
 */

const TIPO = 'autorizacao_desconto';
const VALIDADE = '30m';
const num = (v) => Number(v) || 0;
const arred2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const sim = (v) => String(v ?? '').trim().toUpperCase() === 'S';

/** Parâmetro da empresa: { ativo, limite }. Empresa sem linha, sem filial ou banco sem o script = desligado. */
async function parametro(filial, { transaction = null } = {}) {
	const desligado = { ativo: false, limite: 0 };
	if (!(Number(filial) > 0)) return desligado;
	try {
		const [l] = await db_principal.query(
			`SELECT desconto_vendedor_ativo a, desconto_vendedor_maximo m FROM ${bancoEmpresa.prefixo()}_principal.empresa_parametros WHERE empresa_id = :filial`,
			{ type: QueryTypes.SELECT, replacements: { filial: Number(filial) }, transaction },
		);
		if (!l || !sim(l.a)) return desligado;
		return { ativo: true, limite: Math.min(100, Math.max(0, arred2(l.m))) };
	} catch (e) {
		if (/Unknown column|doesn't exist/i.test(String(e && e.message))) return desligado;
		throw e;
	}
}

/**
 * Desconto do vendedor no item, em % com 2 casas (pura), ou null quando não se aplica (sem preço na tabela, sem
 * quantidade). `preco` = resposta de services/precos/venda.js (unitario, desconto_perc, sem_preco).
 */
function descontoDoItem({ preco, quantidade, bruto, desconto }) {
	if (!preco || preco.sem_preco || !(num(quantidade) > 0)) return null;
	const referencia = num(preco.unitario) * (1 - (num(preco.desconto_perc) / 100));
	if (!(referencia > 0)) return null;
	const liquido = (num(bruto) - num(desconto)) / num(quantidade);
	return arred2(Math.max(0, (1 - (liquido / referencia)) * 100));
}

/**
 * Itens acima do limite (pura): [{ tipo: 'produto'|'servico', codigo, sequencia, desconto_perc }] e o maior %.
 * Cada item: { produto|servico, sequencia, quantidade, bruto, desconto, preco }.
 */
function excedidos(limite, { produtos = [], servicos = [] }) {
	const itens = [];
	const conferir = (tipo, codigo, item) => {
		const perc = descontoDoItem(item);
		if (perc !== null && perc > num(limite) + 1e-9) itens.push({ tipo, codigo: Number(codigo), sequencia: Number(item.sequencia) || null, desconto_perc: perc });
	};
	produtos.forEach((p) => conferir('produto', p.produto, p));
	servicos.forEach((s) => conferir('servico', s.servico, s));
	return { itens, maior: itens.reduce((m, i) => Math.max(m, i.desconto_perc), 0) };
}

/** Código da autorização (não guarda nada no banco). */
function assinar({ usuario, orcamento = 0, supervisor, apelido, perc }) {
	return jwt.sign({ t: TIPO, u: Number(usuario) || 0, o: Number(orcamento) || 0, s: Number(supervisor) || 0, sa: apelido || '', m: arred2(perc), e: bancoEmpresa.prefixo() },
		process.env.SECRET, { expiresIn: VALIDADE });
}

/** Lê a autorização; null se inválida, vencida, de outra empresa, de outro usuário ou de outro orçamento. */
function ler(token, { usuario, orcamento = 0 }) {
	if (!token || typeof token !== 'string') return null;
	try {
		const d = jwt.verify(token, process.env.SECRET);
		if (!d || d.t !== TIPO || d.e !== bancoEmpresa.prefixo() || Number(d.u) !== Number(usuario) || Number(d.o) !== (Number(orcamento) || 0)) return null;
		return d;
	} catch (e) {
		return null;
	}
}

/** Percentual no formato brasileiro, sem zeros à direita (3 → "3", 2,5 → "2,5"). */
const pct = (v) => arred2(v).toFixed(2).replace('.', ',').replace(/,?0+$/, '') || '0';

/** Lista dos itens acima do limite para as mensagens ("produto 4 - Cimento (item 1): 7,5%"; a descrição, quando lida). */
const textoItens = (itens) => itens.map((i) => `${i.tipo === 'servico' ? 'serviço' : 'produto'} ${i.codigo}${i.descricao ? ` - ${i.descricao}` : ''}${i.sequencia ? ` (item ${i.sequencia})` : ''}: ${pct(i.desconto_perc)}%`).join('; ');

module.exports = { TIPO, parametro, descontoDoItem, excedidos, assinar, ler, pct, textoItens };

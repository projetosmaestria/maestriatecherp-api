const db_principal = require('../../../databases/sq_principal');
const b = require('../../financeiro/baixa/banco');
const filiais = require('../../../utils/filiais_usuario');
const unidadesEstoque = require('../../estoque/unidades');
const regras = require('./regras');
const parametros = require('./parametros');
const registro = require('./registro');

/*
 * Ações sobre uma antecipação (chamado 52508): emitir a nota de débito, dispensar e cancelar.
 *
 * Emitir: a NF-e de nota de débito (transação marcada como PAGAMENTO_ANTECIPADO e série dos parâmetros da empresa) é
 * gravada pela rotina única da nota de saída (services/vendas/nota_saida/gravacao.js, com a opção notaDebito), sem
 * estoque, financeiro, crédito ou comissão. Itens: os do pedido aprovados e com saldo a faturar (sem saldo, todos os
 * aprovados), com o valor recebido rateado pelo líquido de cada item (regras.ratear), CFOP 5.949/6.949 pela UF da
 * empresa e do cliente. A pendência vira EMITIDA na mesma transação da nota. A transmissão fica para a tela da nota.
 */

const ROTULO_SITUACAO = (s) => (regras.SITUACOES[s] || s || '').toLowerCase();

/** Antecipação visível ao usuário (empresa liberada); 404 se não existe ou não é liberada. */
async function ler(id, { req = null, t = null, travar = false } = {}) {
	if (!(await parametros.instalado(t))) {
		throw new b.ErroBaixa(409, 'A nota de débito de antecipações ainda não foi instalada nesta base (peça ao suporte para aplicar o script do banco).');
	}
	const [r] = await b.consultar(`SELECT * FROM ${registro.TABELA()} WHERE ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	if (!r || (req && !(await filiais.liberada(req, r.FILIAL)))) throw new b.ErroBaixa(404, 'Antecipação não encontrada.');
	return r;
}

/** Corpo da nota de saída da nota de débito (sem gravar). Devolve { corpo, itens, problemas }. */
async function montarNota(r, { t = null } = {}) {
	const problemas = [];
	const p = await parametros.ler(r.FILIAL, t);
	if (!p.transacao || !p.serie) {
		problemas.push('Configure a transação e a série da nota de débito da empresa em Empresas > Parâmetros da empresa > Regras das telas (Faturamento).');
		return { problemas };
	}
	for (const x of [...await parametros.conferirTransacao(p.transacao, r.FILIAL, t), ...await parametros.conferirSerie(p.serie, r.FILIAL, t)]) {
		problemas.push(`Nos parâmetros da empresa, ${x}`);
	}
	const [pedido] = await b.consultar(`SELECT CODIGO, FILIAL, CLIENTE FROM ${b.PRI()}.cad_orca WHERE CODIGO = :c`, { c: Number(r.ORCAMENTO_ID) || 0 }, t);
	if (!pedido) problemas.push(`O pedido ${r.ORCAMENTO_ID} da antecipação não existe mais.`);
	if (problemas.length) return { problemas };
	const linhas = await b.consultar(`SELECT PRODUTO, SEQUENCIA, QUANTIDADE, QTDE_MOV, UNITARIO, DESCONTO, APROVADO, UNIDADE, ITEM_UNID
		FROM ${b.PRI()}.pro_orca WHERE ORCAMENTO = :c ORDER BY SEQUENCIA`, { c: Number(pedido.CODIGO) }, t);
	// Itens com saldo a faturar; pedido já faturado por inteiro (venda saiu depois do prazo): todos os aprovados
	let itens = regras.itensComSaldo(linhas);
	if (!itens.length) itens = regras.itensComSaldo(linhas.map((l) => ({ ...l, QTDE_MOV: 0 })));
	const valor = regras.valorNota(r);
	const rateio = regras.ratear(valor, itens);
	if (!rateio.length) return { problemas: [`O pedido ${pedido.CODIGO} não tem produtos aprovados com valor para a nota de débito.`] };
	const [emp] = await b.consultar(`SELECT ESTADO FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: Number(r.FILIAL) }, t);
	const [cli] = await b.consultar(`SELECT ESTADO FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: Number(r.CLIENTE) }, t);
	const cfop = regras.cfop(emp && emp.ESTADO, cli && cli.ESTADO);
	// Unidade do item do pedido (ITEM de unid_prod) → id da unidade, para a nota sair na mesma unidade do pedido
	const unidades = await unidadesEstoque.doProdutos(db_principal, rateio.map((i) => i.produto), { uso: 'saida', transaction: t });
	const produtos = rateio.map((i) => {
		const u = (unidades.get(i.produto) || []).find((x) => Number(x.item) === Number(i.linha.ITEM_UNID));
		return {
			produto: i.produto, quantidade: i.quantidade, valor_unitario: i.unitario, desconto: i.desconto, cfop,
			...(u ? { unidade_id: u.id } : { unidade: regras.texto(i.linha.UNIDADE) }),
		};
	});
	const corpo = {
		filial: Number(r.FILIAL), transacao: p.transacao, serie: p.serie, destinatario: { tipo: 'C', codigo: Number(r.CLIENTE) }, produtos,
		observacoes: `Nota de débito de pagamento antecipado referente ao pedido ${pedido.CODIGO}: recebimento de R$ ${b.moeda(r.VALOR)} em ${b.dataBr(regras.dataIso(r.DATA_RECEBIMENTO))}`
			+ (valor < b.r2(r.VALOR) ? `, dos quais R$ ${b.moeda(b.r2(r.VALOR) - valor)} já faturados em até 5 dias; nota de débito de R$ ${b.moeda(valor)}.` : '.'),
	};
	return { corpo, itens: rateio.map((i) => ({ produto: i.produto, quantidade: i.quantidade, unitario: i.unitario, desconto: i.desconto, valor: i.valor, cfop })), problemas };
}

/** Emite a nota de débito da antecipação (1053.02 conferida pelo controller). Devolve a resposta da nota de saída. */
async function emitir(id, { req }) {
	const r = await ler(id, { req });
	if (r.SITUACAO === 'EMITIDA') throw new b.ErroBaixa(409, `A nota de débito desta antecipação já foi emitida (nota ${r.NOTA_DEBITO_ID}).`);
	if (r.SITUACAO !== 'PENDENTE') throw new b.ErroBaixa(409, `A antecipação está ${ROTULO_SITUACAO(r.SITUACAO)}: só a pendente pode ter a nota de débito emitida.`);
	const { corpo, itens, problemas } = await montarNota(r);
	if (problemas.length) throw new b.ErroBaixa(422, problemas.join(' '), problemas);
	const notaSaida = require('../nota_saida/gravacao');
	const { ErroNotaSaida } = require('../nota_saida/conferencia');
	const resposta = await notaSaida.gravar(corpo, {
		req,
		notaDebito: {
			aoGravar: async (t, nota) => {
				const agora = `${b.agora().data} ${b.agora().hora}`;
				const n = await b.executar(`UPDATE ${registro.TABELA()} SET SITUACAO = 'EMITIDA', NOTA_DEBITO_ID = :nota, MOTIVO = NULL, ATUALIZADO_EM = :agora
					WHERE ID = :id AND SITUACAO = 'PENDENTE'`, { nota: nota.nota, agora, id: r.ID }, t);
				if (!n) throw new b.ErroBaixa(409, 'A antecipação mudou enquanto a nota era gravada (já emitida, dispensada ou cancelada): atualize a tela.');
				registro.auditar(req, t, {
					id: r.ID, acao: 'A', antes: registro.paraAuditoria(r), depois: registro.paraAuditoria({ ...r, SITUACAO: 'EMITIDA', MOTIVO: '', NOTA_DEBITO_ID: nota.nota }),
					descricao: `Nota de débito ${nota.serie.nome}-${nota.numero} emitida (R$ ${b.moeda(nota.total)})`,
				});
			},
		},
	}).catch((e) => {
		// Recusa da nota de saída (conferência, numeração, impostos): mesma resposta das outras ações da tela
		if (e instanceof ErroNotaSaida) throw new b.ErroBaixa(e.status, `Nota de débito não emitida: ${e.message}`, e.erros && e.erros.length ? e.erros : [e.message]);
		throw e;
	});
	return { ...resposta, antecipacao: Number(r.ID), itens };
}

/** Dispensa a pendência (1053.03): só PENDENTE, com o motivo. */
async function dispensar(id, { motivo, req }) {
	const m = regras.motivo(motivo);
	if (m.erro) throw new b.ErroBaixa(422, m.erro, [m.erro]);
	return mudar(id, { req, para: 'DISPENSADA', motivo: m.motivo, aceitas: ['PENDENTE'] });
}

/**
 * Cancela a antecipação (1053.03), com o motivo: pendente ou dispensada; emitida só depois de a nota de débito ser
 * cancelada (409 com a nota).
 */
async function cancelar(id, { motivo, req }) {
	const m = regras.motivo(motivo);
	if (m.erro) throw new b.ErroBaixa(422, m.erro, [m.erro]);
	return mudar(id, { req, para: 'CANCELADA', motivo: m.motivo, aceitas: ['PENDENTE', 'DISPENSADA', 'EMITIDA'] });
}

async function mudar(id, { req, para, motivo, aceitas }) {
	return db_principal.transaction(async (t) => {
		const r = await ler(id, { req, t, travar: true });
		if (!aceitas.includes(r.SITUACAO)) {
			throw new b.ErroBaixa(409, `A antecipação está ${ROTULO_SITUACAO(r.SITUACAO)}: não pode ser ${para === 'DISPENSADA' ? 'dispensada' : 'cancelada'}.`);
		}
		if (r.SITUACAO === 'EMITIDA') {
			const [nf] = await b.consultar(`SELECT CODIGO, NUMERO_NF, IFNULL(CANCELADA, 'N') AS CANCELADA FROM ${b.PRI()}.cad_nf WHERE CODIGO = :c`, { c: Number(r.NOTA_DEBITO_ID) || 0 }, t);
			if (nf && String(nf.CANCELADA).toUpperCase() !== 'S') {
				throw new b.ErroBaixa(409, `A nota de débito ${nf.NUMERO_NF} (código ${nf.CODIGO}) desta antecipação está emitida: cancele ou estorne a nota de débito antes.`);
			}
		}
		const agora = `${b.agora().data} ${b.agora().hora}`;
		await b.executar(`UPDATE ${registro.TABELA()} SET SITUACAO = :para, MOTIVO = :motivo, ATUALIZADO_EM = :agora WHERE ID = :id`, { para, motivo, agora, id: r.ID }, t);
		registro.auditar(req, t, {
			id: r.ID, acao: 'A', antes: registro.paraAuditoria(r), depois: registro.paraAuditoria({ ...r, SITUACAO: para, MOTIVO: motivo }),
			descricao: `${para === 'DISPENSADA' ? 'Nota de débito dispensada' : 'Antecipação cancelada'}: ${motivo}`,
		});
		return { id: Number(r.ID), situacao: para, motivo };
	});
}

module.exports = { ler, montarNota, emitir, dispensar, cancelar };

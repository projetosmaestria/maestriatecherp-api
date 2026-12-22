const c = require('../comum');
const regras = require('./regras');
const comissao = require('./comissao');

/*
 * Finalização do lote de comissões de direitos autorais (Gerar_Pagamentos de u_consultaComissaoDireitosAutorais.pas):
 * cada comissão vira um título a pagar do autor. O estorno apaga os títulos em aberto e reabre o lote.
 *
 * Diferença de propósito: o título sai na empresa do lote (o desktop gravava sempre na empresa 1).
 */

const PRI = c.PRI;
const FIN = () => c.b.FIN();

function historico(x, lote) {
	const partes = [
		`Comissão Direitos Autorais ref.período ${c.dataLog(lote.inicio) || 'até'}${lote.inicio ? ' a' : ''} ${c.dataLog(lote.fim)} Autor: ${x.autor}-${x.autor_nome}`,
		`Produto: ${x.produto}-${x.produto_nome}`, x.projeto > 0 && `Projeto: ${x.projeto}`, x.atividade > 0 && `Atividade: ${x.atividade}`, `Lote: ${lote.lote}`,
	];
	return c.b.ascii(partes.filter(Boolean).join(', '));
}

/** Confere o título pelas regras do Contas a pagar (empresa, fornecedor, projeto, centro de custo obrigatório). */
async function conferirTitulo(titulo) {
	const { validar } = require('../../../controllers/financeiro/contas_pagar')._cadastro;
	return validar(titulo, true);
}

async function finalizar(id, corpo, { usuario, restricao } = {}) {
	const pagamento = await comissao.validarPagamento(corpo);
	const lancamento = c.data(corpo.lancamento) || c.b.agora().data;
	return c.b.emTransacao(null, async (t) => {
		const lote = await comissao.lerLote(id, { restricao, transaction: t });
		if (lote.usuario_finalizacao) throw c.erro(409, `O lote ${lote.lote} já foi finalizado em ${c.dataLog(lote.finalizacao)}.`);
		const titulos = [];
		for (const { id: codigo, lote_despesas } of await comissao.comissoesDoLote(t, lote.lote)) {
			const x = await comissao.ler(codigo, { transaction: t });
			const titulo = {
				filial: lote.empresa, documento: regras.documento({ produto_id: x.produto, autor_id: x.autor, lote: lote.lote, inicio: lote.inicio || lote.fim }), fornecedor: x.autor, valor: x.pagar,
				vencimento: pagamento.vencimento, centro_custo: pagamento.plano, depart: pagamento.centro_custo, tipo_pagamento: pagamento.tipo_pagamento, id_projeto: x.projeto, id_atividade: x.atividade, comprador: usuario,
			};
			const erros = await conferirTitulo(titulo);
			if (erros.length) throw c.erro(422, `${x.autor_nome}: ${erros.join(' ')}`, erros.map((e) => `${x.autor_nome}: ${e}`));
			const novo = await c.b.inserir(`INSERT INTO ${FIN()}.ct_pagar (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, PARCIAL, PERC_MULTA, PERC_JUROS, DATA_LANCAMENTO, DESCONTO, JUROS,
					CHAVE_MVTO, PARCELA, ACEITE, TIPO_PAGAMENTO, ID_PROJETO, ID_ATIVIDADE, COMPETENCIA, IMPRESSO, AGRUP_ORIGEM, AGRUP_DESTINO, COMPRADOR, PROVISAO)
				VALUES (:filial, :documento, :fornecedor, :valor, :vencimento, :historico, :centro_custo, 0, :depart, 'N', 0, 0, :lancamento, 0, 0, 0, 1, ' ', :tipo_pagamento, :id_projeto, :id_atividade, :competencia, 'N', 0, 0, :comprador, 'N')`, {
				...titulo, id_projeto: x.projeto || null, id_atividade: x.atividade || null, lancamento, competencia: pagamento.competencia, historico: Buffer.from(historico(x, lote), 'latin1'),
			}, t);
			await c.b.executar(`UPDATE ${PRI()}.direitosautorais_comissao SET LIG_ID_PAGAR = :novo, GEROU_PAGAMENTO = 'S' WHERE ID = :codigo`, { novo, codigo }, t);
			// O próprio título entra como despesa do autor, para não ser descontado da próxima comissão do projeto
			if (Number(lote_despesas)) {
				await c.b.executar(`INSERT INTO ${PRI()}.direitosautorais_despesas (LIG_ID_LOTEDESPESAS, LIG_ID_AUTOR, LIG_ID_PAGAR) VALUES (:lote_despesas, :autor, :novo)`, { lote_despesas, autor: x.autor, novo }, t);
			} else await comissao.gravarDespesas(t, codigo, x.autor, [novo]);
			titulos.push({ codigo: Number(novo), documento: titulo.documento, autor: x.autor_nome, valor: x.pagar });
		}
		if (!titulos.length) throw c.erro(422, 'O lote não tem comissões.');
		await c.b.executar(`UPDATE ${PRI()}.direitosautorais_lotecomissao SET DATA_FINALIZACAO = :hoje, USUARIO_FINALIZACAO = :usuario, DATA_VENCIMENTO = :vencimento, COMPETENCIA = :competencia, LIG_ID_PLANO = :plano,
			LIG_ID_TIPOPAGAMENTO = :tipo_pagamento, LIG_ID_CENTROCUSTO = :centro_custo WHERE ID_LOTE = :lote`, { ...pagamento, hoje: c.b.agora().data, usuario: Number(usuario) || 0, lote: lote.lote }, t);
		return { antes: lote, depois: await comissao.lerLote(lote.lote, { transaction: t }), titulos };
	});
}

/** Estorna a finalização: apaga os títulos em aberto e reabre o lote. Título pago ou agrupado impede (409). */
async function estornar(id, { restricao } = {}) {
	return c.b.emTransacao(null, async (t) => {
		const lote = await comissao.lerLote(id, { restricao, transaction: t });
		if (!lote.usuario_finalizacao) throw c.erro(409, 'O lote ainda não foi finalizado.');
		const comissoes = await comissao.comissoesDoLote(t, lote.lote);
		const titulos = comissoes.map((x) => Number(x.titulo)).filter(Boolean);
		if (titulos.length) {
			const presos = await c.b.consultar(`SELECT CODIGO AS codigo, TRIM(DOCUMENTO) AS documento, VALOR_PAGO AS pago FROM ${FIN()}.ct_pagar WHERE CODIGO IN (:titulos) AND (VALOR_PAGO > 0 OR AGRUP_DESTINO > 0) FOR UPDATE`, { titulos }, t);
			if (presos.length) {
				throw c.erro(409, `Há títulos pagos ou agrupados neste lote: ${presos.map((p) => `${p.codigo} (${p.documento})`).join(', ')}. Estorne o pagamento antes.`, { titulos: presos.map((p) => Number(p.codigo)) });
			}
			await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_despesas WHERE LIG_ID_PAGAR IN (:titulos)`, { titulos }, t);
			await c.b.executar(`DELETE FROM ${FIN()}.ct_pagar WHERE CODIGO IN (:titulos)`, { titulos }, t);
		}
		// Grupo de despesas criado só para o título da comissão ficou vazio: sai também
		for (const x of comissoes.filter((k) => Number(k.lote_despesas))) {
			const [resta] = await c.b.consultar(`SELECT COUNT(*) AS n FROM ${PRI()}.direitosautorais_despesas WHERE LIG_ID_LOTEDESPESAS = :lote`, { lote: x.lote_despesas }, t);
			if (Number(resta.n)) continue;
			await c.b.executar(`UPDATE ${PRI()}.direitosautorais_comissao SET LIG_ID_LOTEDESPESAS = 0 WHERE ID = :id`, { id: x.id }, t);
			await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_lotedespesas WHERE ID_LOTEDESPESAS = :lote`, { lote: x.lote_despesas }, t);
		}
		await c.b.executar(`UPDATE ${PRI()}.direitosautorais_comissao SET LIG_ID_PAGAR = 0, GEROU_PAGAMENTO = 'N' WHERE LIG_ID_LOTE = :lote`, { lote: lote.lote }, t);
		await c.b.executar(`UPDATE ${PRI()}.direitosautorais_lotecomissao SET DATA_FINALIZACAO = '0000-00-00', USUARIO_FINALIZACAO = 0 WHERE ID_LOTE = :lote`, { lote: lote.lote }, t);
		return { antes: lote, depois: await comissao.lerLote(lote.lote, { transaction: t }), titulos };
	});
}

module.exports = { historico, finalizar, estornar };

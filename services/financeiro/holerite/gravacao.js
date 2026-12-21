const b = require('../baixa/banco');
const contasPagar = require('../contas_pagar');
const consulta = require('./consulta');
const regras = require('./regras');

const { ErroHolerite } = regras;

/*
 * Gravações do cadastro de holerites, cada uma numa transação (o desktop gravava sem transação, com SQL concatenado):
 *
 *   salvar(codigo, corpo)          inclui ou altera o holerite e regrava os vencimentos/descontos (btnGravarClick do
 *                                  u_cadastroHolerite.pas). Os totais são recalculados aqui. Holerite com pagamento
 *                                  gerado não muda (o desktop desabilitava a gravação).
 *   excluir(codigo, { confirmar }) exclui o holerite com os itens (btnExcluirClick). Com título gerado: pago ou preso
 *                                  (lançamento, remessa) → 409; em aberto → 409 pedindo confirmação, e com ela o título
 *                                  é excluído junto pela mesma exclusão do Contas a pagar.
 *   estornarImportacao(codigo)     exclui todos os holerites da planilha importada que gerou este (mesma observação
 *                                  "Importação da Planilha ..."); recusa se algum já gerou pagamento.
 */

/** Motivos do Contas a pagar para não excluir o título, em uma frase. */
async function conferirExclusaoDoTitulo(titulo, t) {
	const bloqueios = await contasPagar.bloqueiosExclusao([titulo], t);
	const motivos = bloqueios.get(Number(titulo));
	if (motivos && !(motivos.length === 1 && motivos[0] === 'não encontrado')) {
		throw new ErroHolerite(409, `O título a pagar ${titulo} deste holerite ${motivos.join(' e ')}. Estorne o que for preciso no título antes.`);
	}
	return !motivos;
}

/** Exclui o título gerado; o gatilho de ct_pagar (remessa, SQLSTATE 45000) vira 409 com a mensagem dele. */
async function excluirTitulo(titulo, t) {
	try {
		await contasPagar.excluir([titulo], t);
	} catch (e) {
		if (e && (e.parent || e).sqlState === '45000') throw new ErroHolerite(409, String((e.parent || e).sqlMessage || e.message));
		throw e;
	}
}

async function gravarItens(codigo, itens, t) {
	await b.executar(`DELETE FROM ${b.FIN()}.itens_holerite WHERE LIG_ID_HOLERITE = :codigo`, { codigo }, t);
	let item = 0;
	for (const i of itens) {
		item += 1;
		await b.inserir(`INSERT INTO ${b.FIN()}.itens_holerite (LIG_ID_HOLERITE, ITEM, COD_VENC_DESC, VENCIMENTO, DESCONTO)
			VALUES (:codigo, :item, :evento, :vencimento, :desconto)`, { codigo, item, evento: i.evento, vencimento: i.vencimento, desconto: i.desconto }, t);
	}
}

/** Inclui (codigo vazio) ou altera. Devolve { antes, depois }. */
async function salvar(codigo, corpo = {}) {
	const est = await consulta.estrutura();
	return b.emTransacao(null, async (t) => {
		const antes = codigo ? await consulta.lerOuFalhar(codigo, t, { travar: true }) : null;
		if (antes && antes.titulo > 0) {
			throw new ErroHolerite(409, `O holerite ${antes.numero} já gerou o pagamento (título ${antes.titulo}). Estorne o pagamento para alterá-lo.`);
		}
		const pedidos = (Array.isArray(corpo.itens) ? corpo.itens : []).map((i) => i && i.evento);
		const dados = regras.validarCadastro(corpo, { eventos: await consulta.eventos(pedidos, t) });
		const [func] = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: dados.funcionario }, t);
		if (!func) throw new ErroHolerite(422, `Funcionário ${dados.funcionario} não encontrado.`);

		const valores = {
			funcionario: dados.funcionario, competencia: dados.competencia, salario: dados.salario_base, inss: dados.inss, fgts: dados.fgts,
			fgtsMes: dados.fgts_mes, baseIrrf: dados.base_irrf, valorIrrf: dados.valor_irrf, faixaIrrf: dados.faixa_irrf,
			vencimentos: dados.total_vencimentos, descontos: dados.total_descontos, observacao: dados.observacao,
			somar: dados.somar_salario_base ? 'S' : 'N',
		};
		let numero = antes ? antes.numero : 0;
		if (antes) {
			await b.executar(`UPDATE ${b.FIN()}.holerites SET LIG_ID_FUNC = :funcionario, COMPETENCIA = :competencia, SAL_BASE = :salario, INSS = :inss,
				FGTS = :fgts, FGTS_MES = :fgtsMes, BASE_IRRF = :baseIrrf, VALOR_IRRF = :valorIrrf, FAIXA_IRRF = :faixaIrrf, TOTAL_VENC = :vencimentos,
				TOTAL_DESC = :descontos, OBSERVACAO = :observacao${est.somar ? ', SOMAR_SAL_BASE = :somar' : ''}
				WHERE CODIGO = :numero`, { ...valores, numero }, t);
		} else {
			const cadastro = b.dataValida(corpo.data_cadastro) || b.agora().data;
			numero = await b.inserir(`INSERT INTO ${b.FIN()}.holerites (LIG_ID_FUNC, DATA_CADASTRO, COMPETENCIA, SAL_BASE, INSS, FGTS, FGTS_MES, BASE_IRRF,
				VALOR_IRRF, FAIXA_IRRF, TOTAL_VENC, TOTAL_DESC, LIG_ID_PAGAR, OBSERVACAO${est.somar ? ', SOMAR_SAL_BASE' : ''})
				VALUES (:funcionario, :cadastro, :competencia, :salario, :inss, :fgts, :fgtsMes, :baseIrrf, :valorIrrf, :faixaIrrf, :vencimentos, :descontos,
				0, :observacao${est.somar ? ', :somar' : ''})`, { ...valores, cadastro }, t);
		}
		await gravarItens(numero, dados.itens, t);
		return { antes, depois: await consulta.lerOuFalhar(numero, t) };
	});
}

/** Exclui o holerite (e o título em aberto, com `confirmar`). Devolve { holerite, titulo_excluido }. */
async function excluir(codigo, { confirmar = false } = {}) {
	await consulta.estrutura();
	return b.emTransacao(null, async (t) => {
		const h = await consulta.lerOuFalhar(codigo, t, { travar: true });
		let tituloExcluido = 0;
		if (h.titulo > 0 && h.situacao !== 'TITULO_EXCLUIDO') {
			const existe = await conferirExclusaoDoTitulo(h.titulo, t);
			if (existe && !confirmar) {
				throw new ErroHolerite(409, `O holerite ${h.numero} gerou o título a pagar ${h.titulo}, ainda em aberto. Confirme para excluir o holerite e o título junto.`,
					{ requer_confirmacao: true, titulo: h.titulo });
			}
			if (existe) tituloExcluido = h.titulo;
		}
		await b.executar(`DELETE FROM ${b.FIN()}.itens_holerite WHERE LIG_ID_HOLERITE = :codigo`, { codigo: h.numero }, t);
		const excluidos = await b.executar(`DELETE FROM ${b.FIN()}.holerites WHERE CODIGO = :codigo`, { codigo: h.numero }, t);
		if (excluidos !== 1) throw new ErroHolerite(409, 'O holerite mudou enquanto era excluído. Atualize a tela e tente de novo.');
		if (tituloExcluido) await excluirTitulo(tituloExcluido, t);
		return { holerite: h, titulo_excluido: tituloExcluido };
	});
}

/** Holerites da importação de planilha que gerou este, para a confirmação do estorno. */
async function previaImportacao(codigo) {
	const h = await consulta.lerOuFalhar(codigo);
	if (h.planilha !== 'S') {
		throw new ErroHolerite(422, 'Este holerite não foi gerado pela importação de planilha (a observação não identifica o arquivo).');
	}
	const lista = await consulta.daImportacao(h.observacao);
	return {
		observacao: h.observacao, quantidade: lista.length,
		com_pagamento: lista.filter((l) => Number(l.titulo) > 0).map((l) => ({ numero: Number(l.codigo), titulo: Number(l.titulo), funcionario_nome: String(l.funcionario_nome || '').trim() })),
	};
}

/** Estorna a importação inteira (tudo ou nada). Devolve { observacao, excluidos }. */
async function estornarImportacao(codigo) {
	await consulta.estrutura();
	return b.emTransacao(null, async (t) => {
		const h = await consulta.lerOuFalhar(codigo, t);
		if (h.planilha !== 'S') {
			throw new ErroHolerite(422, 'Este holerite não foi gerado pela importação de planilha (a observação não identifica o arquivo).');
		}
		const lista = await consulta.daImportacao(h.observacao, t, { travar: true });
		const pagos = lista.filter((l) => Number(l.titulo) > 0);
		if (pagos.length) {
			const exemplos = pagos.slice(0, 5).map((l) => `${l.codigo} (título ${l.titulo})`).join(', ');
			throw new ErroHolerite(409, `Foram gerados pagamentos para ${pagos.length} holerite(s) desta importação: ${exemplos}${pagos.length > 5 ? '…' : ''}. Estorne esses pagamentos antes; nada foi excluído.`);
		}
		const codigos = lista.map((l) => Number(l.codigo));
		await b.executar(`DELETE FROM ${b.FIN()}.itens_holerite WHERE LIG_ID_HOLERITE IN (:codigos)`, { codigos }, t);
		const excluidos = await b.executar(`DELETE FROM ${b.FIN()}.holerites WHERE CODIGO IN (:codigos) AND LIG_ID_PAGAR <= 0`, { codigos }, t);
		if (excluidos !== codigos.length) throw new ErroHolerite(409, 'Os holerites da importação mudaram enquanto eram excluídos. Atualize a tela e tente de novo.');
		return { observacao: h.observacao, excluidos: lista.map((l) => ({ numero: Number(l.codigo), funcionario: Number(l.funcionario), funcionario_nome: String(l.funcionario_nome || '').trim() })) };
	});
}

module.exports = { salvar, excluir, previaImportacao, estornarImportacao, conferirExclusaoDoTitulo, excluirTitulo };

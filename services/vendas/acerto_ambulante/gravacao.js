const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação do Acerto de Venda Ambulante (btnOkClick de CompAcertoVendaAmbulante e os botões Finalizar, Estornar e
 * Excluir do desktop), sempre numa transação com o acerto travado:
 *   - em aberto: grava o cabeçalho, as despesas (valor > 0) e os produtos vendidos (total > 0), refazendo as listas;
 *   - finalizado ou faturado: só as despesas e a observação (o saldo final é refeito com o total líquido gravado);
 *   - finalizar (em aberto → finalizado, com a data), estornar (finalizado → em aberto), excluir (só em aberto).
 * Diferenças de propósito: SQL com parâmetros (uma aspa na observação quebrava a gravação); o código do acerto novo
 * vem do INSERT (o desktop relia "o último do vendedor"); vendedor, setor, produtos e despesas são conferidos; o
 * estorno volta a data de finalização ao valor padrão da coluna, vazio (o desktop gravava 30/12/1899). Nada mexe no estoque: o faturamento continua
 * pela nota fiscal do desktop.
 */

const p2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

async function travado(id, tr) {
	const a = await consulta.cabecalho(id, tr, { travar: true });
	if (!a) throw regras.erro(404, `Acerto ${id} não encontrado.`);
	return a;
}

function recusar(acao, a, frase) {
	const motivo = regras.motivoRecusa(acao, a);
	if (motivo) throw regras.erro(409, `Não é possível ${frase} o acerto ${a.codigo}: ${motivo.charAt(0).toLowerCase()}${motivo.slice(1)}`);
}

async function conferirCabecalho(a, tr) {
	const [[vend], [setor]] = await Promise.all([
		b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :v`, { v: a.vendedor }, tr),
		b.consultar(`SELECT CODIGO FROM ${b.PRI()}.setores WHERE CODIGO = :s AND ATIVO = 'S'`, { s: a.setor }, tr),
	]);
	const problemas = [];
	if (!vend) problemas.push(`Vendedor ${a.vendedor} não encontrado.`);
	if (!setor) problemas.push(`Setor ${a.setor} não encontrado ou inativo.`);
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Refaz as despesas do acerto (só as com valor). */
async function gravarDespesas(codigo, despesas, tr) {
	await b.executar(`DELETE FROM ${b.PRI()}.comp_acerto_venda_ambulante WHERE CODIGO_ACERTO = :c`, { c: codigo }, tr);
	for (const d of despesas.filter((x) => x.valor > 0)) {
		await b.executar(`INSERT INTO ${b.PRI()}.comp_acerto_venda_ambulante (CODIGO_ACERTO, COD_DESPESA, VALOR_DESPESA) VALUES (:c, :d, :v)`, { c: codigo, d: d.codigo, v: d.valor }, tr);
	}
}

/** Refaz os produtos do acerto (só os vendidos: total > 0). */
async function gravarProdutos(codigo, linhas, tr) {
	await b.executar(`DELETE FROM ${b.PRI()}.prod_acerto_venda_ambulante WHERE CODIGO_ACERTO = :c`, { c: codigo }, tr);
	for (const l of linhas.filter((x) => x.total > 0)) {
		await b.executar(`INSERT INTO ${b.PRI()}.prod_acerto_venda_ambulante (CODIGO_ACERTO, COD_PRODUTO, QUANTIDADE_PROD, SALDO, PRECO_UNIT, DESCONTO, TOTAL_PROD)
			VALUES (:c, :p, :contagem, :quantidade, :preco, :desconto, :total)`, { c: codigo, p: l.produto, contagem: l.contagem, quantidade: l.quantidade, preco: l.preco, desconto: l.desconto, total: l.total }, tr);
	}
}

/**
 * Grava o acerto (novo sem `id`). Em aberto, tudo; finalizado ou faturado, só despesas e observação.
 * Devolve { codigo, antes, depois, avisos }.
 */
async function gravar(id, dados) {
	return b.emTransacao(null, async (tr) => {
		const gravado = id ? await travado(id, tr) : null;
		const despesasCadastro = await consulta.despesasCadastradas(tr);
		if (gravado && gravado.situacao !== 'A') return gravarSoDespesas(gravado, dados, despesasCadastro, tr);
		const a = regras.normalizarAcerto(dados);
		await conferirCabecalho(a, tr);
		const setor = await consulta.produtosDoSetor(a.setor, gravado ? gravado.codigo : 0, tr);
		const calc = regras.conferirProdutos(a, setor, despesasCadastro);
		const v = {
			vendedor: a.vendedor, setor: a.setor, data: a.data, observacao: a.observacao, total_produtos: calc.total_produtos,
			total_descontos: calc.total_descontos, total_liquido: calc.total_liquido, saldo_final: calc.saldo_final,
		};
		let codigo = gravado ? gravado.codigo : 0;
		if (gravado) {
			await b.executar(`UPDATE ${b.PRI()}.acerto_venda_ambulante SET VENDEDOR = :vendedor, SETOR = :setor, DATA_CADASTRO = :data, OBSERVACOES = :observacao,
				TOTAL_PRODUTOS = :total_produtos, TOTAL_DESCONTOS = :total_descontos, TOTAL_LIQUIDO = :total_liquido, SALDO_FINAL = :saldo_final WHERE CODIGO = :codigo`, { ...v, codigo }, tr);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${b.PRI()}.acerto_venda_ambulante (VENDEDOR, SETOR, TOTAL_PRODUTOS, TOTAL_DESCONTOS, TOTAL_LIQUIDO, SALDO_FINAL,
				DATA_CADASTRO, SITUACAO, OBSERVACOES) VALUES (:vendedor, :setor, :total_produtos, :total_descontos, :total_liquido, :saldo_final, :data, 'A', :observacao)`, v, tr));
		}
		await gravarDespesas(codigo, a.despesas, tr);
		await gravarProdutos(codigo, calc.linhas, tr);
		return { codigo, antes: gravado, depois: await consulta.cabecalho(codigo, tr), avisos: calc.preco_zerado ? ['Existe(m) produto(s) com o preço zerado.'] : [] };
	});
}

/** Finalizado ou faturado: só despesas e observação; o saldo final é refeito com o total líquido gravado. */
async function gravarSoDespesas(gravado, dados, despesasCadastro, tr) {
	const a = regras.normalizarAcerto({ ...dados, data: gravado.data, vendedor: gravado.vendedor, setor: gravado.setor, produtos: [] });
	const sinais = new Map(despesasCadastro.map((x) => [x.codigo, x.sinal]));
	const desconhecidas = a.despesas.filter((x) => !sinais.has(x.codigo)).map((x) => x.codigo);
	if (desconhecidas.length) throw regras.erro(422, `Despesa(s) não cadastrada(s): ${desconhecidas.join(', ')}.`);
	const outros = a.despesas.reduce((s, d) => s + (sinais.get(d.codigo) === 'N' ? -1 : 1) * d.valor, 0);
	const saldo = regras.r2(gravado.total_liquido + outros);
	await b.executar(`UPDATE ${b.PRI()}.acerto_venda_ambulante SET OBSERVACOES = :o, SALDO_FINAL = :s WHERE CODIGO = :c`, { o: a.observacao, s: saldo, c: gravado.codigo }, tr);
	await gravarDespesas(gravado.codigo, a.despesas, tr);
	return { codigo: gravado.codigo, antes: gravado, depois: await consulta.cabecalho(gravado.codigo, tr), avisos: [] };
}

/** Finaliza o acerto em aberto. */
async function finalizar(id) {
	return b.emTransacao(null, async (tr) => {
		const a = await travado(id, tr);
		recusar('finalizar', a, 'finalizar');
		await b.executar(`UPDATE ${b.PRI()}.acerto_venda_ambulante SET SITUACAO = 'I', DATA_FINALIZADA = :d WHERE CODIGO = :c`, { d: agora(), c: a.codigo }, tr);
		return { antes: a, depois: await consulta.cabecalho(a.codigo, tr) };
	});
}

/** Estorna a finalização (o faturado não volta). */
async function estornar(id) {
	return b.emTransacao(null, async (tr) => {
		const a = await travado(id, tr);
		recusar('estornar', a, 'estornar');
		await b.executar(`UPDATE ${b.PRI()}.acerto_venda_ambulante SET SITUACAO = 'A', DATA_FINALIZADA = DEFAULT(DATA_FINALIZADA) WHERE CODIGO = :c`, { c: a.codigo }, tr);
		return { antes: a, depois: await consulta.cabecalho(a.codigo, tr) };
	});
}

/** Exclui o acerto em aberto (com as despesas e os produtos). */
async function excluir(id) {
	return b.emTransacao(null, async (tr) => {
		const a = await travado(id, tr);
		recusar('excluir', a, 'excluir');
		await b.executar(`DELETE FROM ${b.PRI()}.comp_acerto_venda_ambulante WHERE CODIGO_ACERTO = :c`, { c: a.codigo }, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.prod_acerto_venda_ambulante WHERE CODIGO_ACERTO = :c`, { c: a.codigo }, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.acerto_venda_ambulante WHERE CODIGO = :c`, { c: a.codigo }, tr);
		return a;
	});
}

module.exports = { gravar, finalizar, estornar, excluir };

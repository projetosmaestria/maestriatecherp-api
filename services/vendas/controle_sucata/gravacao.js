const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const t = require('./tabelas');

/*
 * Gravação do Controle de Sucata (TLancamentoSucata e os botões/menus da consulta do desktop), sempre numa transação
 * com o lançamento travado:
 *   - lançamento direto: incluído e alterado sem aceite, como o desktop (alterar volta o aceite para "não");
 *   - excluir: só o direto ainda não aceito, com os itens (o desktop deixava os itens órfãos);
 *   - alterar o vencimento: qualquer lançamento sem título baixado (o vencimento original fica guardado);
 *   - aceitar / estornar o aceite: só marca (a sucata não tem saldo no cadastro do cliente).
 * Diferença de propósito: com conta a pagar/receber vinculada, alterar e excluir são recusados (ver regras.situacao).
 * A geração do financeiro (conta a pagar/receber) continua no SAX desktop.
 * Cada função devolve o que o controller grava no log (texto do log do desktop e antes/depois para o histórico).
 */

const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const p2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

async function conferirCadastros(l, tr) {
	const [[empresa], [cliente], vendedor] = await Promise.all([
		b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :e`, { e: l.empresa }, tr),
		b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: l.cliente }, tr),
		l.vendedor ? b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :v`, { v: l.vendedor }, tr) : [{ CODIGO: 0 }],
	]);
	if (!empresa) throw regras.erro(422, `Empresa ${l.empresa} não encontrada.`);
	if (!cliente) throw regras.erro(422, `Cliente ${l.cliente} não encontrado.`);
	if (!vendedor[0]) throw regras.erro(422, `Vendedor ${l.vendedor} não encontrado.`);
}

async function travado(id, usuario, tr) {
	const l = await consulta.lancamento(id, tr, { travar: true });
	if (!l || !regras.filialLiberada(usuario.filiais, l.empresa)) throw regras.erro(404, 'Lançamento não encontrado.');
	consulta.conferirVendedor(usuario, l.vendedor);
	return l;
}

function recusar(acao, l, frase) {
	const motivo = regras.motivoRecusa(acao, l);
	if (motivo) throw regras.erro(409, `Não é possível ${frase} ${l.id}: ${motivo.charAt(0).toLowerCase()}${motivo.slice(1)}`);
}

/** Valores antigos do que mudou, no formato do log do desktop. */
function diferencasDesktop(antes, depois) {
	const campos = [['descricao', 'DESCRICAO'], ['movimento', 'TIPO MOVIMENTO'], ['valor', 'VALOR', moeda], ['data', 'DATA LANCAMENTO', dataBr],
		['observacao', 'OBSERVACAO'], ['vendedor', 'VENDEDOR'], ['cliente', 'CLIENTE'], ['empresa', 'EMPRESA']];
	return campos.filter(([k]) => String(antes[k]) !== String(depois[k])).map(([k, r, f]) => `${r} = ${f ? f(antes[k]) : antes[k]}; `).join('');
}

/** Inclui (sem `id`) ou altera o lançamento direto. Devolve { id, antes, depois, logs }. */
async function gravar(id, dados, usuario) {
	const novo = regras.normalizarLancamento(dados);
	if (!regras.filialLiberada(usuario.filiais, novo.empresa)) {
		throw regras.erro(422, `A empresa ${novo.empresa} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	return b.emTransacao(null, async (tr) => {
		const gravado = id ? await travado(id, usuario, tr) : null;
		if (gravado) recusar('alterar', gravado, 'alterar o lançamento');
		await conferirCadastros(novo, tr);
		const cotacao = novo.valor_cotacao || ((await consulta.cotacaoAtual(tr)) || {}).valor || 0;
		const v = {
			empresa: novo.empresa, cliente: novo.cliente, vendedor: novo.vendedor || null, movimento: novo.movimento, quantidade: novo.quantidade,
			valor: novo.valor, cotacao, utilizar: novo.utilizar_cotacao ? 'S' : 'N', data: novo.data, vencimento: novo.vencimento,
			descricao: novo.descricao, observacao: novo.observacao, usuario: usuario.codigo || null, data_hora: agora(),
		};
		let codigo = gravado ? gravado.id : 0;
		if (gravado) {
			await b.executar(`UPDATE ${b.PRI()}.lancamento_sucata SET EMPRESA_ID = :empresa, CLIENTE_ID = :cliente, USUARIO_VENDEDOR_ID = :vendedor,
				TIPO_MOVIMENTO = :movimento, QUANTIDADE = :quantidade, VALOR = :valor, VALOR_COTACAO = :cotacao, UTILIZAR_COTACAO = :utilizar,
				DATA_LANCAMENTO = :data, DATA_FATURAMENTO = :data, DATA_VENCIMENTO_ALTERADO = :vencimento, DESCRICAO = :descricao,
				OBSERVACAO = :observacao, ACEITE = 'N', USUARIO_ID = :usuario, DATA_HORA_LANCAMENTO = :data_hora WHERE ID = :id`, { ...v, id: codigo }, tr);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${b.PRI()}.lancamento_sucata (EMPRESA_ID, FATURAMENTO_ID, TIPO_DOCUMENTO, CLIENTE_ID,
				USUARIO_VENDEDOR_ID, TIPO_MOVIMENTO, DATA_LANCAMENTO, QUANTIDADE, VALOR, VALOR_COTACAO, DESCRICAO, OBSERVACAO, DATA_FATURAMENTO,
				ACEITE, USUARIO_ID, DATA_HORA_LANCAMENTO, DATA_VENCIMENTO_ORIGINAL, DATA_VENCIMENTO_ALTERADO, UTILIZAR_COTACAO)
				VALUES (:empresa, NULL, '${t.LANCAMENTO_DIRETO}', :cliente, :vendedor, :movimento, :data, :quantidade, :valor, :cotacao, :descricao,
				:observacao, :data, 'N', :usuario, :data_hora, :vencimento, :vencimento, :utilizar)`, v, tr));
		}
		const depois = await consulta.lancamento(codigo, tr);
		const logs = [`LANCAMENTO DE CONTROLE DE SUCATA MANUAL. ${novo.descricao} - ${novo.movimento} - Vendedor: ${novo.vendedor} - ${moeda(novo.valor)}`];
		if (gravado) logs.push(`ALTERADO O LANCAMENTO DE CONTROLE DE SUCATA ID = ${codigo}; ${diferencasDesktop(gravado, depois)}`);
		return { id: codigo, antes: gravado, depois, logs };
	});
}

/** Exclui o lançamento direto não aceito e os itens. Devolve { antes, logs }. */
async function excluir(id, usuario) {
	return b.emTransacao(null, async (tr) => {
		const l = await travado(id, usuario, tr);
		recusar('excluir', l, 'excluir o lançamento');
		await b.executar(`DELETE FROM ${b.PRI()}.item_lancamento_sucata WHERE LANCAMENTO_SUCATA_ID = :id`, { id: l.id }, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.lancamento_sucata WHERE ID = :id`, { id: l.id }, tr);
		return {
			antes: l,
			logs: [`EXCLUSÃO DO LANCAMENTO DE CONTROLE DE SUCATA ID = ${l.id}; DESCRICAO = ${l.descricao}; TIPO MOVIMENTO = ${l.movimento}; VALOR = ${moeda(l.valor)}; DATA LANCAMENTO = ${dataBr(l.data)}; OBSERVACAO = ${l.observacao}; VENDEDOR = ${l.vendedor}; EMPRESA = ${l.empresa}; `],
		};
	});
}

/** Altera o vencimento (DATA_VENCIMENTO_ALTERADO). Devolve { antes, depois, logs }. */
async function alterarVencimento(id, data, usuario) {
	const vencimento = regras.dataIso(data);
	if (!vencimento) throw regras.erro(422, 'Informe o vencimento.');
	return b.emTransacao(null, async (tr) => {
		const l = await travado(id, usuario, tr);
		recusar('alterar_vencimento', l, 'alterar o vencimento do lançamento');
		await b.executar(`UPDATE ${b.PRI()}.lancamento_sucata SET DATA_VENCIMENTO_ALTERADO = :v WHERE ID = :id`, { v: vencimento, id: l.id }, tr);
		return {
			antes: l, depois: await consulta.lancamento(l.id, tr),
			logs: [`ALTERAÇÃO DE VENCIMENTO NO CONTROLE DE SUCATA. ${l.descricao} - ${l.movimento} - Vendedor: ${l.vendedor} - ${moeda(l.valor)}`],
		};
	});
}

const ACOES = {
	aceitar: { valor: 'S', log: 'ACEITE DO LANCAMENTO' },
	estornar_aceite: { valor: 'N', log: 'ESTORNO ACEITE DO LANCAMENTO' },
};

/** Aceite em lote (ids em ordem crescente). Devolve { feitos: [{ id, antes, depois }], ignorados: [{ id, motivo }], logs }. */
async function aplicar(acao, ids, usuario) {
	const def = ACOES[acao];
	if (!def) throw regras.erro(404, 'Ação desconhecida.');
	const lista = regras.codigos(ids).sort((x, y) => x - y);
	return b.emTransacao(null, async (tr) => {
		const feitos = [];
		const ignorados = [];
		const logs = [];
		for (const id of lista) {
			let l;
			try {
				l = await travado(id, usuario, tr);
			} catch (e) {
				ignorados.push({ id, motivo: e.message }); continue;
			}
			const motivo = regras.motivoRecusa(acao, l);
			if (motivo) { ignorados.push({ id, motivo }); continue; }
			await b.executar(`UPDATE ${b.PRI()}.lancamento_sucata SET ACEITE = :v WHERE ID = :id`, { v: def.valor, id }, tr);
			logs.push(`${def.log} DE CONTROLE DE SUCATA ID = ${id}; DESCRICAO = ${l.descricao}; VENDEDOR = ${l.vendedor}; EMPRESA = ${l.empresa}; `);
			feitos.push({ id, antes: l, depois: await consulta.lancamento(id, tr) });
		}
		return { feitos, ignorados, logs };
	});
}

module.exports = { gravar, excluir, alterarVencimento, aplicar };

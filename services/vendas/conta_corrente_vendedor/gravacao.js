const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const t = require('./tabelas');

/*
 * Gravação da Conta Corrente do Vendedor (TLancamentoContaCorrente e os menus da consulta do desktop), sempre numa
 * transação com o lançamento travado:
 *   - lançamento direto: incluído e alterado sem aceite (como o desktop); só antes do aceite é alterado ou excluído;
 *   - aceitar: marca o aceite e soma o efeito no saldo do vendedor (cad_vend.SALDO_CONTA_CORRENTE);
 *   - estornar o aceite: desmarca e desfaz o efeito (só antes da verificação financeira);
 *   - verificação financeira e o estorno: só marcam/desmarcam.
 * As ações em lote seguem o desktop: o lançamento que não permite a ação fica de fora (aqui com o motivo).
 * Diferença de propósito: o desktop, ao excluir um lançamento direto (que só pode ser excluído antes do aceite),
 * estornava do saldo do vendedor um valor que nunca tinha sido somado; aqui a exclusão não mexe no saldo.
 * Cada função devolve o que o controller grava no log (texto do log do desktop e antes/depois para o histórico).
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const p2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

async function conferirCadastros(l, transacao) {
	const [[empresa], [vendedor]] = await Promise.all([
		b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :e`, { e: l.empresa }, transacao),
		b.consultar(`SELECT CODIGO, TRIM(APELIDO) AS APELIDO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :v`, { v: l.vendedor }, transacao),
	]);
	if (!empresa) throw regras.erro(422, `Empresa ${l.empresa} não encontrada.`);
	if (!vendedor) throw regras.erro(422, `Vendedor ${l.vendedor} não encontrado.`);
	return { vendedorTexto: `${vendedor.CODIGO}/${vendedor.APELIDO || ''}` };
}

/** Saldo atual do vendedor (travado na transação). */
async function saldoDoVendedor(vendedor, transacao) {
	const [v] = await b.consultar(`SELECT COALESCE(SALDO_CONTA_CORRENTE, 0) AS saldo, TRIM(APELIDO) AS apelido FROM ${b.PUB()}.cad_vend WHERE CODIGO = :v FOR UPDATE`, { v: vendedor }, transacao);
	return v ? { saldo: r2(v.saldo), texto: `${vendedor}/${v.apelido || ''}` } : null;
}

/** Soma `delta` no saldo do vendedor. Devolve o texto do log do desktop (ATUALIZAÇÃO/ESTORNO DO SALDO ...). */
async function moverSaldo(l, delta, estorno, transacao) {
	const v = await saldoDoVendedor(l.vendedor, transacao);
	if (!v || !delta) return '';
	await b.executar(`UPDATE ${b.PUB()}.cad_vend SET SALDO_CONTA_CORRENTE = COALESCE(SALDO_CONTA_CORRENTE, 0) + :delta WHERE CODIGO = :v`, { delta, v: l.vendedor }, transacao);
	return `${estorno ? 'ESTORNO' : 'ATUALIZAÇÃO'} DO SALDO DA CONTA CORRENTE DO VENDEDOR ${v.texto} SALDO ANTERIOR: ${moeda(v.saldo)} - ${l.descricao} - ${l.movimento} - ${moeda(l.valor)}`;
}

/** Inclui (sem `id`) ou altera o lançamento direto. Devolve { id, antes, depois, logs }. */
async function gravar(id, dados, usuario) {
	const novo = regras.normalizarLancamento(dados);
	return b.emTransacao(null, async (tr) => {
		const gravado = id ? await consulta.lancamento(id, tr, { travar: true }) : null;
		if (id) {
			await consulta.conferirAcesso(usuario, gravado);
			const motivo = regras.motivoRecusa('alterar', gravado);
			if (motivo) throw regras.erro(409, `Não é possível alterar o lançamento ${id}: ${motivo.toLowerCase()}`);
		}
		const { vendedorTexto } = await conferirCadastros(novo, tr);
		const valores = {
			empresa: novo.empresa, vendedor: novo.vendedor, movimento: novo.movimento, valor: novo.valor, data: novo.data,
			descricao: novo.descricao, observacao: novo.observacao, usuario: usuario.codigo, data_hora: agora(),
		};
		let codigo = gravado ? gravado.id : 0;
		if (gravado) {
			await b.executar(`UPDATE ${b.PRI()}.lancamento_conta_corrente SET EMPRESA_ID = :empresa, USUARIO_VENDEDOR_ID = :vendedor,
				TIPO_MOVIMENTO = :movimento, VALOR = :valor, DATA_LANCAMENTO = :data, DATA_FATURAMENTO = :data, DESCRICAO = :descricao,
				OBSERVACAO = :observacao, USUARIO_ID = :usuario, DATA_HORA_LANCAMENTO = :data_hora WHERE ID = :id`, { ...valores, id: codigo }, tr);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${b.PRI()}.lancamento_conta_corrente (EMPRESA_ID, FATURAMENTO_ID, TIPO_DOCUMENTO, CLIENTE_ID,
				FORNECEDOR_TRANSPORTADOR_ID, USUARIO_VENDEDOR_ID, TIPO_MOVIMENTO, DATA_LANCAMENTO, DATA_FATURAMENTO, VALOR, DESCRICAO, OBSERVACAO,
				ACEITE, VERIFICACAO_FINANCEIRA, USUARIO_ID, DATA_HORA_LANCAMENTO)
				VALUES (:empresa, NULL, '${t.LANCAMENTO_DIRETO}', NULL, NULL, :vendedor, :movimento, :data, :data, :valor, :descricao, :observacao,
				'N', 'N', :usuario, :data_hora)`, valores, tr));
		}
		const depois = await consulta.lancamento(codigo, tr);
		const logs = [`LANCAMENTO DE CONTA CORRENTE MANUAL. SALDO ANTERIOR: ${moeda((await saldoDoVendedor(novo.vendedor, tr) || {}).saldo)}${novo.descricao} - ${novo.movimento} - ${vendedorTexto} - ${moeda(novo.valor)}`];
		if (gravado) logs.push(`ALTERADO O LANCAMENTO DE CONTA CORRENTE DO VENDEDOR ID = ${codigo}; ${diferencasDesktop(gravado, depois)}`);
		return { id: codigo, antes: gravado, depois, logs };
	});
}

/** Valores antigos do que mudou, no formato do log do desktop. */
function diferencasDesktop(antes, depois) {
	const campos = [['descricao', 'DESCRICAO'], ['movimento', 'TIPO MOVIMENTO'], ['valor', 'VALOR', moeda], ['data', 'DATA LANCAMENTO', dataBr],
		['observacao', 'OBSERVACAO'], ['vendedor', 'VENDEDOR'], ['empresa', 'EMPRESA']];
	return campos.filter(([k]) => String(antes[k]) !== String(depois[k])).map(([k, rotulo, f]) => `${rotulo} = ${f ? f(antes[k]) : antes[k]}; `).join('');
}

/** Exclui o lançamento direto ainda não aceito (e os itens). Devolve { antes, logs }. */
async function excluir(id, usuario) {
	return b.emTransacao(null, async (tr) => {
		const l = await consulta.conferirAcesso(usuario, await consulta.lancamento(id, tr, { travar: true }));
		const motivo = regras.motivoRecusa('excluir', l);
		if (motivo) throw regras.erro(409, `Não é possível excluir o lançamento ${id}: ${motivo.toLowerCase()}`);
		await b.executar(`DELETE FROM ${b.PRI()}.item_lancamento_conta_corrente WHERE LANCAMENTO_CONTA_CORRENTE_ID = :id`, { id: l.id }, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.lancamento_conta_corrente WHERE ID = :id`, { id: l.id }, tr);
		return {
			antes: l,
			logs: [`EXCLUSÃO DO LANCAMENTO DE CONTA CORRENTE DO VENDEDOR ID = ${l.id}; DESCRICAO = ${l.descricao}; TIPO MOVIMENTO = ${l.movimento}; VALOR = ${moeda(l.valor)}; DATA LANCAMENTO = ${dataBr(l.data)}; OBSERVACAO = ${l.observacao}; VENDEDOR = ${l.vendedor}; EMPRESA = ${l.empresa}; `],
		};
	});
}

/** Ações em lote: o que muda no lançamento, no saldo e o texto do log do desktop. */
const ACOES = {
	aceitar: { coluna: 'ACEITE', valor: 'S', saldo: 1, log: 'ACEITE DO LANCAMENTO' },
	estornar_aceite: { coluna: 'ACEITE', valor: 'N', saldo: -1, log: 'ESTORNO ACEITE DO LANCAMENTO' },
	verificar: { coluna: 'VERIFICACAO_FINANCEIRA', valor: 'S', saldo: 0, log: 'VERIFICAÇÃO FINANCEIRA DO LANÇAMENTO' },
	estornar_verificacao: { coluna: 'VERIFICACAO_FINANCEIRA', valor: 'N', saldo: 0, log: 'ESTORNO VERIFICAÇÃO FINANCEIRA DO LANÇAMENTO' },
};

/**
 * Aplica a ação aos lançamentos (ids em ordem crescente, para travar sempre na mesma ordem). Devolve
 * { feitos: [{ id, antes, depois }], ignorados: [{ id, motivo }], logs }.
 */
async function aplicar(acao, ids, usuario) {
	const def = ACOES[acao];
	if (!def) throw regras.erro(404, 'Ação desconhecida.');
	const lista = regras.codigos(ids).sort((x, y) => x - y);
	return b.emTransacao(null, async (tr) => {
		const feitos = [];
		const ignorados = [];
		const logs = [];
		for (const id of lista) {
			const l = await consulta.lancamento(id, tr, { travar: true });
			if (!l) { ignorados.push({ id, motivo: 'Lançamento não encontrado.' }); continue; }
			try {
				await consulta.conferirVendedor(usuario, l.vendedor);
			} catch (e) {
				ignorados.push({ id, motivo: e.message }); continue;
			}
			const motivo = regras.motivoRecusa(acao, l);
			if (motivo) { ignorados.push({ id, motivo }); continue; }
			await b.executar(`UPDATE ${b.PRI()}.lancamento_conta_corrente SET ${def.coluna} = :valor WHERE ID = :id`, { valor: def.valor, id }, tr);
			const v = await saldoDoVendedor(l.vendedor, tr);
			logs.push(`${def.log} DE CONTA CORRENTE DO VENDEDOR ID = ${id}; DESCRICAO = ${l.descricao}; VENDEDOR = ${v ? v.texto : l.vendedor}; EMPRESA = ${l.empresa}; `);
			if (def.saldo && l.valor) {
				const texto = await moverSaldo(l, r2(def.saldo * regras.efeito(l.movimento, l.valor)), def.saldo < 0, tr);
				if (texto) logs.push(texto);
			}
			feitos.push({ id, antes: l, depois: await consulta.lancamento(id, tr) });
		}
		return { feitos, ignorados, logs };
	});
}

module.exports = { gravar, excluir, aplicar, ACOES };

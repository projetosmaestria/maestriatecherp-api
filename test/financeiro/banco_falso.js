/*
 * Banco falso para os testes do serviço de baixa e do caixa/balcão: substitui consultar/executar/inserir de
 * services/financeiro/baixa/banco.js. Cada consulta é respondida pela primeira regra cujo padrão casa com o SQL;
 * as gravações (executar/inserir) ficam registradas em `gravacoes` para os testes conferirem.
 */
function criar() {
	const estado = { regras: [], gravacoes: [], proximoId: 1000 };
	const responder = (sql, repl) => {
		const r = estado.regras.find(([padrao]) => padrao.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
	};
	return {
		estado,
		quando(padrao, resposta) { estado.regras.unshift([padrao, resposta]); },
		limpar() { estado.regras = []; estado.gravacoes = []; estado.proximoId = 1000; },
		gravados(padrao) { return estado.gravacoes.filter((g) => padrao.test(g.sql)); },
		consultar: jest.fn(async (sql, repl) => responder(sql, repl || {})),
		executar: jest.fn(async (sql, repl) => { estado.gravacoes.push({ sql, repl: repl || {} }); return 1; }),
		inserir: jest.fn(async (sql, repl) => { estado.gravacoes.push({ sql, repl: repl || {} }); return estado.proximoId++; }),
	};
}

module.exports = { criar };

/*
 * Lançamentos manuais da tela Financeiro > Clientes > Créditos de clientes (services/financeiro/baixa/credito.js), sem
 * banco: novo crédito/débito com o saldo do cliente, alteração só de histórico e característica, exclusão tudo ou nada
 * (lançamento de baixa ou nota não sai) e o recálculo do saldo. Banco falso: test/financeiro/banco_falso.js.
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), __falso: falso,
	};
});

const b = require('../../services/financeiro/baixa/banco');
const credito = require('../../services/financeiro/baixa/credito');

const falso = b.__falso;
const cliente = { codigo: 55, nome: 'Cliente Teste', credito: 100, liberado: 40 };
const lancamento = (x = {}) => ({ codigo: 7, cliente: 55, valor: 30, data: '2026-11-05', historico: 'Manual', tipo: 'C', caracteristica: 'N', nota_id: 0, ...x });

function cenario({ lancamentos = [lancamento()], vinculos = [] } = {}) {
	falso.limpar();
	falso.quando(/FROM pub\.cad_clie WHERE CODIGO = :cliente/, (r) => (Number(r.cliente) === cliente.codigo ? [{ ...cliente }] : []));
	falso.quando(/FROM fin\.cred_clie cr WHERE cr\.CODIGO IN/, (r) => lancamentos.filter((l) => r.ids.includes(l.codigo)));
	falso.quando(/FROM fin\.contas_cred X LEFT JOIN fin\.ct_receb/, () => vinculos);
	falso.quando(/SUM\(IF\(CREDITO_DEBITO = 'C'/, [{ total: 70 }]);
}

test('novo crédito grava o lançamento com a característica e soma no saldo do cliente', async () => {
	cenario();
	const r = await credito.lancarManual({ cliente: 55, tipo: 'C', valor: '12.345', historico: '  Crédito de garantia  ', caracteristica: 'E' });
	const [insert] = falso.gravados(/INSERT INTO fin\.cred_clie/);
	expect(insert.repl).toMatchObject({ cliente: 55, valor: 12.35, tipo: 'C', carac: 'E', nota: 0, historico: 'Crédito de garantia', data: b.agora().data });
	expect(falso.gravados(/CREDITO = IFNULL\(CREDITO, 0\) \+ :valor/)).toHaveLength(1);
	expect(r.antes.codigo).toBe(55);
});

test('débito manual diminui o saldo e o liberado (sem deixar o liberado negativo)', async () => {
	cenario();
	await credito.lancarManual({ cliente: 55, tipo: 'D', valor: 10, historico: '' });
	expect(falso.gravados(/CREDITO = IFNULL\(CREDITO, 0\) - :valor, CRED_LIBERADO = GREATEST/)).toHaveLength(1);
});

test('dados inválidos respondem 422 com todos os problemas e não gravam nada', async () => {
	cenario();
	await expect(credito.lancarManual({ cliente: 0, tipo: 'X', valor: 0, historico: 'x'.repeat(256), caracteristica: 'Z' }))
		.rejects.toMatchObject({ status: 422, detalhes: expect.arrayContaining(['Informe o cliente', 'Informe um valor maior que zero', 'Informe se é crédito ou débito']) });
	expect(falso.estado.gravacoes).toHaveLength(0);
});

test('cliente inexistente responde 422', async () => {
	cenario();
	await expect(credito.lancarManual({ cliente: 99, tipo: 'C', valor: 5 })).rejects.toMatchObject({ status: 422 });
});

test('alterar muda só histórico e característica, sem mexer no saldo', async () => {
	cenario();
	await credito.alterarManual(7, { historico: 'Novo texto', caracteristica: 'E' });
	const [up] = falso.gravados(/UPDATE fin\.cred_clie SET HISTORICO/);
	expect(up.repl).toMatchObject({ historico: 'Novo texto', carac: 'E', codigo: 7 });
	expect(falso.gravados(/cad_clie/)).toHaveLength(0);
});

test('excluir lançamento manual devolve o saldo e apaga', async () => {
	cenario({ lancamentos: [lancamento(), lancamento({ codigo: 8, tipo: 'D', valor: 5 })] });
	const excluidos = await credito.excluirManual([7, 8]);
	expect(excluidos).toHaveLength(2);
	expect(falso.gravados(/CREDITO = IFNULL\(CREDITO, 0\) - :valor WHERE/)).toHaveLength(1); // crédito tirado
	expect(falso.gravados(/CREDITO = IFNULL\(CREDITO, 0\) \+ :valor,/)).toHaveLength(1); // débito tirado
	const [del] = falso.gravados(/DELETE FROM fin\.cred_clie/);
	expect(del.repl.ids).toEqual([7, 8]);
});

test('excluir é tudo ou nada: lançamento de nota ou de baixa responde 409 e nada é apagado', async () => {
	cenario({ lancamentos: [lancamento(), lancamento({ codigo: 9, nota_id: 321 }), lancamento({ codigo: 10 })], vinculos: [{ credito: 10, origem: 'conta', titulo: 44, cod_baixa: 3, documento: 'NF 1', filial: 1 }] });
	falso.quando(/LEFT JOIN pri\.cad_nf n/, [{ codigo: 9, nota: 321, numero: '000123', serie: 1, filial: 1, emissao: '2026-10-01', nota_id: 321 }]);
	await expect(credito.excluirManual([7, 9, 10])).rejects.toMatchObject({ status: 409, detalhes: ['Lançamento 9: gerado pela nota 000123 (exclua ou estorne a nota)', 'Lançamento 10: vinculado à baixa de NF 1 (estorne a baixa em Contas a receber)'] });
	expect(falso.gravados(/DELETE|UPDATE/)).toHaveLength(0);
});

test('recalcular grava o saldo pela soma dos lançamentos e limita o liberado', async () => {
	cenario();
	await credito.recalcular(55);
	const [up] = falso.gravados(/UPDATE pub\.cad_clie SET CREDITO = :total/);
	expect(up.repl).toEqual({ total: 70, cliente: 55 });
	expect(up.sql).toMatch(/CRED_LIBERADO = LEAST\(IFNULL\(CRED_LIBERADO, 0\), GREATEST\(:total, 0\)\)/);
});

// excluirDaNota: créditos gerados por uma nota (recálculo das comissões em services/vendas/comissao_motor)
const daNota = (x = {}) => lancamento({ nota_id: 900, historico: 'Crédito referente ao Faturamento 1-000000001, Regra Comissão:  2', ...x });

test('excluirDaNota apaga só os lançamentos da nota e devolve o saldo do cliente', async () => {
	cenario({ lancamentos: [daNota(), daNota({ codigo: 8, tipo: 'D', valor: 5 })] });
	const excluidos = await credito.excluirDaNota('T', { nota: 900, codigos: [7, 8, 7] });
	expect(excluidos.map((l) => l.codigo)).toEqual([7, 8]);
	expect(falso.gravados(/CREDITO = IFNULL\(CREDITO, 0\) - :valor WHERE/)).toHaveLength(1); // crédito tirado
	expect(falso.gravados(/CREDITO = IFNULL\(CREDITO, 0\) \+ :valor,/)).toHaveLength(1); // débito tirado
	const [del] = falso.gravados(/DELETE FROM fin\.cred_clie/);
	expect(del.sql).toMatch(/AND NOTA_ID = :nota/);
	expect(del.repl).toEqual({ ids: [7, 8], nota: 900 });
});

test('excluirDaNota sem lançamentos não grava nada', async () => {
	cenario();
	await expect(credito.excluirDaNota('T', { nota: 900, codigos: [] })).resolves.toEqual([]);
	expect(falso.estado.gravacoes).toHaveLength(0);
});

test('excluirDaNota recusa (422) lançamento de outra nota ou inexistente, sem apagar nada', async () => {
	cenario({ lancamentos: [daNota(), daNota({ codigo: 8, nota_id: 901 })] });
	await expect(credito.excluirDaNota('T', { nota: 900, codigos: [7, 8, 99] }))
		.rejects.toMatchObject({ status: 422, detalhes: ['Lançamento 8: não é da nota 900', 'Lançamento 99: não é da nota 900'] });
	expect(falso.gravados(/DELETE|UPDATE/)).toHaveLength(0);
});

test('excluirDaNota recusa (409) crédito já usado numa baixa, sem apagar nada', async () => {
	cenario({ lancamentos: [daNota(), daNota({ codigo: 8 })], vinculos: [{ credito: 8, origem: 'conta', titulo: 44, cod_baixa: 3, documento: 'NF 1', filial: 1 }] });
	await expect(credito.excluirDaNota('T', { nota: 900, codigos: [7, 8] }))
		.rejects.toMatchObject({ status: 409, detalhes: ['Lançamento 8: vinculado à baixa de NF 1 (estorne a baixa em Contas a receber)'] });
	expect(falso.gravados(/DELETE|UPDATE/)).toHaveLength(0);
});

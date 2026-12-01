/*
 * Lançamentos manuais da tela Financeiro > Fornecedores > Créditos de fornecedores
 * (services/financeiro/baixa/credito_fornecedor.js), sem banco: novo crédito/débito com o saldo do fornecedor,
 * alteração só do histórico, exclusão tudo ou nada (lançamento de baixa de pagamento não sai), o recálculo do saldo e
 * a origem "nota" pelo histórico. Banco falso: test/financeiro/banco_falso.js.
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
const credito = require('../../services/financeiro/baixa/credito_fornecedor');

const falso = b.__falso;
const fornecedor = { codigo: 31, nome: 'Fornecedor Teste', credito: 100 };
const lancamento = (x = {}) => ({ codigo: 7, fornecedor: 31, valor: 30, data: '2026-11-06', historico: 'Manual', tipo: 'C', moeda_id: null, indice_moeda: null, ...x });

function cenario({ lancamentos = [lancamento()], vinculos = [] } = {}) {
	falso.limpar();
	falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :fornecedor/, (r) => (Number(r.fornecedor) === fornecedor.codigo ? [{ ...fornecedor }] : []));
	falso.quando(/FROM fin\.cred_forn cr WHERE cr\.CODIGO IN/, (r) => lancamentos.filter((l) => r.ids.includes(l.codigo)));
	falso.quando(/FROM fin\.contas_cred X LEFT JOIN fin\.ct_pagar/, () => vinculos);
	falso.quando(/SUM\(IF\(CREDITO_DEBITO = 'C'/, [{ total: 70 }]);
}

test('novo crédito grava o lançamento em reais e soma no saldo do fornecedor', async () => {
	cenario();
	const r = await credito.lancarManual({ fornecedor: 31, tipo: 'C', valor: '12.345', historico: '  Devolução combinada  ' });
	const [insert] = falso.gravados(/INSERT INTO fin\.cred_forn/);
	expect(insert.repl).toMatchObject({ fornecedor: 31, valor: 12.35, tipo: 'C', historico: 'Devolução combinada', data: b.agora().data });
	expect(insert.sql).not.toMatch(/MOEDA_ID/);
	expect(falso.gravados(/UPDATE pub\.cad_forn SET CREDITO = IFNULL\(CREDITO, 0\) \+ :valor/)).toHaveLength(1);
	expect(r.antes.codigo).toBe(31);
});

test('débito manual diminui o saldo do fornecedor', async () => {
	cenario();
	await credito.lancarManual({ fornecedor: 31, tipo: 'D', valor: 10, historico: '' });
	expect(falso.gravados(/UPDATE pub\.cad_forn SET CREDITO = IFNULL\(CREDITO, 0\) - :valor/)).toHaveLength(1);
});

test('dados inválidos respondem 422 com todos os problemas e não gravam nada', async () => {
	cenario();
	await expect(credito.lancarManual({ fornecedor: 0, tipo: 'X', valor: 0, historico: 'x'.repeat(256) }))
		.rejects.toMatchObject({ status: 422, detalhes: expect.arrayContaining(['Informe o fornecedor', 'Informe um valor maior que zero', 'Informe se é crédito ou débito', 'O histórico deve ter até 255 caracteres']) });
	expect(falso.estado.gravacoes).toHaveLength(0);
});

test('fornecedor inexistente responde 422', async () => {
	cenario();
	await expect(credito.lancarManual({ fornecedor: 99, tipo: 'C', valor: 5 })).rejects.toMatchObject({ status: 422 });
});

test('alterar muda só o histórico, sem mexer no saldo', async () => {
	cenario();
	await credito.alterarManual(7, { historico: 'Novo texto' });
	const [up] = falso.gravados(/UPDATE fin\.cred_forn SET HISTORICO/);
	expect(up.repl).toEqual({ historico: 'Novo texto', codigo: 7 });
	expect(falso.gravados(/cad_forn/)).toHaveLength(0);
});

test('excluir devolve o saldo pelo valor de cada lançamento e apaga', async () => {
	cenario({ lancamentos: [lancamento(), lancamento({ codigo: 8, tipo: 'D', valor: 5 })] });
	const excluidos = await credito.excluirManual([7, 8]);
	expect(excluidos).toHaveLength(2);
	expect(falso.gravados(/CREDITO = IFNULL\(CREDITO, 0\) - :valor/)).toHaveLength(1); // crédito tirado
	expect(falso.gravados(/CREDITO = IFNULL\(CREDITO, 0\) \+ :valor/)).toHaveLength(1); // débito tirado
	const [del] = falso.gravados(/DELETE FROM fin\.cred_forn/);
	expect(del.repl.ids).toEqual([7, 8]);
});

test('excluir é tudo ou nada: lançamento de baixa de pagamento responde 409 e nada é apagado', async () => {
	cenario({ lancamentos: [lancamento(), lancamento({ codigo: 10, tipo: 'D' })], vinculos: [{ credito: 10, origem: 'conta', titulo: 44, cod_baixa: 3, documento: 'NF 1', filial: 1 }] });
	await expect(credito.excluirManual([7, 10])).rejects.toMatchObject({ status: 409, detalhes: ['Lançamento 10: vinculado à baixa de NF 1 (estorne a baixa em Contas a pagar)'] });
	expect(falso.gravados(/DELETE|UPDATE/)).toHaveLength(0);
});

test('recalcular grava o saldo pela soma dos lançamentos', async () => {
	cenario();
	const r = await credito.recalcular(31);
	const [up] = falso.gravados(/UPDATE pub\.cad_forn SET CREDITO = :total/);
	expect(up.repl).toEqual({ total: 70, fornecedor: 31 });
	expect(r.antes.credito).toBe(100);
});

test('origem nota pelo histórico gravado pelo desktop, sem diferença de acento ou maiúsculas', () => {
	expect(credito.ehDeNota('Crédito referente ao Faturamento 1-000000123; Fornecedor: 5/X')).toBe(true);
	expect(credito.ehDeNota('ESTORNO DO CREDITO REFERENTE A EXCLUSAO DO FATUR.: 1-000000123')).toBe(true);
	expect(credito.ehDeNota('Crédito usado para baixa do documento 123')).toBe(false);
	expect(credito.NOTA_SQL('h')).toMatch(/h LIKE 'Débito referente ao Faturamento%'/);
});

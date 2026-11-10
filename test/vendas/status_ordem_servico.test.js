/*
 * Testes da parametrização de status da ordem de serviço (services/vendas/status_ordem_servico.js), sem banco:
 * leitura da matriz, validação dos códigos, assinatura (conflito com outra gravação), gravação inteira em
 * transação só quando há diferença e o antes/depois por status para o log.
 * Rodar: npx jest test/vendas/status_ordem_servico
 */
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(),
	transaction: jest.fn(async (rotina) => rotina({ id: 'tx' })),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const publico = require('../../databases/sq_publico');
const matriz = require('../../services/vendas/status_ordem_servico');

let regras = [];
let executados = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const STATUS = [
	{ codigo: 27, descricao: 'ABERTO', cor: 255, ativo: 'S', ordem: 1 },
	{ codigo: 4, descricao: 'ORÇAMENTO', cor: 0, ativo: 'S', ordem: 2 },
	{ codigo: 6, descricao: 'APROVADO', cor: 0, ativo: 'N', ordem: 3 },
];
beforeEach(() => {
	regras = [];
	executados = [];
	jest.clearAllMocks();
	publico.query.mockImplementation(async (sql, opcoes = {}) => {
		executados.push({ sql, replacements: opcoes.replacements || {}, transaction: opcoes.transaction });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		return typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
	});
	quando(/SHOW TABLES LIKE/, [{ t: 'x' }]);
	quando(/FROM cad_status/, STATUS);
	quando(/FROM movimento_status_ordem_servico WHERE STATUS_ID IS NOT NULL/, [{ de: 27, para: 4 }, { de: 27, para: 6 }, { de: 99, para: 4 }]);
});

const sqlCom = (trecho) => executados.filter((e) => e.sql.includes(trecho));

test('banco sem as tabelas: sem_tabela', async () => {
	quando(/SHOW TABLES LIKE 'movimento_status_ordem_servico'/, []);
	await expect(matriz.ler()).rejects.toMatchObject({ tipo: 'sem_tabela' });
});

test('leitura: transições por status, sem os pares de status que não existem mais', async () => {
	const r = await matriz.ler();
	expect(r.transicoes).toEqual({ 27: [4, 6], 4: [], 6: [] });
	expect(r.total).toBe(2);
	expect(r.assinatura).toBe(matriz.assinaturaDe(['27>4', '27>6']));
});

test('códigos desconhecidos e formato errado são recusados', () => {
	const codigos = new Set([27, 4, 6]);
	expect(matriz.lerPares({ transicoes: { 27: [4, 50], 80: [4] } }, codigos).problemas[0]).toMatch(/Status não encontrado\(s\): 80, 50|Status não encontrado\(s\): 50, 80/);
	expect(matriz.lerPares({ transicoes: [] }, codigos).problemas[0]).toMatch(/formato/);
	expect([...matriz.lerPares({ transicoes: { 27: [4, '4', 6] } }, codigos).pares]).toEqual(['27>4', '27>6']);
});

test('assinatura diferente: conflito e nada é gravado', async () => {
	await expect(matriz.gravar({ assinatura: 'outra', transicoes: { 27: [4] } })).rejects.toMatchObject({ tipo: 'conflito' });
	expect(sqlCom('DELETE FROM')).toHaveLength(0);
});

test('sem diferença: não grava', async () => {
	const { assinatura } = await matriz.ler();
	const r = await matriz.gravar({ assinatura, transicoes: { 27: [6, 4] } });
	expect(r).toMatchObject({ alterou: false, incluidas: 0, retiradas: 0 });
	expect(sqlCom('DELETE FROM')).toHaveLength(0);
});

test('com diferença: apaga e grava tudo na mesma transação, com antes e depois por status', async () => {
	const { assinatura } = await matriz.ler();
	const r = await matriz.gravar({ assinatura, transicoes: { 27: [4], 4: [6, 27] } });
	expect(r).toMatchObject({ alterou: true, incluidas: 2, retiradas: 1 });
	expect(r.antes).toMatchObject({ 'ABERTO (27)': 'APROVADO; ORÇAMENTO', 'ORÇAMENTO (4)': '' });
	expect(r.depois).toMatchObject({ 'ABERTO (27)': 'ORÇAMENTO', 'ORÇAMENTO (4)': 'ABERTO; APROVADO' });
	const [apagar] = sqlCom('DELETE FROM movimento_status_ordem_servico');
	const [inserir] = sqlCom('INSERT INTO movimento_status_ordem_servico');
	expect(apagar.transaction).toEqual({ id: 'tx' });
	expect(inserir.transaction).toEqual({ id: 'tx' });
	const gravados = [0, 1, 2].map((i) => `${inserir.replacements[`d${i}`]}>${inserir.replacements[`p${i}`]}`).sort();
	expect(gravados).toEqual(['27>4', '4>27', '4>6']);
});

test('matriz vazia: apaga tudo e não insere', async () => {
	const { assinatura } = await matriz.ler();
	const r = await matriz.gravar({ assinatura, transicoes: {} });
	expect(r).toMatchObject({ alterou: true, retiradas: 2 });
	expect(sqlCom('INSERT INTO')).toHaveLength(0);
});

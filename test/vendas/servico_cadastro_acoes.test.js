/*
 * "Mais ações" do cadastro de serviços (services/vendas/servico_cadastro/acoes.js), sem banco: as três consultas do
 * menu do desktop (Servicos.pas) — clientes que compraram (ClientesServ.pas), fornecedores vinculados (ForServ.pas,
 * com o Novo/Alterar do CadForServ.pas) e fornecedores pelas últimas compras (FornecServ.pas) — com as empresas
 * liberadas e a lista de fornecedores do colaborador. Banco falso: test/financeiro/banco_falso.js.
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('../financeiro/banco_falso').criar();
	return {
		...real, consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), __falso: falso,
	};
});
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
jest.mock('../../utils/fornecedor_colaborador', () => ({
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} NOT IN (99)`),
	liberado: jest.fn(async (req, codigo) => Number(codigo) !== 99),
	MENSAGEM: 'Fornecedor fora da sua lista.',
}));
jest.mock('../../services/vendas/servico_cadastro/catalogo', () => ({
	...jest.requireActual('../../services/vendas/servico_cadastro/catalogo'), PUB: () => 'pub', PRI: () => 'pri',
}));
jest.mock('../../services/vendas/servico_cadastro/consulta', () => ({
	...jest.requireActual('../../services/vendas/servico_cadastro/consulta'),
	bruta: jest.fn(async (codigo) => (Number(codigo) === 7 ? { CODIGO: 7, APLICACAO: 'Troca de óleo' } : null)),
	basico: (l) => ({ codigo: l.CODIGO, descricao: l.APLICACAO }),
}));

const b = require('../../services/financeiro/baixa/banco');
const acoes = require('../../services/vendas/servico_cadastro/acoes');

const falso = b.__falso;
const req = { userId: 3, supervisor: 'N' };
const problemas = (fn) => { try { fn(); return []; } catch (e) { return e.detalhes; } };

beforeEach(() => falso.limpar());

describe('fornecedores pelas últimas compras (FornecServ.pas)', () => {
	test('notas de compra não canceladas, um por fornecedor, da última compra para a mais antiga, com filial e lista do colaborador', async () => {
		falso.quando(/COUNT\(DISTINCT nf\.CODIGO_CLI_FOR\) total/, [{ total: 2 }]);
		falso.quando(/GROUP BY nf\.CODIGO_CLI_FOR/, [
			{ fornecedor: 31, razao_social: 'Alfa Serviços Ltda', nome_fantasia: 'Alfa', compras: 3, quantidade: 4, valor: 1234.567, ultima: '2026-10-05', ultima_nota: 501, ultimo_unitario: '310.50' },
			{ fornecedor: 32, razao_social: 'Beta ME', nome_fantasia: '', compras: 1, quantidade: 1, valor: 80, ultima: '2026-09-01', ultima_nota: 400, ultimo_unitario: '80' },
		]);
		falso.quando(/FROM pri\.cad_nf nf LEFT JOIN pri\.series/, [{ codigo: 501, numero: 1200, nfse: null, serie: '1' }, { codigo: 400, numero: 0, nfse: '77', serie: 'NFS' }]);
		const r = await acoes.comprasFornecedores(req, 7, { data_inicial: '2026-01-01', data_final: 'xx', texto: 'alfa ltda', limit: 9999 });

		const [, sql] = falso.consultar.mock.calls.map((c) => c[0]);
		expect(sql).toMatch(/t\.TIPO = 'C'/);
		expect(sql).toMatch(/COALESCE\(nf\.CANCELADA, 'N'\) <> 'S'/);
		expect(sql).toMatch(/AND nf\.FILIAL IN \(1\)/);
		expect(sql).toMatch(/AND nf\.CODIGO_CLI_FOR NOT IN \(99\)/);
		expect(sql).toMatch(/AND nf\.DATA_EMISSAO >= :ini/);
		expect(sql).not.toMatch(/:fim/);
		expect(sql).toMatch(/ORDER BY ultima DESC, razao_social LIMIT :limit OFFSET :offset/);
		const repl = falso.consultar.mock.calls[1][1];
		expect(repl).toMatchObject({ servico: 7, ini: '2026-01-01', fim: '', p0: '%alfa%', p1: '%ltda%', limit: 500, offset: 0 });

		expect(r.total).toBe(2);
		expect(r.data[0]).toMatchObject({ fornecedor_codigo: 31, nome: 'Alfa', compras: 3, valor: 1234.57, ultimo_unitario: 310.5, ultima: '2026-10-05', ultima_nota_texto: '1 - 1200' });
		expect(r.data[1]).toMatchObject({ nome: 'Beta ME', ultima_nota_texto: 'NFS - 77' });
	});

	test('serviço inexistente responde 404', async () => {
		await expect(acoes.comprasFornecedores(req, 8, {})).rejects.toMatchObject({ status: 404 });
	});
});

describe('fornecedores vinculados (ForServ.pas)', () => {
	test('busca por palavras na razão social, fantasia ou CNPJ, ordem da última compra', async () => {
		falso.quando(/FROM pri\.for_serv fs/, [{ fornecedor: 31, razao_social: 'Alfa Serviços Ltda', nome_fantasia: 'Alfa', codigo_fornecedor: 'TO-9', ultima_compra: '0000-00-00', ultimo_custo: '30.00' }]);
		const r = await acoes.fornecedores(req, 7, { texto: 'alfa' });
		const [sql, repl] = falso.consultar.mock.calls[0];
		expect(sql).toMatch(/f\.RAZAO_SOCIAL LIKE :p0 OR f\.NOME_FANTASIA LIKE :p0 OR f\.CNPJ LIKE :p0/);
		expect(sql).toMatch(/fs\.FORNECEDOR NOT IN \(99\)/);
		expect(sql).toMatch(/ORDER BY fs\.ULT_COMPRA DESC, f\.RAZAO_SOCIAL/);
		expect(repl.p0).toBe('%alfa%');
		expect(r.vinculados[0]).toMatchObject({ fornecedor_codigo: 31, nome: 'Alfa', codigo_fornecedor: 'TO-9', ultima_compra: null, ultimo_custo: 30 });
	});

	test('conferência do vínculo: fornecedor obrigatório no novo, data, custo e código', () => {
		expect(acoes.normalizarVinculo({ fornecedor: 31, ultima_compra: '2026-10-05', ultimo_custo: '1.234,5', codigo_fornecedor: '  TO-9 ' }))
			.toEqual({ FORNECEDOR: 31, ULT_COMPRA: '2026-10-05', ULT_CUSTO: 1234.5, COD_SERV: 'TO-9' });
		expect(acoes.normalizarVinculo({ ultimo_custo: 10 }, { novo: false })).toMatchObject({ ULT_COMPRA: '0000-00-00', ULT_CUSTO: 10 });
		expect(problemas(() => acoes.normalizarVinculo({ fornecedor: 0, ultima_compra: '05/10/2026', ultimo_custo: -1, codigo_fornecedor: 'x'.repeat(21) }))).toEqual([
			'Informe o fornecedor.', 'Data da última compra inválida.', 'Último custo deve ser um valor de 0 a 99.999.999,99.', 'Código no fornecedor: no máximo 20 caracteres.',
		]);
	});

	test('novo vínculo grava em for_serv e devolve o antes/depois para o histórico', async () => {
		let vinculado = false;
		falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :f/, [{ CODIGO: 31 }]);
		falso.quando(/FROM pri\.for_serv fs LEFT JOIN pub\.cad_forn f ON f\.CODIGO = fs\.FORNECEDOR WHERE fs\.SERVICO = :s AND fs\.FORNECEDOR = :f/, () => (vinculado
			? [{ fornecedor: 31, nome: 'Alfa', codigo_fornecedor: 'TO-9', ultima_compra: '2026-10-05', ultimo_custo: 30 }] : []));
		b.executar.mockImplementationOnce(async (sql, repl) => { falso.estado.gravacoes.push({ sql, repl }); vinculado = true; return 1; });
		const r = await acoes.gravarFornecedor(req, 7, null, { fornecedor: 31, ultima_compra: '2026-10-05', ultimo_custo: 30, codigo_fornecedor: 'TO-9' });
		const [ins] = falso.gravados(/INSERT INTO pri\.for_serv/);
		expect(ins.repl).toEqual({ s: 7, f: 31, data: '2026-10-05', custo: 30, cod: 'TO-9' });
		expect(r.antes).toBeNull();
		expect(acoes.vinculoLog(r.depois)).toBe('31 - Alfa · cód. TO-9 · última compra 05/10/2026 · custo 30,00');
	});

	test('fornecedor já vinculado responde 409 e não grava', async () => {
		falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :f/, [{ CODIGO: 31 }]);
		falso.quando(/WHERE fs\.SERVICO = :s AND fs\.FORNECEDOR = :f/, [{ fornecedor: 31, nome: 'Alfa', ultima_compra: null, ultimo_custo: 0 }]);
		await expect(acoes.gravarFornecedor(req, 7, null, { fornecedor: 31 })).rejects.toMatchObject({ status: 409 });
		expect(falso.gravados(/for_serv/)).toHaveLength(0);
	});

	test('fornecedor inexistente (422) ou fora da lista do colaborador (403)', async () => {
		await expect(acoes.gravarFornecedor(req, 7, null, { fornecedor: 55 })).rejects.toMatchObject({ status: 422 });
		falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :f/, [{ CODIGO: 99 }]);
		await expect(acoes.gravarFornecedor(req, 7, null, { fornecedor: 99 })).rejects.toMatchObject({ status: 403 });
	});

	test('alteração não troca o fornecedor e exige o vínculo existente', async () => {
		await expect(acoes.gravarFornecedor(req, 7, 31, { ultimo_custo: 5 })).rejects.toMatchObject({ status: 404 });
		falso.quando(/WHERE fs\.SERVICO = :s AND fs\.FORNECEDOR = :f/, [{ fornecedor: 31, nome: 'Alfa', ultima_compra: '2026-01-01', ultimo_custo: 20 }]);
		const r = await acoes.gravarFornecedor(req, 7, 31, { fornecedor: 40, ultimo_custo: 5, ultima_compra: '2026-02-01' });
		const [up] = falso.gravados(/UPDATE pri\.for_serv SET/);
		expect(up.repl).toMatchObject({ s: 7, f: 31, custo: 5, data: '2026-02-01' });
		expect(r.antes.ultimo_custo).toBe(20);
	});
});

describe('clientes que compraram (ClientesServ.pas)', () => {
	test('notas de venda não canceladas das empresas liberadas, com a série da última nota', async () => {
		falso.quando(/COUNT\(DISTINCT nf\.CODIGO_CLI_FOR\) total/, [{ total: 1 }]);
		falso.quando(/GROUP BY nf\.CODIGO_CLI_FOR/, [{ cliente: 5, nome: 'Cliente Demo', compras: 2, quantidade: 2, valor: 160, ultima: '2026-10-01', ultima_nota: 9 }]);
		falso.quando(/FROM pri\.cad_nf nf LEFT JOIN pri\.series/, [{ codigo: 9, numero: 33, serie: '2' }]);
		const r = await acoes.clientes({ ...req, supervisor: 'S' }, 7, {});
		const sql = falso.consultar.mock.calls.find((c) => /GROUP BY/.test(c[0]))[0];
		expect(sql).toMatch(/t\.TIPO = 'V'/);
		expect(sql).toMatch(/AND nf\.FILIAL IN \(1\)/);
		expect(r.data[0]).toMatchObject({ cliente_codigo: 5, ultima_nota_texto: '2 - 33' });
	});
});

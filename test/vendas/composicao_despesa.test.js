/*
 * Testes da composição de outras despesas acessórias (services/vendas/composicao_despesa.js e o controller), sem
 * banco: leitura e validação (descrição, tipo, situação, repetida), banco sem a coluna SITUACAO, exclusão tudo ou
 * nada com os faturamentos, listagem (busca, situação, filtro avançado, colunas e empresas liberadas), permissões
 * (403 com o caminho) e auditoria.
 * Rodar: npx jest test/vendas/composicao_despesa
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => () => criar() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ' AND nf.FILIAL IN (1)') }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({
	condicao: jest.fn(async () => ' AND nf.FILIAL IN (1)'),
	modoNome: jest.fn(async () => 'R'),
	sqlNome: () => "'CLIENTE EXEMPLO'",
}));

const helper = require('../../utils/helper.util');
const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const composicao = require('../../services/vendas/composicao_despesa');
const controller = require('../../controllers/vendas/composicao_despesa');

let regras = [];
let comSituacao = true;
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const sqls = () => principal.query.mock.calls.map(([sql]) => sql);

beforeEach(() => {
	regras = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}, sql) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'comp_outras_desp'/, [{ t: 'comp_outras_desp' }]);
	quando(/SHOW COLUMNS FROM comp_outras_desp LIKE 'SITUACAO'/, () => (comSituacao ? [{ Field: 'SITUACAO' }] : []));
	jest.spyOn(helper, 'verificarPermissao').mockResolvedValue(true);
});

const DESPESA = (codigo, descricao, tipo = 'O', situacao = 'A') => ({ codigo, descricao, tipo, situacao });
const prepararDespesas = (lista) => quando(/FROM comp_outras_desp WHERE CODIGO = :codigo/, (r) => lista.filter((d) => d.codigo === r.codigo));
const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	return res;
};

describe('leitura dos dados', () => {
	test('descrição como digitada (espaços extras tirados) e tipo em maiúscula', () => {
		const { dados, problemas } = composicao.lerDados({ descricao: '  Taxa   Siscomex ', tipo: 'a' }, { criando: true });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ descricao: 'Taxa Siscomex', tipo: 'A' });
	});

	test('sem tipo na inclusão vale "Outra"', () => {
		expect(composicao.lerDados({ descricao: 'Frete interno' }, { criando: true }).dados.tipo).toBe('O');
	});

	test('descrição obrigatória, tamanho, caracteres fora do latin1, tipo e situação inválidos', () => {
		expect(composicao.lerDados({ descricao: '', tipo: 'O' }, { criando: true }).problemas).toEqual(['Informe a descrição da despesa.']);
		expect(composicao.lerDados({ descricao: 'x'.repeat(51), tipo: 'O' }, { criando: true }).problemas[0]).toMatch(/até 50/);
		expect(composicao.lerDados({ descricao: 'Taxa 🚢', tipo: 'O' }, { criando: true }).problemas[0]).toMatch(/não podem ser gravados/);
		expect(composicao.lerDados({ descricao: 'Taxa', tipo: 'X' }, { criando: true }).problemas[0]).toMatch(/tipo/);
		expect(composicao.lerDados({ descricao: 'Taxa', tipo: 'O', situacao: 'Z' }, { criando: true }).problemas[0]).toMatch(/Situação/);
	});
});

describe('validação no banco', () => {
	test('descrição repetida é recusada sem diferenciar maiúsculas (ignorando o próprio registro)', async () => {
		quando(/UPPER\(TRIM\(DESCRICAO\)\)/, (r) => (r.codigo === 7 ? [] : [{ codigo: 7, descricao: 'TAXA SISCOMEX' }]));
		await expect(composicao.validar({ descricao: 'Taxa Siscomex', tipo: 'A' })).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringMatching(/TAXA SISCOMEX.*7/) });
		await expect(composicao.validar({ descricao: 'Taxa Siscomex', tipo: 'A' }, 7)).resolves.toEqual({ descricao: 'Taxa Siscomex', tipo: 'A' });
	});

	test('banco sem a tabela: aviso em vez de erro', async () => {
		quando(/SHOW TABLES LIKE 'comp_outras_desp'/, []);
		await expect(composicao.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('banco sem a coluna SITUACAO: lista todas como ativas e recusa inativar', async () => {
		comSituacao = false;
		const novo = composicao;
		quando(/COUNT\(\*\) total FROM comp_outras_desp/, [{ total: 1 }]);
		quando(/SELECT d\.CODIGO codigo/, [{ codigo: 1, descricao: 'PIS', tipo: 'O', situacao: 'A' }]);
		const lista = await novo.listar({ situacao: '' }, { permitido: () => true });
		expect(lista.data[0].situacao).toBe('A');
		expect(sqls().some((s) => /d\.SITUACAO/.test(s))).toBe(false);
		await expect(novo.validar({ descricao: 'PIS', tipo: 'O', situacao: 'I' }, 1)).rejects.toMatchObject({ tipo: 'sem_tabela' });
		comSituacao = true;
	});

	test('inclusão grava descrição, tipo e situação e devolve o registro', async () => {
		quando(/INSERT INTO comp_outras_desp/, [15, 1]);
		prepararDespesas([DESPESA(15, 'Taxa Siscomex', 'A')]);
		const criada = await composicao.incluir({ descricao: 'Taxa Siscomex', tipo: 'A', situacao: 'A' });
		expect(criada).toMatchObject({ codigo: 15, descricao: 'Taxa Siscomex', tipo: 'A', tipo_nome: 'Aduaneira', situacao: 'A' });
		expect(sqls().find((s) => /INSERT/.test(s))).toMatch(/SITUACAO/);
	});

	test('descrição repetida gravada ao mesmo tempo: o índice único vira 422', async () => {
		quando(/INSERT INTO comp_outras_desp/, Object.assign(new Error('dup'), { original: { code: 'ER_DUP_ENTRY' } }));
		await expect(composicao.incluir({ descricao: 'PIS', tipo: 'O' })).rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('exclusão', () => {
	test('usada em faturamento: nada é excluído e a resposta lista os usos', async () => {
		prepararDespesas([DESPESA(1, 'PIS'), DESPESA(2, 'AFRMM')]);
		quando(/FROM dp_principal\.desp_fatur df\s+JOIN dp_principal\.cad_nf/, [{ codigo: 2, qtd: 3 }]);
		await expect(composicao.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 2, descricao: 'AFRMM', usos: ['3 faturamentos'] }] },
		});
		expect(sqls().some((s) => /DELETE/.test(s))).toBe(false);
	});

	test('o uso só conta faturamentos que existem (junção com cad_nf)', async () => {
		prepararDespesas([DESPESA(1, 'PIS')]);
		await composicao.excluir('1');
		expect(sqls().find((s) => /desp_fatur/.test(s))).toMatch(/JOIN dp_principal\.cad_nf nf ON nf\.CODIGO = df\.FATUR/);
		expect(sqls().find((s) => /DELETE/.test(s))).toMatch(/DELETE FROM comp_outras_desp WHERE CODIGO IN/);
	});

	test('código inexistente: nada é excluído', async () => {
		prepararDespesas([DESPESA(1, 'PIS')]);
		await expect(composicao.excluir('1,99')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(sqls().some((s) => /DELETE/.test(s))).toBe(false);
	});
});

describe('listagem', () => {
	beforeEach(() => {
		quando(/COUNT\(\*\) total FROM comp_outras_desp/, [{ total: 2 }]);
		quando(/SELECT d\.CODIGO codigo/, [{ codigo: 1, descricao: 'PIS', tipo: 'O', situacao: 'A', col_usos: 4, col_ultimo_uso: new Date('2026-03-31T03:00:00Z') }]);
	});

	test('sem situação: só as ativas; busca por palavras na descrição ou pelo código', async () => {
		await composicao.listar({ texto: '12' }, { permitido: () => true });
		const [, opcoes] = principal.query.mock.calls.find(([s]) => /COUNT\(\*\) total/.test(s));
		expect(opcoes.replacements).toMatchObject({ situacao: 'A', p0: '%12%', codigo_busca: 12 });
	});

	test('situação vazia lista todas; tipo filtra', async () => {
		await composicao.listar({ situacao: '', tipo: 'a' }, { permitido: () => true });
		const sql = sqls().find((s) => /COUNT\(\*\) total/.test(s));
		expect(sql).not.toMatch(/SITUACAO = :situacao/);
		expect(sql).toMatch(/d\.TIPO = :tipo/);
	});

	test('colunas de uso só das empresas liberadas, com a data no formato ISO', async () => {
		const r = await composicao.listar({ situacao: '', colunas: 'usos,ultimo_uso' }, { permitido: () => true, filialNf: ' AND nf.FILIAL IN (1)' });
		expect(sqls().find((s) => /SELECT d\.CODIGO codigo/.test(s))).toMatch(/nf\.FILIAL IN \(1\)\) `col_usos`/);
		expect(r.data[0]).toMatchObject({ col_usos: 4, col_ultimo_uso: '2026-03-31', tipo_nome: 'Outra' });
	});

	test('filtro avançado compilado pelo catálogo; campo desconhecido vira 422', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['A'] }] });
		await composicao.listar({ avancado, somente_total: '1' }, { permitido: () => true });
		expect(sqls().find((s) => /COUNT\(\*\) total/.test(s))).toMatch(/d\.TIPO IN/);
		const invalido = JSON.stringify({ op: 'E', itens: [{ campo: 'x; DROP', operador: 'igual', valor: 1 }] });
		await expect(composicao.listar({ avancado: invalido }, { permitido: () => true })).rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('controller', () => {
	test('sem a permissão Nova (353.02): 403 com o caminho e nada é gravado', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.create({ body: { descricao: 'PIS', tipo: 'O' }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/353 - Composição de Outras Despesas Acessórias.*353\.02/);
		expect(sqls().some((s) => /INSERT/.test(s))).toBe(false);
	});

	test('sem Excluir (353.04) e sem Consultar faturamentos (033.01): 403', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.delete({ params: { id: '1' }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		const res2 = resposta();
		await controller.faturamentos({ params: { id: '1' }, query: {}, userId: 5 }, res2);
		expect(res2.statusCode).toBe(403);
		expect(res2.corpo.permissao).toBe('033.01');
	});

	test('422 com a lista dos campos', async () => {
		const res = resposta();
		await controller.create({ body: { descricao: '', tipo: 'X' }, userId: 5 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
	});

	test('409 na exclusão de despesa em uso, sem auditoria', async () => {
		prepararDespesas([DESPESA(2, 'AFRMM')]);
		quando(/FROM dp_principal\.desp_fatur df\s+JOIN dp_principal\.cad_nf/, [{ codigo: 2, qtd: 1 }]);
		const res = resposta();
		await controller.delete({ params: { id: '2' }, userId: 5 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados).toHaveLength(1);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('alteração registra o antes e o depois com os textos da tela', async () => {
		let atual = DESPESA(3, 'Seguro', 'O', 'A');
		quando(/FROM comp_outras_desp WHERE CODIGO = :codigo/, () => [atual]);
		quando(/UPDATE comp_outras_desp/, () => { atual = DESPESA(3, 'Seguro', 'O', 'I'); return [0, 1]; });
		const res = resposta();
		await controller.update({ params: { id: '3' }, body: { descricao: 'Seguro', tipo: 'O', situacao: 'I' }, userId: 5 }, res);
		expect(res.statusCode).toBe(200);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'comp_outras_desp', acao: 'A', registroId: 3,
			antes: { descricao: 'Seguro', tipo: 'Outra', situacao: 'Ativa' },
			depois: { descricao: 'Seguro', tipo: 'Outra', situacao: 'Inativa' },
		}));
	});

	test('faturamentos da despesa: só os visíveis no Gerenciador, com total e valor', async () => {
		prepararDespesas([DESPESA(2, 'AFRMM', 'A')]);
		quando(/COUNT\(\*\) total, COALESCE\(SUM\(df\.VALOR\), 0\) valor/, [{ total: 1, valor: '150.5' }]);
		quando(/nf\.NUMERO_NF numero/, [{ codigo: 80, filial: 1, numero: 1234, serie: 1, data_emissao: '2026-11-10', cli_for: 'C', cancelada: 'N', valor: '150.50', outras_despesas: '300', nome: ' CLIENTE EXEMPLO ' }]);
		const res = resposta();
		await controller.faturamentos({ params: { id: '2' }, query: {}, userId: 5 }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ total: 1, valor_total: 150.5, data: [{ numero: 1234, nome: 'CLIENTE EXEMPLO', valor: 150.5, tipo_destinatario: 'Cliente', cancelada: false }] });
		expect(sqls().find((s) => /nf\.NUMERO_NF numero/.test(s))).toMatch(/nf\.FILIAL IN \(1\)/);
	});
});

describe('composição de um faturamento (etapa 2)', () => {
	test('despesas da nota com subtotais por tipo, total e despesa excluída', async () => {
		quando(/FROM dp_principal\.cad_nf nf WHERE nf\.CODIGO = :codigo/, [{ codigo: 80, numero: 7001, serie: 1, outras_despesas: '476.65', despesa_aduaneira: '366.63', iof: '38.10' }]);
		quando(/FROM dp_principal\.desp_fatur df LEFT JOIN/, [
			{ codigo: 2, descricao: 'AFRMM', tipo: 'A', situacao: 'A', valor: '212.40' },
			{ codigo: 6, descricao: 'IOF sobre câmbio', tipo: 'I', situacao: 'A', valor: '38.10' },
			{ codigo: 7, descricao: 'PIS-Importação', tipo: 'O', situacao: 'I', valor: '71.92' },
			{ codigo: 1, descricao: 'Taxa Siscomex', tipo: 'A', situacao: 'A', valor: '154.23' },
			{ codigo: 9, descricao: null, tipo: 'O', situacao: 'A', valor: '0' },
		]);
		const r = await composicao.doFaturamento('80', { condicaoNf: ' AND nf.FILIAL IN (1)' });
		expect(r).toMatchObject({ numero: 7001, outras_despesas: 476.65, total: 476.65, diferenca: 0, subtotais: { aduaneira: 366.63, iof: 38.1, outra: 71.92 } });
		expect(r.despesas[2]).toMatchObject({ descricao: 'PIS-Importação', tipo_nome: 'Outra', situacao: 'I', valor: 71.92 });
		expect(r.despesas[4]).toMatchObject({ descricao: 'Despesa 9 (excluída)', valor: 0 });
		expect(sqls().find((s) => /desp_fatur df LEFT JOIN/.test(s))).not.toMatch(/CONCAT|IFNULL\(d\.DESCRICAO/);
		expect(sqls().find((s) => /FROM dp_principal\.cad_nf nf WHERE/.test(s))).toMatch(/nf\.FILIAL IN \(1\)/);
	});

	test('nota fora da visibilidade (ou inexistente): 404', async () => {
		await expect(composicao.doFaturamento('99', { condicaoNf: '' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});

	test('valor de outras despesas diferente da composição aparece em "diferenca"; nota sem composição não tem diferença', async () => {
		quando(/FROM dp_principal\.cad_nf nf WHERE nf\.CODIGO = :codigo/, [{ codigo: 5, numero: 10, serie: 1, outras_despesas: '100.00', despesa_aduaneira: '0', iof: '0' }]);
		quando(/FROM dp_principal\.desp_fatur df LEFT JOIN/, [{ codigo: 1, descricao: 'Taxa', tipo: 'O', situacao: 'A', valor: '90.00' }]);
		expect((await composicao.doFaturamento('5', { condicaoNf: '' })).diferenca).toBe(10);
		quando(/FROM dp_principal\.desp_fatur df LEFT JOIN/, []);
		expect(await composicao.doFaturamento('5', { condicaoNf: '' })).toMatchObject({ despesas: [], total: 0, diferenca: 0 });
	});

	test('controller: sem 033.01 responde 403; com ela, aplica a visibilidade do Gerenciador', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.doFaturamento({ params: { id: '80' }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		helper.verificarPermissao.mockResolvedValue(true);
		const res2 = resposta();
		await controller.doFaturamento({ params: { id: '80' }, userId: 5 }, res2);
		expect(res2.statusCode).toBe(404);
		expect(sqls().find((s) => /FROM dp_principal\.cad_nf nf WHERE/.test(s))).toMatch(/nf\.FILIAL IN \(1\)/);
	});
});

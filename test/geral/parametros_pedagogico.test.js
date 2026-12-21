/*
 * Parâmetros gerais do Pedagógico (assunto "Pedagógico" de Empresas > Parâmetros da empresa > Regras das telas;
 * utils/parametros_catalogo.js + services/parametro/pedagogico_parametros.js, tabela pedagogico.parametro). Sem banco.
 * Rodar: npx jest test/geral/parametros_pedagogico
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', banco: (n) => `x_${n}`, config: () => '', multiEmpresa: () => false }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ listar: jest.fn(async () => []), validar: jest.fn(async () => []) }));

const principal = require('../../databases/sq_principal');
const { todos, ASSUNTOS } = require('../../utils/parametros_catalogo');
const { _teste: t } = require('../../controllers/parametro/parametros_sistema');
const ped = require('../../services/parametro/pedagogico_parametros');

const cat = todos('empresa');
const CHAVES = Object.keys(ASSUNTOS.pedagogico.empresa);

const banco = ({ tabela = true, linhas = [], status = [], relatorios = [] } = {}) => {
	principal.query.mockImplementation(async (sql) => {
		if (/SHOW TABLES FROM x_pedagogico/.test(sql)) return tabela ? [{ t: 'parametro' }] : [];
		if (/SHOW COLUMNS FROM x_pedagogico\.parametro/.test(sql)) return CHAVES.map((k) => ({ Field: cat[k].coluna }));
		if (/FROM x_pedagogico\.parametro WHERE LIG_ID_EMPRESA IN/.test(sql)) return linhas;
		if (/SELECT ID_PARAMETRO id/.test(sql)) return linhas.length ? [{ id: 9 }] : [];
		if (/FROM x_publico\.cad_status/.test(sql)) return status;
		if (/FROM x_publico\.relatorio/.test(sql)) return relatorios;
		return [];
	});
};

beforeEach(() => principal.query.mockReset());

describe('catálogo', () => {
	test('os 15 campos da tela do desktop, cada um com a coluna da tabela parametro, rótulo e explicação', () => {
		expect(CHAVES).toHaveLength(15);
		const colunas = CHAVES.map((k) => cat[k].coluna);
		expect(new Set(colunas).size).toBe(15);
		expect(colunas).toEqual(expect.arrayContaining(['LIG_STATUS_CONTRATO_01', 'LIG_STATUS_CONTRATO_06', 'PERC_MIN_CONTRATO_02', 'NUM_FALTAS_CONTRATO_05', 'CONTRATO_SEM_TURMA', 'LIG_ID_STATUS_TURMA03', 'LIG_RELATORIO_01', 'LIG_RELATORIO_03']));
		for (const k of CHAVES) {
			expect(cat[k]).toMatchObject({ tabela: ped.TABELA, pedagogico: true });
			expect(cat[k].rotulo).toBeTruthy();
			expect(cat[k].ajuda.length).toBeGreaterThan(60);
		}
		// Os que o desktop grava e não usa dizem que não têm efeito
		['ped_perc_minimo_pagamento', 'ped_documento_transferencia', 'ped_documento_reposicao'].forEach((k) => expect(cat[k].ajuda).toMatch(/não tem efeito/));
	});
	test('a tela recebe o catálogo sem a coluna do banco', () => {
		const fs = require('fs');
		expect(fs.readFileSync(require.resolve('../../controllers/parametro/parametros_sistema'), 'utf8')).toMatch(/\{ valores, tabela, coluna, numero, \.\.\.d \}/);
	});
});

describe('validação e log', () => {
	test('status: código da lista; vazio ou 0 = em branco', () => {
		expect(t.validar(cat, { ped_status_matricula: '12' }).valores.ped_status_matricula).toBe(12);
		expect(t.validar(cat, { ped_status_matricula: '' }).valores.ped_status_matricula).toBe(0);
		expect(t.validar(cat, { ped_status_matricula: 'x' }).problemas[0]).toMatch(/escolha um item da lista/);
		expect(t.legivel(cat.ped_status_matricula, 0)).toBe('Em branco');
		expect(t.legivel(cat.ped_status_matricula, 7)).toBe('7');
	});
	test('percentual de 0 a 100 e número de faltas inteiro', () => {
		expect(t.validar(cat, { ped_perc_minimo_pagamento: '50.555' }).valores.ped_perc_minimo_pagamento).toBe(50.56);
		expect(t.validar(cat, { ped_perc_minimo_pagamento: '101' }).problemas[0]).toMatch(/entre 0 e 100/);
		expect(t.validar(cat, { ped_numero_faltas: '3' }).valores.ped_numero_faltas).toBe(3);
		expect(t.validar(cat, { ped_numero_faltas: '2.5' }).problemas).toHaveLength(1);
	});
	test('contrato sem turma: Sim/Não na tela, 2/1 no banco (vazio vale Sim, como no desktop)', () => {
		const d = cat.ped_contrato_sem_turma;
		expect(t.validar(cat, { ped_contrato_sem_turma: 'n' }).valores.ped_contrato_sem_turma).toBe('N');
		expect(ped._teste.paraBanco(d, 'N')).toBe(1);
		expect(ped._teste.paraBanco(d, 'S')).toBe(2);
		expect(ped._teste.valorDe(d, 1)).toBe('N');
		[2, 0, null, undefined].forEach((v) => expect(ped._teste.valorDe(d, v)).toBe('S'));
		expect(ped._teste.paraBanco(cat.ped_status_matricula, 0)).toBeNull();
	});
});

describe('leitura e gravação', () => {
	test('lê a primeira linha da empresa; sem linha vale em branco, zero e Sim', async () => {
		banco({ linhas: [
			{ empresa_id: 1, ped_status_matricula: 4, ped_contrato_sem_turma: 1, ped_numero_faltas: 3 },
			{ empresa_id: 1, ped_status_matricula: 99 },
		] });
		const valores = await ped.ler(cat, [1, 2]);
		expect(valores(1)).toMatchObject({ ped_status_matricula: 4, ped_contrato_sem_turma: 'N', ped_numero_faltas: 3 });
		expect(valores(2)).toMatchObject({ ped_status_matricula: 0, ped_contrato_sem_turma: 'S', ped_numero_faltas: 0 });
	});
	test('base sem o Pedagógico: nada é lido e o assunto some da tela', async () => {
		banco({ tabela: false });
		expect((await ped.ler(cat, [1]))(1).ped_contrato_sem_turma).toBe('S');
		const assuntos = [{ chave: 'clientes', empresa: [{ chave: 'a' }] }, { chave: 'pedagogico', empresa: [{ chave: 'b', pedagogico: true }] }];
		expect((await ped.semAssuntoSeAusente(assuntos)).map((a) => a.chave)).toEqual(['clientes']);
		banco({ tabela: true });
		expect(await ped.semAssuntoSeAusente(assuntos)).toHaveLength(2);
	});
	test('opções: ativos, o gravado mesmo inativo e o que não existe mais', async () => {
		banco({ status: [{ codigo: 1, texto: 'Matriculado', ativo: 'S' }, { codigo: 2, texto: 'Antigo', ativo: 'N' }, { codigo: 3, texto: 'Velho', ativo: 'N' }] });
		const [a] = await ped.comOpcoes([{ chave: 'pedagogico', empresa: [
			{ chave: 'ped_status_matricula', tipo: 'ped_vinculo', fonte: 'status' },
			{ chave: 'ped_status_pagamento', tipo: 'ped_vinculo', fonte: 'status' },
		] }], { ped_status_matricula: 2, ped_status_pagamento: 50 });
		expect(a.empresa[0].opcoes).toEqual({ 0: 'Em branco', 1: '1 - Matriculado', 2: '2 - Antigo (inativo)' });
		expect(a.empresa[1].opcoes[50]).toMatch(/não existe mais/);
	});
	test('problemas: código inexistente e status inativo escolhido agora (o que já estava gravado passa)', async () => {
		banco({ status: [{ codigo: 2, texto: 'Antigo', ativo: 'N' }], relatorios: [{ codigo: 8, texto: 'Termo', ativo: 'S' }] });
		const lista = await ped.problemas(cat, { ped_status_matricula: 2, ped_status_pagamento: 5, ped_documento_cancelamento: 8, ped_numero_faltas: 3 }, { ped_status_pagamento: 0 });
		expect(lista).toEqual([
			expect.stringMatching(/matrícula do aluno: "Antigo" está inativo/),
			expect.stringMatching(/pagamento da matrícula: o código 5 não existe/),
		]);
		expect(await ped.problemas(cat, { ped_status_matricula: 2 }, { ped_status_matricula: 2 })).toEqual([]);
	});
	test('grava na linha da empresa ou cria uma; em branco vira NULL', async () => {
		banco({ linhas: [{ empresa_id: 1 }] });
		await ped.gravar(cat, { ped_status_matricula: 0, ped_contrato_sem_turma: 'N', ped_numero_faltas: 3, clientes_x: 1 }, 1);
		const update = principal.query.mock.calls.find(([sql]) => /^UPDATE/.test(sql));
		expect(update[0]).toBe('UPDATE x_pedagogico.parametro SET LIG_STATUS_CONTRATO_01 = :ped_status_matricula, CONTRATO_SEM_TURMA = :ped_contrato_sem_turma, NUM_FALTAS_CONTRATO_05 = :ped_numero_faltas WHERE ID_PARAMETRO = :id');
		expect(update[1].replacements).toMatchObject({ ped_status_matricula: null, ped_contrato_sem_turma: 1, ped_numero_faltas: 3, id: 9 });

		principal.query.mockReset();
		banco({ linhas: [] });
		await ped.gravar(cat, { ped_documento_cancelamento: 8 }, 2);
		const insert = principal.query.mock.calls.find(([sql]) => /^INSERT/.test(sql));
		expect(insert[0]).toBe('INSERT INTO x_pedagogico.parametro (LIG_ID_EMPRESA, LIG_RELATORIO_02) VALUES (:filial, :ped_documento_cancelamento)');
		expect(insert[1].replacements).toMatchObject({ filial: 2, ped_documento_cancelamento: 8 });
	});
});

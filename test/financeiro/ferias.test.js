/*
 * Testes do controle de férias (services/financeiro/ferias), sem banco, com o banco falso de test/financeiro/banco_falso.js:
 * datas (IncMonth do Delphi, fim do período aquisitivo, data limite), dias com o primeiro e o último dia, situação,
 * conferências do cadastro (início de quinta a domingo, 30 dias, abono), conflitos com outros lançamentos, efeitos da
 * gravação (contador de aviso, últimas férias, próximo período) e exclusão tudo ou nada.
 * Rodar: npx jest test/financeiro/ferias.test.js
 */
jest.mock('../../utils/banco_empresa', () => ({
	banco: (n) => ({ financeiro: 'fin', principal: 'pri', publico: 'pub' }[n] || `x_${n}`), prefixo: () => 'x', multiEmpresa: () => false, config: () => '',
	chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; },
}));
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'),
		__falso: falso,
	};
});

const b = require('../../services/financeiro/baixa/banco');
const regras = require('../../services/financeiro/ferias/regras');
const consulta = require('../../services/financeiro/ferias/consulta');
const gravacao = require('../../services/financeiro/ferias/gravacao');

const falso = b.__falso;
const ACESSO = { verRh: false };

beforeEach(() => falso.limpar());

/** Linha de folha_ferias como a consulta devolve. */
const lanc = (codigo, extra = {}) => ({
	codigo, colaborador: 7, colaborador_nome: 'TESTE COLABORADOR', aquisicao_inicial: '2024-03-01', aquisicao_final: '2025-02-28', data_limite: '2026-02-01',
	ferias_inicial: '', ferias_final: '', dias_ferias: 0, abono_inicial: '', abono_final: '', dias_abono: 0, situacao: 'A', dias_atraso: 0, ...extra,
});

/** Banco falso com o colaborador 7 e os lançamentos dados. */
function cenarioBanco(lancamentos, colaborador = {}) {
	falso.quando(/FROM pub\.cad_vend WHERE CODIGO = :codigo FOR UPDATE/, [{ codigo: 7, nome: 'TESTE COLABORADOR', ativo: 'S', desligado: 'N', ult_inicio: null, ...colaborador }]);
	falso.quando(/WHERE F\.ID_COLABORADOR = :colaborador/, lancamentos);
	falso.quando(/WHERE F\.ID = :codigo/, (repl) => {
		const l = lancamentos.find((x) => x.codigo === Number(repl.codigo));
		return [l || lanc(Number(repl.codigo))];
	});
	falso.quando(/SELECT ID FROM fin\.folha_ferias WHERE ID = :codigo FOR UPDATE/, (repl) => (lancamentos.some((x) => x.codigo === Number(repl.codigo)) ? [{ ID: repl.codigo }] : []));
}

describe('datas e dias', () => {
	test('soma de meses como o IncMonth do Delphi (fim de mês)', () => {
		expect(regras.somarMeses('2024-01-31', 1)).toBe('2024-02-29');
		expect(regras.somarMeses('2023-01-31', 1)).toBe('2023-02-28');
		expect(regras.somarMeses('2024-03-15', 23)).toBe('2026-02-15');
	});
	test('fim do período aquisitivo = início + 12 meses - 1 dia; limite = início + 23 meses', () => {
		expect(regras.fimAquisitivo('2024-03-01')).toBe('2025-02-28');
		expect(regras.fimAquisitivo('2024-02-29')).toBe('2025-02-27');
		expect(regras.dataLimite('2024-03-01')).toBe('2026-02-01');
	});
	test('dias contam o primeiro e o último dia; atraso em dias corridos', () => {
		expect(regras.diasEntre('2025-07-01', '2025-07-30')).toBe(30);
		expect(regras.diasEntre('2025-07-01', '2025-07-01')).toBe(1);
		expect(regras.diasEntre('2025-07-10', '2025-07-01')).toBe(0);
		expect(regras.diasAtraso('2025-07-01', '2025-07-11')).toBe(10);
		expect(regras.diasAtraso('2025-07-11', '2025-07-01')).toBe(0);
	});
	test('datas inválidas, zeradas e no formato brasileiro', () => {
		expect(regras.data('0000-00-00')).toBe('');
		expect(regras.data('1899-12-30')).toBe('');
		expect(regras.data('2025-02-30')).toBe('');
		expect(regras.data('01/07/2025')).toBe('2025-07-01');
	});
	test('situação pelo total do período aquisitivo e próximo período com a data limite certa', () => {
		expect(regras.situacao(0)).toBe('A');
		expect(regras.situacao(20)).toBe('P');
		expect(regras.situacao(30)).toBe('T');
		expect(regras.proximoPeriodo('2024-03-01')).toEqual({ inicial: '2025-03-01', final: '2026-02-28', limite: '2027-02-01' });
	});
});

describe('conferências do cadastro', () => {
	const base = { colaborador: 7, aquisicao_inicial: '2024-03-01' };
	test('normaliza o fim do período aquisitivo e calcula dias e limite', () => {
		const d = regras.normalizar({ ...base, ferias_inicial: '2025-07-07', ferias_final: '2025-07-26', abono_inicial: '2025-07-27', abono_final: '2025-08-05' });
		expect(d.aquisicao_final).toBe('2025-02-28');
		expect(d.data_limite).toBe('2026-02-01');
		expect(d.dias_ferias).toBe(20);
		expect(d.dias_abono).toBe(10);
		expect(regras.validar(d)).toEqual([]);
	});
	test('gozo não começa de quinta a domingo', () => {
		const quinta = regras.validar(regras.normalizar({ ...base, ferias_inicial: '2025-07-03', ferias_final: '2025-07-22' }));
		expect(quinta[0]).toMatch(/quinta-feira/);
		const segunda = regras.validar(regras.normalizar({ ...base, ferias_inicial: '2025-07-07', ferias_final: '2025-07-26' }));
		expect(segunda).toEqual([]);
	});
	test('mais de 30 dias, período pela metade, abono sem gozo e abono dentro do gozo', () => {
		expect(regras.validar(regras.normalizar({ ...base, ferias_inicial: '2025-07-07', ferias_final: '2025-08-06' })).join()).toMatch(/31 dias; o máximo é 30/);
		expect(regras.validar(regras.normalizar({ ...base, ferias_inicial: '2025-07-07' })).join()).toMatch(/início e o fim do período de gozo/);
		expect(regras.validar(regras.normalizar({ ...base, abono_inicial: '2025-07-01', abono_final: '2025-07-10' })).join()).toMatch(/precisa do período de gozo/);
		expect(regras.validar(regras.normalizar({ ...base, ferias_inicial: '2025-07-07', ferias_final: '2025-07-26', abono_inicial: '2025-07-20', abono_final: '2025-07-29' })).join())
			.toMatch(/não pode cair dentro do período de gozo/);
		expect(regras.validar(regras.normalizar({ ...base, ferias_inicial: '2025-07-07', ferias_final: '2025-07-31', abono_inicial: '2025-08-01', abono_final: '2025-08-10' })).join())
			.toMatch(/somam 35 dias/);
		expect(regras.validar(regras.normalizar({ aquisicao_inicial: '' })).length).toBe(2);
	});
});

describe('conflitos com outros lançamentos do colaborador', () => {
	const d = (extra) => regras.normalizar({ colaborador: 7, aquisicao_inicial: '2024-03-01', ...extra });
	test('gozo que cruza, período aquisitivo que cruza e dias do período', () => {
		const outros = [lanc(1, { ferias_inicial: '2025-07-07', ferias_final: '2025-07-21', dias_ferias: 15 })];
		expect(gravacao.conflitos(d({ ferias_inicial: '2025-07-14', ferias_final: '2025-07-23' }), outros)[0]).toMatch(/cruza com o do lançamento 1/);
		expect(gravacao.conflitos(d({ ferias_inicial: '2025-08-04', ferias_final: '2025-08-23' }), outros)[0]).toMatch(/restam 15/);
		expect(gravacao.conflitos(d({ ferias_inicial: '2025-08-04', ferias_final: '2025-08-18' }), outros)).toEqual([]);
		expect(gravacao.conflitos(regras.normalizar({ colaborador: 7, aquisicao_inicial: '2024-09-01' }), outros)[0]).toMatch(/período aquisitivo .* cruza/);
	});
	test('dois lançamentos do mesmo período sem gozo', () => {
		expect(gravacao.conflitos(d({}), [lanc(3)])[0]).toMatch(/lançamento 3 já tem este período aquisitivo sem gozo/);
	});
});

describe('gravação', () => {
	test('inclusão completa: situação Total, contador zerado, últimas férias e próximo período', async () => {
		cenarioBanco([]);
		const r = await gravacao.salvar({ colaborador: 7, aquisicao_inicial: '2024-03-01', ferias_inicial: '2025-07-07', ferias_final: '2025-08-05', proximo_periodo: 'S' }, ACESSO, 0, { prazoAviso: 15 });
		const [ins, prox] = falso.gravados(/INSERT INTO fin\.folha_ferias/);
		expect(ins.repl).toMatchObject({ ID_COLABORADOR: 7, DATA_LIMITE: '2026-02-01', DIAS_FERIAS: 30, SITUACAO_FERIAS: 'T', DATA_ABONO_INICIAL: '0000-00-00' });
		expect(prox.repl).toMatchObject({ inicial: '2025-03-01', final: '2026-02-28', limite: '2027-02-01', aviso: 15 });
		expect(falso.gravados(/SET ULT_AVISO_FERIAS = 0/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE pub\.cad_vend SET ULT_FERIAS_INICIO/)[0].repl).toMatchObject({ inicio: '2025-07-07', fim: '2025-08-05' });
		expect(falso.gravados(/SET F\.SITUACAO_FERIAS/)).toHaveLength(1);
		expect(r.proximo).toMatchObject({ inicial: '2025-03-01' });
		expect(r.logs.map((l) => l[0])).toEqual(['1', '1']);
	});
	test('parcial não cria o próximo período e gozo mais antigo não troca as últimas férias', async () => {
		cenarioBanco([], { ult_inicio: '2026-01-05' });
		const r = await gravacao.salvar({ colaborador: 7, aquisicao_inicial: '2024-03-01', ferias_inicial: '2025-07-07', ferias_final: '2025-07-21', proximo_periodo: 'S' }, ACESSO);
		expect(falso.gravados(/INSERT INTO fin\.folha_ferias/)[0].repl.SITUACAO_FERIAS).toBe('P');
		expect(falso.gravados(/INSERT INTO fin\.folha_ferias/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE pub\.cad_vend/)).toHaveLength(0);
		expect(r.proximo).toBeNull();
	});
	test('próximo período que já existe não é criado de novo', async () => {
		cenarioBanco([lanc(9, { aquisicao_inicial: '2025-03-01', aquisicao_final: '2026-02-28' })]);
		await gravacao.salvar({ colaborador: 7, aquisicao_inicial: '2024-03-01', ferias_inicial: '2025-07-07', ferias_final: '2025-08-05', proximo_periodo: 'S' }, ACESSO);
		expect(falso.gravados(/INSERT INTO fin\.folha_ferias/)).toHaveLength(1);
	});
	test('alteração: recusa conflito (409) e colaborador novo inativo (422); 404 sem o lançamento', async () => {
		cenarioBanco([lanc(1, { ferias_inicial: '2025-07-07', ferias_final: '2025-07-21', dias_ferias: 15, situacao: 'P' }), lanc(2, { ferias_inicial: '2025-08-04', ferias_final: '2025-08-18', dias_ferias: 15 })]);
		await expect(gravacao.salvar({ colaborador: 7, aquisicao_inicial: '2024-03-01', ferias_inicial: '2025-07-07', ferias_final: '2025-08-05' }, ACESSO, 1))
			.rejects.toMatchObject({ status: 409 });
		await expect(gravacao.salvar({ colaborador: 7, aquisicao_inicial: '2024-03-01' }, ACESSO, 99)).rejects.toMatchObject({ status: 404 });
		falso.limpar();
		cenarioBanco([], { ativo: 'N' });
		await expect(gravacao.salvar({ colaborador: 7, aquisicao_inicial: '2024-03-01' }, ACESSO)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/inativo ou desligado/) });
		expect(falso.gravados(/INSERT|UPDATE|DELETE/)).toHaveLength(0);
	});
	test('alteração do próprio lançamento não conta os dias dele como de outro', async () => {
		cenarioBanco([lanc(1, { ferias_inicial: '2025-07-07', ferias_final: '2025-07-21', dias_ferias: 15, situacao: 'P' })]);
		const r = await gravacao.salvar({ colaborador: 7, aquisicao_inicial: '2024-03-01', ferias_inicial: '2025-07-07', ferias_final: '2025-08-05' }, ACESSO, 1);
		expect(falso.gravados(/UPDATE fin\.folha_ferias SET ID_COLABORADOR/)[0].repl).toMatchObject({ id: 1, DIAS_FERIAS: 30, SITUACAO_FERIAS: 'T' });
		expect(r.logs[0]).toEqual(['2', 'Férias do colaborador: TESTE COLABORADOR foi alterado']);
	});
	test('dados inválidos não abrem transação', async () => {
		await expect(gravacao.salvar({ colaborador: 0 }, ACESSO)).rejects.toMatchObject({ status: 422 });
		expect(falso.consultar).not.toHaveBeenCalled();
	});
});

describe('exclusão', () => {
	test('tudo ou nada: um código que não existe barra todos', async () => {
		falso.quando(/WHERE ID IN \(:lista\) FOR UPDATE/, [{ ID: 1 }]);
		await expect(gravacao.excluir([1, 2], ACESSO)).rejects.toMatchObject({ status: 404 });
		expect(falso.gravados(/DELETE/)).toHaveLength(0);
	});
	test('exclui e recalcula a situação de cada período afetado uma vez', async () => {
		falso.quando(/WHERE ID IN \(:lista\) FOR UPDATE/, [{ ID: 1 }, { ID: 2 }]);
		falso.quando(/WHERE F\.ID = :codigo/, (repl) => [lanc(Number(repl.codigo))]);
		const r = await gravacao.excluir(['1', '2'], ACESSO);
		expect(falso.gravados(/DELETE FROM fin\.folha_ferias/)[0].repl.lista).toEqual([1, 2]);
		expect(falso.gravados(/SET F\.SITUACAO_FERIAS/)).toHaveLength(1);
		expect(r.logs).toHaveLength(2);
	});
});

describe('consultas', () => {
	test('filtros da listagem: ativos por padrão, situação, vencidos, a vencer e período aquisitivo', () => {
		const c = consulta.condicoes({ situacao: 'P', vencimento: 'a_vencer', aquisicao_ate: '2025-12-31', texto: 'ana 12' }, { prazo: 15 });
		expect(c.where).toMatch(/V\.ATIVO = 'S'/);
		expect(c.where).toMatch(/F\.SITUACAO_FERIAS = :situacao/);
		expect(c.where).toMatch(/INTERVAL :prazo DAY/);
		expect(c.repl).toMatchObject({ situacao: 'P', prazo: 15, aquisicao_ate: '2025-12-31', t0: '%ana%', n1: 12 });
		const todos = consulta.condicoes({ colaboradores: 'todos', vencimento: 'vencidos', situacao: 'X' });
		expect(todos.where).not.toMatch(/V\.ATIVO/);
		expect(todos.where).toMatch(/DATEDIFF\(CURRENT_DATE\(\), F\.DATA_LIMITE\), 0\) > 0/);
		expect(todos.repl.situacao).toBeUndefined();
	});
	test('a remuneração só sai para quem vê RH e os dias usados ignoram o próprio lançamento', () => {
		expect(consulta.linha({ codigo: 1, col_remuneracao: 3000 }, { verRh: false }).col_remuneracao).toBeUndefined();
		expect(consulta.linha({ codigo: 1, col_remuneracao: 3000 }, { verRh: true }).col_remuneracao).toBe(3000);
		const periodos = [lanc(1, { dias_ferias: 10 }), lanc(2, { dias_ferias: 10, dias_abono: 5 }), lanc(3, { aquisicao_inicial: '2025-03-01', dias_ferias: 30 })];
		expect(consulta.diasUsados(periodos, '2024-03-01', 1)).toBe(15);
	});
	test('sugestão do período: o seguinte ao último ou a partir da contratação', () => {
		expect(consulta.sugestaoPeriodo('2024-03-01', '2020-05-10').inicial).toBe('2025-03-01');
		expect(consulta.sugestaoPeriodo('', '2025-05-10')).toEqual({ inicial: '2025-05-10', final: '2026-05-09', limite: '2027-04-10' });
		expect(consulta.sugestaoPeriodo('', '')).toBeNull();
	});
});

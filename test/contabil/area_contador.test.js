/* Tela inicial do Contábil (services/contabil/area_contador): regras de situação e prazos e a montagem. Sem banco. */
const mockConsultas = [];
const mockRespostas = [];
jest.mock('../../services/fiscal/dfe/banco', () => ({
	consultar: jest.fn(async (sql, repl) => {
		mockConsultas.push({ sql, repl });
		const r = mockRespostas.find(([regex]) => regex.test(sql));
		if (r && r[1] instanceof Error) throw r[1];
		return r ? r[1] : [];
	}),
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (s) => `teste_${s}` }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ condicao: jest.fn(async () => ' AND N.FILIAL IN (1)') }));
jest.mock('../../services/sped_contribuicoes/consulta', () => ({ pessoasJuridicas: jest.fn() }));
jest.mock('../../services/sped_contribuicoes/leiaute', () => ({
	versoes: jest.fn(async () => []), versaoPorData: jest.fn((d) => { if (d > '2027-02-28') throw new Error('fim'); return '006'; }),
}));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (t, c) => c) }));

const filiais = require('../../utils/filiais_usuario');
const contribuicoes = require('../../services/sped_contribuicoes/consulta');
const area = require('../../services/contabil/area_contador');
const r = area.regras;

const EMPRESA = { filial: 1, nome: 'Exemplo', cnpj: '11.222.333/0001-81', uf: 'PR', regime: 'N' };
const tudo = async () => true;
const chaves = (p) => p.map((x) => x.chave);
const prazo = (lista, chave) => lista.find((x) => x.chave === chave);

beforeEach(() => {
	mockConsultas.length = 0;
	mockRespostas.length = 0;
	mockRespostas.push([/FROM teste_principal\.empresas/, [EMPRESA]]);
	filiais.liberada.mockResolvedValue(true);
	contribuicoes.pessoasJuridicas.mockResolvedValue([{ raiz: '11222333', completa: true, empresas: [{ valor: 1 }] }]);
});

describe('datas', () => {
	test('10º dia útil desconta o Carnaval, como a Receita (competência 12/2023: 16/02/2024)', () => {
		expect(r.diaUtilDoMes('2024-02', 10)).toBe('2024-02-16');
	});
	test('virada de ano, fim do mês e dia maior que o mês', () => {
		expect(r.somarMeses('2026-12', 1)).toBe('2027-01');
		expect(r.somarMeses('2027-01', -1)).toBe('2026-12');
		expect(r.ultimoDia('2028-02')).toBe('2028-02-29');
		expect(r.diaDoMes('2027-02', 31)).toBe('2027-02-28');
	});
	test('dia 25 antecipa para o dia útil anterior', () => {
		expect(r.diaUtilAnterior('2026-10-25')).toBe('2026-10-23'); // domingo
		expect(r.diaUtilAnterior('2026-12-25')).toBe('2026-12-24'); // Natal
	});
	test('mês inválido', () => {
		for (const v of ['2026-13', '2026-1', 'x', '', null]) expect(r.mesValido(v)).toBe(false);
	});
});

describe('prazos', () => {
	const base = { mes: '2026-11', hoje: '2026-12-24', simples: false, temPisCofins: true };
	test('regime normal: ordem por data e o SPED Fiscal, sem data, por último', () => {
		const p = r.prazos({ ...base, vencimentos: { icms: 12, st: 9, difal: 0 } });
		expect(chaves(p)).toEqual(['st', 'icms', 'pis_cofins', 'sped_contribuicoes', 'sped_fiscal']);
		expect(prazo(p, 'icms')).toMatchObject({ data: '2026-12-12', faltam: -12 });
		expect(prazo(p, 'pis_cofins')).toMatchObject({ data: '2026-12-24', faltam: 0 });
		expect(prazo(p, 'sped_contribuicoes').data).toBe('2027-01-15');
		expect(prazo(p, 'sped_fiscal')).toMatchObject({ data: null, faltam: null });
	});
	test('ICMS sem o dia informado não inventa data', () => {
		expect(prazo(r.prazos(base), 'icms')).toMatchObject({ data: null, sem_parametro: true });
	});
	test('Simples: DAS no próximo dia útil, sem PIS/COFINS nem ICMS sem parâmetro', () => {
		const p = r.prazos({ ...base, simples: true });
		expect(chaves(p)).toEqual(['das', 'sped_fiscal']);
		expect(prazo(p, 'das').data).toBe('2026-12-21'); // dia 20 é domingo
	});
	test('mês sem PIS/COFINS', () => {
		expect(chaves(r.prazos({ ...base, temPisCofins: false }))).toEqual(['icms', 'sped_fiscal']);
	});
});

describe('situação', () => {
	const q = { mes: '2026-11', hoje: '2026-12-24' };
	test('SPED: vale o transmitido, depois o concluído, depois o último', () => {
		expect(r.situacaoSped([{ id: 3, situacao: 'E' }, { id: 2, situacao: 'T', transmitida_em: '2026-12-10' }], q)).toMatchObject({ situacao: 'OK', id: 2, texto: 'Transmitido em 10/12/2026' });
		expect(r.situacaoSped([{ id: 3, situacao: 'E' }, { id: 2, situacao: 'C' }], q)).toMatchObject({ situacao: 'PENDENTE', id: 2 });
		expect(r.situacaoSped([{ id: 3, situacao: 'E' }], q).situacao).toBe('ATENCAO');
		expect(r.situacaoSped([{ id: 3, situacao: 'P' }], q).situacao).toBe('ANDAMENTO');
	});
	test('SPED não gerado: pendente só com o mês terminado e fora do Simples', () => {
		expect(r.situacaoSped([], q).situacao).toBe('PENDENTE');
		expect(r.situacaoSped([], { ...q, mes: '2026-12' }).situacao).toBe('NEUTRO');
		expect(r.situacaoSped([], { ...q, simples: true }).situacao).toBe('NEUTRO');
	});
	test('documentos somados por modelo; sem autorização pede atenção', () => {
		const d = r.resumoDocumentos([
			{ modelo: '55', classe: 'AUTORIZADA', quantidade: 10, valor: '100.10', nao_exportadas: '4' },
			{ modelo: '55', classe: 'CANCELADA', quantidade: 1, valor: 5 },
			{ modelo: '65', classe: 'PENDENTE', quantidade: 2, valor: 7 },
		], { quantidade: 3, valor: '50' });
		expect(d).toMatchObject({ situacao: 'ATENCAO', texto: '2 documentos emitidos sem autorização', totais: { autorizadas: 10, valor: 100.1, canceladas: 1, pendentes: 2, nao_exportadas: 4 }, entradas: { quantidade: 3, valor: 50 } });
		expect(r.resumoDocumentos([]).situacao).toBe('NEUTRO');
	});
	test('competência', () => {
		expect(r.situacaoCompetencia({ situacao: 'E', encerrada_em: '2026-12-05' }, q)).toMatchObject({ situacao: 'OK', texto: 'Encerrada em 05/12/2026' });
		expect(r.situacaoCompetencia({ situacao: 'A' }, q).situacao).toBe('PENDENTE');
		expect(r.situacaoCompetencia(undefined, q).situacao).toBe('PENDENTE');
	});
});

test('fechamento do mês fiscal', () => {
	const q = { mes: '2026-11', hoje: '2026-12-24' };
	expect(area.regras.situacaoFechamento({ situacao: 'FECHADO', data: '2026-12-05 10:00' }, q)).toMatchObject({ situacao: 'OK', texto: 'Mês fechado em 05/12/2026' });
	expect(area.regras.situacaoFechamento({ situacao: 'ABERTO' }, q).situacao).toBe('PENDENTE');
	expect(area.regras.situacaoFechamento(null, { mes: '2026-12', hoje: '2026-12-24' }).situacao).toBe('NEUTRO');
});

describe('montar', () => {
	const montar = (q = {}, pode = tudo) => area.montar({ userId: 2 }, { filial: 1, ...q }, pode, '2026-12-24');
	test('padrão: o mês anterior, com todos os blocos', async () => {
		const d = await montar();
		expect(d).toMatchObject({ mes: '2026-11', mes_atual: false, empresa: { simples: false } });
		expect(Object.keys(d.blocos)).toEqual(['documentos', 'sped_fiscal', 'sped_contribuicoes', 'competencia', 'fechamento']);
	});
	test('sem permissão o bloco volta bloqueado e nada é consultado', async () => {
		const d = await montar({}, async () => false);
		expect(d.blocos).toEqual({
			documentos: { bloqueado: true, codigo: '368.01' }, sped_fiscal: { bloqueado: true, codigo: '383.01' },
			sped_contribuicoes: { bloqueado: true, codigo: '383.01' }, competencia: { bloqueado: true, codigo: '163.01' }, fechamento: { bloqueado: true, codigo: '1074.01' },
		});
		expect(mockConsultas.some((c) => /cad_nf|sped_|contabil_competencia/.test(c.sql.replace(/sped_dia_venc_\w+/g, '')))).toBe(false);
		expect(d.prazos.length).toBeGreaterThan(0);
	});
	test('empresa não liberada: 404; sem empresa ou mês inválido: 422', async () => {
		await expect(montar({ filial: '' })).rejects.toMatchObject({ status: 422 });
		await expect(montar({ mes: '2026-99' })).rejects.toMatchObject({ status: 422 });
		filiais.liberada.mockResolvedValue(false);
		await expect(montar()).rejects.toMatchObject({ status: 404 });
	});
	test('SPED PIS/COFINS: situação traduzida, transmitido marca o prazo', async () => {
		mockRespostas.push([/sped_contrib_geracao/, [{ id: 5, situacao: 'TRANSMITIDA', transmitida_em: '2026-12-20' }]]);
		const d = await montar();
		expect(d.blocos.sped_contribuicoes).toMatchObject({ situacao: 'OK', id: 5 });
		expect(prazo(d.prazos, 'sped_contribuicoes').feito).toBe(true);
	});
	test('sem todas as empresas da raiz, não mostra o SPED PIS/COFINS', async () => {
		contribuicoes.pessoasJuridicas.mockResolvedValue([{ raiz: '1', completa: false, empresas: [{ valor: 1 }] }]);
		expect((await montar()).blocos.sped_contribuicoes.texto).toMatch(/todas as empresas/);
	});
	test('depois do fim do PIS/COFINS', async () => {
		const d = await montar({ mes: '2027-03' });
		expect(d.blocos.sped_contribuicoes.texto).toMatch(/Não há PIS\/COFINS/);
		expect(prazo(d.prazos, 'sped_contribuicoes')).toBeUndefined();
	});
	test('banco sem a tabela do SPED ou do CT-e não derruba a tela; outro erro sobe', async () => {
		mockRespostas.push([/sped_geracao|cad_cte/, new Error("Table 'x' doesn't exist")]);
		expect((await montar()).blocos.sped_fiscal.situacao).toBe('PENDENTE');
		mockRespostas.length = 0;
		mockRespostas.push([/empresas/, [EMPRESA]], [/sped_geracao/, new Error('Unknown column')]);
		await expect(montar()).rejects.toThrow('Unknown column');
	});
});

describe('guias nos prazos', () => {
	const montarCom = (pode) => area.montar({ userId: 1 }, { filial: 1, mes: '2026-11' }, pode, '2026-12-24');
	test('guia do mês no prazo do imposto: paga marca como feito, não enviada volta nula', async () => {
		mockRespostas.unshift([/contador_guia/, [{ codigo: 5, tipo: 'PIS_COFINS', situacao: 'PAGA' }]]);
		const { prazos } = await montarCom(tudo);
		expect(prazo(prazos, 'pis_cofins')).toMatchObject({ feito: true, tipo_guia: 'PIS_COFINS', guia: { codigo: 5, situacao: 'PAGA', quantidade: 1 } });
		expect(prazo(prazos, 'icms')).toMatchObject({ tipo_guia: 'ICMS', guia: null });
		expect(prazo(prazos, 'sped_fiscal')).not.toHaveProperty('guia');
	});
	test('sem a 1076.01 os prazos ficam como antes e nada é consultado', async () => {
		const { prazos } = await montarCom(async (c) => c !== '1076.01');
		expect(prazo(prazos, 'pis_cofins')).not.toHaveProperty('guia');
		expect(mockConsultas.some((c) => /contador_guia/.test(c.sql || c))).toBe(false);
	});
});

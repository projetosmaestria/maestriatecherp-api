/*
 * Importação e antecipação do ICMS no RS (services/contabil/icms_rs), com o banco simulado: contas, meses, escolha dos itens,
 * inclusão, alteração, exclusão, permissões, filtros e a planilha da conta gráfica.
 * Rodar: npx jest test/contabil/icms_rs
 */
process.env.MULTI_EMPRESA = 'N';

jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(), condicao: jest.fn(async () => '') }));
jest.mock('../../services/fiscal/dfe/banco', () => ({
	consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), escape: (v) => `'${v}'`, emTransacao: jest.fn((t, f) => f({})),
}));
jest.mock('../../services/contabil/icms_rs/leitura', () => ({
	PRI: () => 'demo_principal', PUB: () => 'demo_publico', dataSql: (c) => c, UF_NOTA: 'uf', PARTICIPANTE: 'participante', JUNCOES_NOTA: () => '',
	lerNotas: jest.fn(), transmitidos: jest.fn(async () => new Set()),
}));

const b = require('../../services/fiscal/dfe/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { lerNotas, transmitidos } = require('../../services/contabil/icms_rs/leitura');
const R = require('../../services/contabil/icms_rs/regras');
const servico = require('../../services/contabil/icms_rs');
const controller = require('../../controllers/contabil/icms_rs');
const filtros = require('../../controllers/contabil/icms_rs_filtros');
const { compilar } = require('../../utils/filtro_avancado');

const req = { userId: 7 };
const it4 = (x = {}) => ({ ITEM: 1, PRODUTO: 5, CFOP: '2.102', CST: '200', BASE_ICMS: 1000, ALIQ_ICMS: 4, VALOR_ICMS: 40, VALOR_SUBST: 0, ...x });
const it3 = (x = {}) => ({ ITEM: 1, PRODUTO: 5, CFOP: '3.102', CST: '100', BASE_ICMS: 1000, ALIQ_ICMS: 17, VALOR_ICMS: 170, ...x });
const nota = (x = {}) => ({ codigo: 10, filial: 22, numero: 500, uf: 'SC', entrada: '2026-11-06', emissao: '2026-11-05', desembaraco: null, lancados: [], itens: [it4()], ...x });
const importada = (x = {}) => nota({ uf: 'EX', itens: [it3()], desembaraco: '2026-10-30', ...x });

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.liberada.mockResolvedValue(true);
	transmitidos.mockResolvedValue(new Set());
	b.consultar.mockImplementation(async (sql) => (/FROM demo_principal\.empresas/.test(sql) ? [{ uf: 'RS' }] : []));
	b.inserir.mockResolvedValue(3);
});

describe('regras', () => {
	test('antecipação: diferença entre a alíquota interna e o ICMS da nota, nunca negativa', () => {
		expect(R.antecipacao({ base: 1000, icms: 40, interna: 17 })).toBe(130);
		expect(R.antecipacao({ base: 100, icms: 25, interna: 17 })).toBe(0);
	});

	test.each([
		['nota de 4%', {}, true], ['nota de 12%, diferença de 5 pontos', { ALIQ_ICMS: 12 }, false], ['diferença de 6 pontos', { ALIQ_ICMS: 11 }, false], ['uso e consumo', { CFOP: '2.556' }, false],
		['com substituição tributária', { VALOR_SUBST: 5 }, false], ['CST 60', { CST: '260' }, false], ['dentro do estado', { CFOP: '1.102' }, false], ['sem base', { BASE_ICMS: 0 }, false], ['industrialização', { CFOP: '2.101' }, true],
	])('item antecipável: %s', (nome, x, esperado) => expect(R.itemAntecipavel(it4(x))).toBe(esperado));

	test.each([
		[{ tipo: 'ANTECIPACAO', entrada: '2026-12-10' }, '2026-12-01', '2027-01-01'],
		[{ tipo: 'IMPORTACAO', entrada: '2026-11-05', desembaraco: '2026-10-30', forma: 'PAGAMENTO_FATO_GERADOR' }, '2026-10-01', '2026-11-01'],
		[{ tipo: 'IMPORTACAO', entrada: '2026-11-05', desembaraco: '2026-11-04', forma: 'SISTEMA_ESPECIAL' }, '2026-11-01', '2026-12-01'],
		[{ tipo: 'IMPORTACAO', entrada: '2026-12-05', desembaraco: '2026-10-30', forma: 'SISTEMA_ESPECIAL' }, '2026-10-01', '2026-12-01'],
	])('meses de %j', (x, debito, credito) => expect(R.competencias(x)).toEqual({ debito, credito }));

	test('datas inválidas são recusadas', () => {
		expect(R.dataValida('2026-02-30')).toBe(false);
		expect(R.lerCompetencia('2026-13')).toBeNull();
		expect(R.lerCompetencia('2026-03')).toBe('2026-03-01');
	});
});

describe('notas do mês', () => {
	test('traz as que servem e conta as já lançadas', async () => {
		lerNotas.mockResolvedValue([nota(), nota({ codigo: 11, lancados: ['ANTECIPACAO'] }), nota({ codigo: 12, uf: 'RS' }), nota({ codigo: 13, itens: [it4({ ALIQ_ICMS: 12 })] })]);
		const r = await servico.candidatas(req, { filial: 22, tipo: 'antecipacao', mes: '2026-02' });
		expect(lerNotas).toHaveBeenCalledWith({ filial: 22, inicio: '2026-02-01', fim: '2026-02-28' });
		expect(r).toMatchObject({ lancadas: 1, total: 1, data: [{ nota: 10, debito: 130, desembaraco: null }] });
	});

	test('só empresa do RS liberada para o usuário', async () => {
		b.consultar.mockResolvedValue([{ uf: 'PR' }]);
		await expect(servico.candidatas(req, { filial: 1, tipo: 'IMPORTACAO', mes: '2026-11' })).rejects.toMatchObject({ tipo: 'invalido' });
		filiais.liberada.mockResolvedValue(false);
		await expect(servico.candidatas(req, { filial: 1, tipo: 'IMPORTACAO', mes: '2026-11' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('inclusão', () => {
	const gravada = () => b.inserir.mock.calls[0][1];

	test('antecipação grava os valores sugeridos e o histórico', async () => {
		lerNotas.mockResolvedValue([nota()]);
		expect(await servico.incluir(req, { tipo: 'ANTECIPACAO', notas: [{ nota: 10 }] })).toEqual({ codigos: [3], aviso: '' });
		expect(gravada()).toMatchObject({ FILIAL: 22, ID_NOTA: 10, COMPETENCIA_DEBITO: '2026-11-01', COMPETENCIA_CREDITO: '2026-12-01', TOTAL_DEBITO: 130, TOTAL_CREDITO: 130, FORMA_PAGAMENTO: null });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});

	test('importação usa a data informada ou a da declaração, e avisa o mês já transmitido', async () => {
		lerNotas.mockResolvedValue([importada()]);
		transmitidos.mockResolvedValue(new Set(['2026-10', '2026-01']));
		const r = await servico.incluir(req, { tipo: 'IMPORTACAO', forma_pagamento: 'PAGAMENTO_FATO_GERADOR', notas: [{ nota: 10 }] });
		expect(gravada()).toMatchObject({ DATA_DESEMBARACO: '2026-10-30', COMPETENCIA_DEBITO: '2026-10-01', COMPETENCIA_CREDITO: '2026-11-01', TOTAL_DEBITO: 170 });
		expect(r.aviso).toContain('10/2026');
		expect(r.aviso).not.toContain('01/2026');
	});

	test.each([
		['sem notas', { tipo: 'ANTECIPACAO', notas: [] }, [], 'invalido'],
		['tipo errado', { tipo: 'X', notas: [{ nota: 10 }] }, [nota()], 'invalido'],
		['sem forma de pagamento', { tipo: 'IMPORTACAO', notas: [{ nota: 10 }] }, [importada()], 'invalido'],
		['nota que não existe', { tipo: 'ANTECIPACAO', notas: [{ nota: 10 }, { nota: 11 }] }, [nota()], 'nao_encontrado'],
		['nota já lançada', { tipo: 'ANTECIPACAO', notas: [{ nota: 10 }] }, [nota({ lancados: ['ANTECIPACAO'] })], 'em_uso'],
		['nota sem item que sirva', { tipo: 'ANTECIPACAO', notas: [{ nota: 10 }] }, [importada()], 'invalido'],
		['sem data do desembaraço', { tipo: 'IMPORTACAO', forma_pagamento: 'SISTEMA_ESPECIAL', notas: [{ nota: 10 }] }, [importada({ desembaraco: null })], 'invalido'],
		['desembaraço depois da entrada', { tipo: 'IMPORTACAO', forma_pagamento: 'SISTEMA_ESPECIAL', notas: [{ nota: 10, data_desembaraco: '2026-11-07' }] }, [importada()], 'invalido'],
		['mais de 200 notas', { tipo: 'ANTECIPACAO', notas: Array.from({ length: 201 }, (_, i) => ({ nota: i + 1 })) }, [], 'invalido'],
	])('recusa: %s', async (nome, corpo, notas, tipo) => {
		lerNotas.mockResolvedValue(notas);
		await expect(servico.incluir(req, corpo)).rejects.toMatchObject({ tipo });
		expect(b.inserir).not.toHaveBeenCalled();
	});
});

describe('alteração e exclusão', () => {
	const lancamento = (x = {}) => ({ ID: 3, FILIAL: 22, TIPO: 'IMPORTACAO', ID_NOTA: 10, NOTA: 500, COMPETENCIA_DEBITO: '2026-11-01', COMPETENCIA_CREDITO: '2026-11-01', TOTAL_DEBITO: 170, TOTAL_CREDITO: 170, ...x });
	const item = (x = {}) => ({ ID_LANCAMENTO: 3, ITEM: 1, PRODUTO: 5, BASE: 1000, ALIQUOTA: 17, ICMS: 170, ALIQUOTA_INTERNA: null, VALOR_DEBITO: 170, VALOR_CREDITO: 170, ...x });
	const banco = (l, i) => b.consultar.mockImplementation(async (sql) => {
		if (/sped_icms_rs_item/.test(sql)) return i;
		if (/sped_icms_rs /.test(sql)) return l;
		return /cad_nf_espelho/.test(sql) ? [{ entrada: '2026-11-05' }] : [];
	});
	const gravado = () => b.executar.mock.calls.find(([sql]) => /^UPDATE/.test(sql))[1];
	const GUIA = { tipo: 'DOCUMENTO_ESTADUAL', numero: '123', valor: 170, vencimento: '2026-11-04', pagamento: '2026-11-04' };
	const corpo = { forma_pagamento: 'PAGAMENTO_FATO_GERADOR', data_desembaraco: '2026-11-04' };

	test('grava a guia, o crédito menor e o mês do crédito escolhido', async () => {
		banco([lancamento()], [item()]);
		await servico.alterar(req, 3, { ...corpo, guia: GUIA, mes_credito: '2026-12', itens: [{ item: 1, valor_debito: 170, valor_credito: 100 }] });
		expect(gravado()).toMatchObject({ GUIA_NUMERO: '123', GUIA_VALOR: 170, TOTAL_CREDITO: 100, COMPETENCIA_DEBITO: '2026-11-01', COMPETENCIA_CREDITO: '2026-12-01', AUTORIZACAO: null });
	});

	test('mudar a forma limpa a guia e refaz o mês do crédito', async () => {
		banco([lancamento({ GUIA_NUMERO: '1' })], [item()]);
		await servico.alterar(req, 3, { ...corpo, forma_pagamento: 'SISTEMA_ESPECIAL', guia: GUIA });
		expect(gravado()).toMatchObject({ GUIA_NUMERO: null, COMPETENCIA_CREDITO: '2026-12-01' });
	});

	test('antecipação: a alíquota informada refaz o débito; sem crédito, o mês do crédito fica vazio', async () => {
		banco([lancamento({ TIPO: 'ANTECIPACAO' })], [item({ ALIQUOTA: 4, ICMS: 40, ALIQUOTA_INTERNA: 17, VALOR_DEBITO: 130, VALOR_CREDITO: 130 })]);
		await servico.alterar(req, 3, { itens: [{ item: 1, aliquota_interna: 25, valor_credito: 0 }] });
		expect(gravado()).toMatchObject({ TOTAL_DEBITO: 210, TOTAL_CREDITO: 0, COMPETENCIA_CREDITO: null });
	});

	test.each([
		['guia incompleta', { ...corpo, guia: { numero: '1' } }], ['crédito maior que o débito', { ...corpo, itens: [{ item: 1, valor_debito: 1, valor_credito: 2 }] }],
		['débito zerado', { ...corpo, itens: [{ item: 1, valor_debito: 0, valor_credito: 0 }] }], ['autorização com letras', { ...corpo, forma_pagamento: 'COMPENSACAO_SALDO', autorizacao: 'A1' }],
		['crédito antes da entrada', { ...corpo, mes_credito: '2026-10' }], ['sem forma', { data_desembaraco: '2026-11-04' }],
	])('recusa: %s', async (nome, x) => {
		banco([lancamento()], [item()]);
		const erro = await servico.alterar(req, 3, x).catch((e) => e);
		expect(erro).toMatchObject({ tipo: 'invalido' });
		expect(erro.message).not.toContain('<br>');
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('exclui todos ou nenhum', async () => {
		banco([lancamento()], [item()]);
		await expect(servico.excluir(req, [3, 4])).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(b.executar).not.toHaveBeenCalled();
		expect(await servico.excluir(req, [3, 3])).toMatchObject({ excluidos: 1 });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});

	test('empresa não liberada não é alterada', async () => {
		banco([lancamento()], [item()]);
		filiais.liberada.mockResolvedValue(false);
		await expect(servico.alterar(req, 3, corpo)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('controller e catálogos', () => {
	const chamar = async (acao, r = {}) => {
		const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(c) { this.corpo = c; return this; } };
		await controller[acao]({ userId: 7, params: {}, query: {}, body: {}, ...r }, res);
		return res;
	};

	test.each([['index', '1068.01'], ['filtros', '1068.01'], ['opcoes', '1068.01'], ['read', '1068.01'], ['notas', '1068.02'], ['create', '1068.02'], ['update', '1068.03'], ['delete', '1068.04']])('%s exige %s', async (acao, codigo) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = await chamar(acao);
		expect(helper.verificarPermissao).toHaveBeenCalledWith(codigo, 7);
		expect(res).toMatchObject({ codigo: 403, corpo: { permissao: codigo } });
		expect(b.consultar).not.toHaveBeenCalled();
	});

	test('recusa responde 422 e erro inesperado responde 500 sem o detalhe', async () => {
		expect((await chamar('create', { body: { tipo: 'X' } })).codigo).toBe(422);
		const log = jest.spyOn(console, 'error').mockImplementation(() => {});
		b.consultar.mockRejectedValue(new Error('SELECT secreto'));
		const res = await chamar('index');
		expect(res.codigo).toBe(500);
		expect(JSON.stringify(res.corpo)).not.toContain('secreto');
		log.mockRestore();
	});

	test('atalhos compilam, colunas têm origem e toda coluna tem o campo no filtro', () => {
		filtros.ATALHOS.forEach((a) => expect(compilar(JSON.stringify(a.definicao), filtros.campos(), { permitido: () => true }).sql).toBeTruthy());
		const campos = Object.keys(filtros.campos());
		Object.entries(filtros.colunas()).forEach(([k, c]) => {
			expect(c.dado).toBeTruthy();
			expect(campos).toContain({ nota: 'numero', empresa: 'filial' }[k] || k);
		});
	});
});

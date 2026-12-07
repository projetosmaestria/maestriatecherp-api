/*
 * Tributos da pré-nota de serviço da ordem de repasse (services/imobiliaria/ordem_repasse_prenota.js) pelo serviço de tributação
 * (services/fiscal/tributacao): cabeçalho fiscal como o desktop (empresa → cliente, UF do cliente, ISS com tipo 'V', ID da
 * transação = código no IBS/CBS), conversão das regras nos campos gravados e IBS/CBS com o arredondamento Currency do desktop.
 * Sem banco: as consultas são simuladas.
 * Rodar: npx jest test/imobiliaria/ordem_repasse_prenota_tributos
 */
const mockBanco = { respostas: [], consultas: [] };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes) => {
		const r = mockBanco.respostas.find(([trecho]) => sql.includes(trecho));
		mockBanco.consultas.push({ sql, replacements: opcoes && opcoes.replacements });
		return r ? (typeof r[1] === 'function' ? r[1](opcoes && opcoes.replacements) : r[1]) : [];
	}),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0', multiEmpresa: () => false }));
// carregados por ordem_repasse_acoes.js e fora do assunto deste teste
jest.mock('../../services/geral/regra_ibscbs/consulta', () => ({}));
jest.mock('../../services/imobiliaria/ordem_repasse_faturamento', () => ({}));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({}));

const pn = require('../../services/imobiliaria/ordem_repasse_prenota');
const acoes = require('../../services/imobiliaria/ordem_repasse_acoes');
const { SEM_REGRA } = require('../../services/fiscal/tributacao/regras/ibscbs');

const EMPRESA = { FILIAL: 1, ESTADO: 'PR', ATIV_EMPR: 'S', REGIME_TRIBUT: 'N', REGIME_TRIBUT_SERVICO: 'S', SUFRAMA: '', INDICADOR_PRESENCA: 1, FRETE: 'S' };
const CLIENTE = {
	CODIGO: 50, ESTADO: 'SP', ATIV_EMPR: 'C', REGIME_TRIBUT: 'S', CONTRIB: 'N', FIS_JUR: 'J', CONSUMIDOR_FINAL: 'S',
	SUFRAMA: '', COD_CIDADE_IBGE: 3550308, INDICADOR_PRESENCA: 1, FRETE: 'S',
};

beforeEach(() => {
	mockBanco.respostas = [];
	mockBanco.consultas = [];
});

describe('cabecalhoPreNota', () => {
	test('empresa na origem, cliente no destino e UF de destino efetiva = UF do cliente (mesmo presencial sem frete)', () => {
		const ctx = pn.cabecalhoPreNota({ empresa: EMPRESA, cliente: CLIENTE, tipoTransacao: 'V', transacao: 12 });
		expect(ctx.origem).toMatchObject({ uf: 'PR', atividade: 'S', regime: 'N' });
		expect(ctx.destino).toMatchObject({ uf: 'SP', atividade: 'C', contribuinte: 'N', fisicaJuridica: 'J', ibge: 3550308 });
		expect(ctx.ufDestinoEfetiva).toBe('SP');
		expect(ctx.presencialSemFrete).toBe(false);
		expect(ctx.empresa.regimeServico).toBe('S');
		expect(ctx.transacao).toMatchObject({ codigo: 12, id: 12, tipo: 'V' });
		expect(ctx).toMatchObject({ empresaId: 1, clienteId: 50, consumidorFinal: 'S', invertida: false });
	});

	test('devolução e entrada não invertem: a empresa continua na origem', () => {
		const ctx = pn.cabecalhoPreNota({ empresa: EMPRESA, cliente: CLIENTE, tipoTransacao: 'D', transacao: 3 });
		expect(ctx.invertida).toBe(false);
		expect(ctx.origem.uf).toBe('PR');
		expect(ctx.transacao.tipo).toBe('D');
	});

	test('transacaoId informado vale para o IBS/CBS; tipo vazio vira venda', () => {
		const ctx = pn.cabecalhoPreNota({ empresa: EMPRESA, cliente: CLIENTE, tipoTransacao: '', transacao: 7, transacaoId: 99 });
		expect(ctx.transacao).toMatchObject({ codigo: 7, id: 99, tipo: 'V' });
	});

	test('cabecalhoIss força o tipo de transação V', () => {
		const ctx = pn.cabecalhoPreNota({ empresa: EMPRESA, cliente: CLIENTE, tipoTransacao: 'O', transacao: 7 });
		expect(pn.cabecalhoIss(ctx).transacao.tipo).toBe('V');
		expect(ctx.transacao.tipo).toBe('O');
	});
});

describe('conversão das regras nos campos da pré-nota', () => {
	test('camposCofins: alíquotas como Currency, flag de retenção e justificativas', () => {
		const c = pn.camposCofins({
			regraId: 8, aliquotaCofins: 3, aliquotaPis: 0.65, aliquotaCsll: 1, cstCofins: '01', cstPis: '01', reterValor: true,
			justificativaCofins: 'J1', justificativaPis: 'J2', justificativaCsll: '', valorMinimoRetencao: 10,
		});
		expect(c).toMatchObject({ rCofins: 8, cstCofins: '01', cstPis: '01', reterValor: 'S', justCofins: 'J1', justPis: 'J2', justCsll: '' });
		expect([c.aliqCofins.toString(), c.aliqPis.toString(), c.aliqCsll.toString(), c.minimo.toString()]).toEqual(['3', '0.65', '1', '10']);
	});

	test('camposCofins sem regra: CST 99 e alíquotas 0', () => {
		const c = pn.camposCofins({ regraId: 0, aliquotaCofins: 0, aliquotaPis: 0, aliquotaCsll: 0, cstCofins: '99', cstPis: '99', reterValor: false, valorMinimoRetencao: 0 });
		expect(c).toMatchObject({ rCofins: 0, cstCofins: '99', cstPis: '99', reterValor: 'N' });
		expect(c.aliqCofins.toString()).toBe('0');
	});

	test('camposIss: regra, alíquota, retenção, responsável e situação de Londrina', () => {
		expect(pn.camposIss({ regraId: 4, aliquota: 2.5, reter: true, responsavelRetencao: 'T', situacaoIssLondrina: 'TP' }))
			.toMatchObject({ rIss: 4, reterIss: 'S', respRetIss: 'T', sitIssLondrina: 'TP' });
		const sem = pn.camposIss({ regraId: 0, aliquota: 0, reter: false, responsavelRetencao: 'P', situacaoIssLondrina: 'TP' });
		expect(sem).toMatchObject({ rIss: 0, reterIss: 'N', respRetIss: 'P', sitIssLondrina: 'TP' });
		expect(sem.aliqIss.toString()).toBe('0');
	});
});

describe('regrasFiscais (consultas simuladas)', () => {
	test('CFOP formatado, regra de COFINS com o código da regra de CFOP e ISS com tipo V e o regime de serviço', async () => {
		mockBanco.respostas = [
			['.transacoes', [{ ENT_SAI: 'S', CFOP01: 5, CFOP02: 0, CFOP03: null, CFOP04: 0, CFOP05: 0, CFOP06: 0, CFOP07: 0, CFOP08: 0 }]],
			['.cad_serv', [{ CODIGO: 39, GRUPO: 2 }]],
			['.regras_cfop', [{ CODIGO: 5, CFOP: '933', APLIC_PROD: 'N', APLIC_SERV: 'G', ENT_SAI: 'S', SUBST_TRIBUT: '*', DOMINIO: '*', ATIV_EMIT: '*', CONTRIB: '*', ATIV_DEST: '*', SUFR_DEST: '*' }]],
			['.regras_cofins', [{
				CODIGO: 8, APLIC_TRANS: 'G', APLIC_SERV: 'G', TIPO_TRANS: '*', ALIQ_COFINS: '3.0000', ALIQ_PIS: '0.6500', ALIQ_CSLL: '1.0000',
				CST_COFINS: '01', CST_PIS: '01', RETER_VALOR: 'S', JUST_COFINS: '', JUST_PISPASEP: '', JUST_CSLL: '', VALOR_MINIMO_RETENCAO: '10.00',
			}]],
			['.regras_issqn', [{ CODIGO: 4, APLIC_SERV: 'G', ALIQ_ISSQN: '2.0000', RETER_ISSQN: 'N', RESP_RETENCAO_ISS: 'P', SITUACAO_ISS_LONDRINA: 'TP', APLICACAO_CIDADE: 'GERAL' }]],
		];
		const ctx = pn.cabecalhoPreNota({ empresa: EMPRESA, cliente: CLIENTE, tipoTransacao: 'O', transacao: 12 });
		const r = await pn.regrasFiscais(null, ctx, { servico: 39, codCfop: 5 });
		expect(r).toMatchObject({ cfop: '6.933', codCfop: 5, rCofins: 8, cstCofins: '01', reterValor: 'S', rIss: 4, reterIss: 'N', respRetIss: 'P', sitIssLondrina: 'TP' });
		expect([r.aliqCofins.toString(), r.aliqPis.toString(), r.aliqCsll.toString(), r.aliqIss.toString(), r.minimo.toString()]).toEqual(['3', '0.65', '1', '2', '10']);
		const cofins = mockBanco.consultas.find((c) => c.sql.includes('.regras_cofins'));
		expect(cofins.replacements).toMatchObject({ trans: 'O', cfop: 5, transacao: 12, filial: 1, regimeEmit: 'N', pessoa: 'J', consumidor: 'S', grupoServico: 2 });
		const iss = mockBanco.consultas.find((c) => c.sql.includes('.regras_issqn'));
		expect(iss.replacements).toMatchObject({ trans: 'V', regimeEmit: 'S', ufEmit: 'PR', ufDest: 'SP', ibge: '3550308', servico: 39, filial: 1 });
	});

	test('codigoRegraCfop: transação sem CFOP devolve 0 sem buscar a regra', async () => {
		mockBanco.respostas = [['.transacoes', [{ ENT_SAI: 'S', CFOPS: '' }]]];
		expect(await pn.codigoRegraCfop(null, { origem: 'PR', destino: 'PR', servico: 1, filial: 1, transacao: 1 })).toBe(0);
		expect(mockBanco.consultas.some((c) => c.sql.includes('regras_cfop'))).toBe(false);
	});
});

describe('IBS/CBS da pré-nota', () => {
	const REGRA = {
		...SEM_REGRA, regraId: 3, situacaoTributaria: '000', classificacaoTributariaCodigo: '000001', regimeTributacao: 'TRIBUTACAO_PADRAO',
		aliquotaIbsEstadual: 0.1, aliquotaCbs: 0.9, situacaoTributariaRegular: '000', aliquotaIbsEstadualRegular: 0.1, aliquotaCbsRegular: 0.9,
	};

	test('servicoIbsCbsComoDesktop: o item da lista vale como serviço, item da lista e NBS', () => {
		expect(pn.servicoIbsCbsComoDesktop('1401')).toEqual({ codigo: 1401, itemLista: 1401, nbs: 1401 });
	});

	test('arredondamento Currency como o desktop: 1.724,98 × 0,1 % = 1,72498 → 1,7250 → 1,73', () => {
		const v = pn.valoresCalculadosIbsCbs('1724.98', REGRA);
		expect(v).toMatchObject({ base: '1724.98', eIbsE: '0.10', eCbs: '0.90', vIbsE: '1.73', vIbsER: '1.73', vCbs: '15.52', vdIbsE: '0.00' });
	});

	test('diferimento: valor = cheio − diferido, com 4 casas ao par antes das 2 da coluna', () => {
		const v = pn.valoresCalculadosIbsCbs('11941.12', { ...REGRA, aliquotaIbsEstadual: 17.7, reducaoAliquotaIbsEstadual: 30, diferimentoIbsEstadual: 50 });
		// efetiva 12,39; cheio 1.479,504768; diferido 739,7524 (4 casas); valor 739,7524 → 739,75
		expect(v).toMatchObject({ eIbsE: '12.39', vdIbsE: '739.75', vIbsE: '739.75' });
	});

	test('camposIbsCbsDaRegra: regra encontrada', () => {
		const c = pn.camposIbsCbsDaRegra('1000.00', REGRA);
		expect(c).toMatchObject({
			regra: 3, situacao: '000', classificacao: '000001', base: '1000.00', aIbsE: '0.10', aCbs: '0.90', aIbsM: '0.00',
			vIbsE: '1.00', vCbs: '9.00', devIbsE: 'N', sitReg: '000', vCbsR: '9.00',
		});
	});

	test('camposIbsCbsDaRegra: nenhuma regra casou (SEM_REGRA) grava CST 000, regra nula e valores 0 com a base', () => {
		const c = pn.camposIbsCbsDaRegra('1000.00', { ...SEM_REGRA });
		expect(c).toMatchObject({ regra: null, situacao: '000', classificacao: '', base: '1000.00', vIbsE: '0.00', vCbs: '0.00', sitReg: '000', classReg: '' });
	});

	test('camposIbsCbsDaRegra: sem item de serviço (sem busca) grava zerado com a base', () => {
		const c = pn.camposIbsCbsDaRegra('-5.00', null);
		expect(c).toMatchObject({ regra: null, situacao: '000', base: '-5.00', eIbsE: '0.00', vIbsE: '0.00', devCbs: 'N' });
	});

	test('regime NENHUM zera a base e os valores', () => {
		const c = pn.camposIbsCbsDaRegra('1000.00', { ...REGRA, regimeTributacao: 'NENHUM', situacaoTributaria: '410' });
		expect(c).toMatchObject({ situacao: '410', base: '0.00', vIbsE: '0.00', vCbs: '0.00', aCbs: '0.90' });
	});

	test('valoresIbsCbs: busca a regra com consumidor final S, ID da transação = código e o item da lista do contrato', async () => {
		mockBanco.respostas = [
			['From prenota_servico Where ID', [{ LIG_ID_FILIAL: 1, LIG_ID_CLIENTE: 50, TRANSACAO: 12, ITEM_SERVICO: 1401, TOTAL_SERVICO: '1000.00', ISSQN: '20.00' }]],
			['From empresas', [EMPRESA]],
			['.cad_clie', [CLIENTE]],
			['From transacoes', [{ TIPO: 'V' }]],
			['.cli_ativ', []],
			['.regra_ibscbs', [{
				ID: 3, DOCUMENTO_FISCAL: 'NFE', TIPO_TRANSACAO: '*', EMPRESA_ID: 0, INVERTER_DESTINATARIO_EMITENTE: 'N', UF_EMITENTE: '*', REGIME_EMITENTE: '*',
				SUFRAMA_EMITENTE: '*', ATIVIDADE_EMITENTE: '*', CONTRIBUINTE: '*', CONSUMIDOR_FINAL: 'S', REGIME_DESTINATARIO: '*', SUFRAMA_DESTINATARIO: '*',
				ATIVIDADE_DESTINATARIO: '*', UF_DESTINATARIO: '*', APLICACAO_LOCAL: 'G', APLICACAO_TRANSACAO: 'E', APLICACAO_ATIVIDADE: 'G',
				APLICACAO_PRODUTO: 'N', APLICACAO_SERVICO: 'C', SITUACAO_TRIBUTARIA_ID: '000', CLASSIFICACAO_TRIBUTARIA_ID: 0,
				ALIQUOTA_IBS_ESTADUAL: '0.1000', ALIQUOTA_CBS: '0.9000', SITUACAO_TRIBUTARIA_REGULAR_ID: '000',
			}]],
			['.itens_regra_ibscbs_uf', []],
			['.atividades_regra_ibscbs', []],
			['.itens_regra_ibscbs', [{ REGRA_IBSCBS_ID: 3, TIPO: 'T', ITEM_ID: 12 }, { REGRA_IBSCBS_ID: 3, TIPO: 'I', ITEM_ID: 1401 }]],
			['.situacao_tributaria_ibscbs', [{ ID: '000', REGIME_TRIBUTACAO: 'TRIBUTACAO_PADRAO' }]],
		];
		const v = await pn.valoresIbsCbs(null, 77);
		expect(v).toMatchObject({ prenota: 77, regra: 3, situacao: '000', base: '980.00', vIbsE: '0.98', vCbs: '8.82' });
		const itens = mockBanco.consultas.find((c) => c.sql.includes('.itens_regra_ibscbs ') || c.sql.includes('.itens_regra_ibscbs\n'));
		expect(itens.replacements.lista).toEqual(expect.arrayContaining([12, 1401]));
	});

	test('valoresIbsCbs: transação sem tipo dá erro (o desktop só registra o log)', async () => {
		mockBanco.respostas = [
			['From prenota_servico Where ID', [{ LIG_ID_FILIAL: 1, LIG_ID_CLIENTE: 50, TRANSACAO: 12, ITEM_SERVICO: 1401, TOTAL_SERVICO: '1000.00', ISSQN: '0' }]],
			['From empresas', [EMPRESA]],
			['.cad_clie', [CLIENTE]],
			['From transacoes', [{ TIPO: '' }]],
		];
		await expect(pn.valoresIbsCbs(null, 77)).rejects.toThrow('Transação da pré-nota sem tipo');
	});
});

describe('alteração manual do IBS/CBS (ordem_repasse_acoes)', () => {
	test('regraIbsCbsDigitada converte os valores da tela no formato da regra', () => {
		const regra = acoes.regraIbsCbsDigitada({
			aliquota_ibs_estadual: '0.10', aliquota_ibs_municipal: '0', aliquota_cbs: '0.90', reducao_ibs_estadual: '60', reducao_ibs_municipal: '',
			reducao_cbs: '60', diferimento_ibs_estadual: '0', diferimento_ibs_municipal: null, diferimento_cbs: '0', devolucao_ibs_estadual: 'S',
			devolucao_ibs_municipal: 'N', devolucao_cbs: 'x', aliquota_ibs_estadual_regular: '0.10', aliquota_ibs_municipal_regular: '0', aliquota_cbs_regular: '0.90',
		}, 'TRIBUTACAO_PADRAO');
		expect(regra).toEqual({
			regimeTributacao: 'TRIBUTACAO_PADRAO', aliquotaIbsEstadual: 0.1, aliquotaIbsMunicipal: 0, aliquotaCbs: 0.9,
			reducaoAliquotaIbsEstadual: 60, reducaoAliquotaIbsMunicipal: 0, reducaoAliquotaCbs: 60, diferimentoIbsEstadual: 0, diferimentoIbsMunicipal: 0,
			diferimentoCbs: 0, devolucaoIbsEstadual: 'S', devolucaoIbsMunicipal: 'N', devolucaoCbs: 'N',
			aliquotaIbsEstadualRegular: 0.1, aliquotaIbsMunicipalRegular: 0, aliquotaCbsRegular: 0.9,
		});
		// 10.845,83 × 0,36 % = 39,04498800 → 39,0450 (Currency) → 39,05
		expect(pn.valoresCalculadosIbsCbs('10845.83', regra)).toMatchObject({ eCbs: '0.36', vCbs: '39.05' });
	});
});

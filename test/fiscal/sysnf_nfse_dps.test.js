/*
 * NFS-e pelo SysNF: montagem da DPS (services/fiscal/sysnf/nfse_dps.js), sem banco e sem rede. Cada regra segue o desktop
 * (VENDAS/usysnfAPI.pas): prestador, tomador, serviço, ISS, retenções, total de tributos, IBS/CBS e descrição.
 * Rodar: npx jest test/fiscal/sysnf_nfse_dps
 */
const dps = require('../../services/fiscal/sysnf/nfse_dps');

const MARCA = dps.MARCA;

function dados(extra = {}) {
	const base = {
		empresa: { CNPJ: '07.266.363/0001-12', REGIME_TRIBUT: 'S', COD_CIDADE_IBGE: 4113700, CMC: '12.345-6', TELEFONE: '(43) 3333-3333', EMAIL: 'fiscal@empresa.com.br', CNAE: '6201501' },
		param: { AMBIENTE: 2, DESCRICAO_SERV: '', DESCRICAO_SERVICO_PERSONALIZADA: 'N', IMPRIMIR_TRIBUTOS_TOTALIZADOS: 'N', SOMAR_PRODUTOS_TOTAL: 'N', IMPRIME_OBSERVACOES: 'N', IMPRIME_INF_COMPLEMENTARES: 'N' },
		nf: {
			CODIGO: 500, FILIAL: 1, TOTAL_SERVICOS: '1000.00', TOTAL_PRODUTOS: '0.00', BASE_ISSQN: '1000.00', ISSQN: '50.00', ISSQN_RETIDO: '0.00', INSS: '0.00', IRRF: '0.00',
			PIS_DEST: '0.00', COFINS_DEST: '0.00', CSLL_DEST: '0.00', DEDUCOES_ISS: '0.00', CODIGO_BENEFICIO_MUNICIPIO: '', COD_IBGE_MUNICIPIO_CREDOR_ISS: 0,
			RESP_RETENCAO_ISS: 'N', EXIG_ISS: 'EX', TIPO: 'V', C_TRIB_NAC: '010101', C_NBS: '', LISTA: '1.05', SERIE_DPS: '1', CODIGO_SERVICO_MUNICIPIO: '', PARA_CONSUMO: 'N',
			CEP_CLI_FOR: '00000-000', OBSERVACOES: '',
		},
		tomador: { CNPJ: '12.345.678/0001-95', RAZAO_SOCIAL: 'João & Cia Ltda', ENDERECO: 'Avenida São João', NUMERO: '100', COMPLEMENTO: '', BAIRRO: 'Centro', CEP: '86010-000', COD_CIDADE_IBGE: 4113700 },
		servicos: [{ MVTO_SERVICO_ID: 1, ITEM: 1, TOTAL: '1000.00', VALOR_DESCONTO: '0.00', COMPLEMENTO: '', APLICACAO: 'Manutenção de sistemas', DESCRICAO_SERVICO: 'Suporte', DADOS1: '', DADOS2: '', DADOS3: '', DADOS4: '', DADOS5: '', IBSCBS: null }],
		ibpt: null, pisCofins: null, ambiente: 'homologacao', numeroRps: 11, agora: new Date('2026-12-07T15:30:00Z'),
	};
	return { ...base, ...extra, nf: { ...base.nf, ...(extra.nf || {}) }, empresa: { ...base.empresa, ...(extra.empresa || {}) }, param: { ...base.param, ...(extra.param || {}) } };
}

describe('data e RPS', () => {
	test('data de emissão em Brasília, 1 minuto atrás; competência é a data', () => {
		const c = dps.montarDps(dados());
		expect(c.rps).toEqual({ serie: '1', numero: '11', data_emissao: '2026-12-07T12:29:00-03:00', competencia: '2026-12-07' });
		expect(c.ambiente).toBe('homologacao');
	});

	test('virada de dia: 00:30 UTC ainda é o dia anterior em Brasília', () => {
		const c = dps.montarDps(dados({ agora: new Date('2026-12-08T01:30:00Z') }));
		expect(c.rps.competencia).toBe('2026-12-07');
		expect(c.rps.data_emissao).toBe('2026-12-07T22:29:00-03:00');
	});

	test('série em branco vira 1', () => {
		expect(dps.montarDps(dados({ nf: { SERIE_DPS: '' } })).rps.serie).toBe('1');
	});
});

describe('prestador', () => {
	test('optante: me_epp e regime 1; IM só números/letras; telefone e e-mail; CNAE de 7 dígitos', () => {
		const p = dps.montarDps(dados()).prestador;
		expect(p).toEqual({
			cnpj: '07266363000112', municipio_ibge: '4113700', inscricao_municipal: '123456', telefone: '4333333333', email: 'fiscal@empresa.com.br', cnae: '6201501',
			optante_simples: 'me_epp', regime_apuracao_sn: '1',
		});
	});

	test('regime normal: nao_optante, sem regime do SN', () => {
		const p = dps.montarDps(dados({ empresa: { REGIME_TRIBUT: 'N' } })).prestador;
		expect(p.optante_simples).toBe('nao_optante');
		expect(p.regime_apuracao_sn).toBeUndefined();
	});

	test('Maringá não envia inscrição municipal; CMC 0 também não; CNAE zerado não vai', () => {
		expect(dps.montarDps(dados({ empresa: { COD_CIDADE_IBGE: 4115200 } })).prestador.inscricao_municipal).toBeUndefined();
		expect(dps.montarDps(dados({ empresa: { CMC: '0' } })).prestador.inscricao_municipal).toBeUndefined();
		expect(dps.montarDps(dados({ empresa: { CNAE: '0000000' } })).prestador.cnae).toBeUndefined();
		expect(dps.montarDps(dados({ empresa: { CNAE: '620' } })).prestador.cnae).toBeUndefined();
	});
});

describe('tomador', () => {
	test('cadastro: nome e endereço sem acento, "&" mantido no nome, só dígitos no documento e no CEP', () => {
		const t = dps.montarDps(dados()).tomador;
		expect(t).toEqual({
			documento: '12345678000195', nome: 'Joao & Cia Ltda',
			endereco: { logradouro: 'Avenida Sao Joao', numero: '100', bairro: 'Centro', municipio_ibge: '4113700', cep: '86010000' },
		});
	});

	test('o endereço gravado na nota (CEP > 00000-000) tem prioridade sobre o do cadastro', () => {
		const t = dps.montarDps(dados({ nf: { CEP_CLI_FOR: '87000-111', ENDERECO_CLI_FOR: 'Rua da Nota', NUMERO_CLI_FOR: '77', COMPLEMENTO_CLI_FOR: 'Sala 2', BAIRRO_CLI_FOR: 'Zona 7' } })).tomador;
		expect(t.endereco).toMatchObject({ logradouro: 'Rua da Nota', numero: '77', complemento: 'Sala 2', bairro: 'Zona 7', cep: '87000111' });
	});

	test('sem número, rua ou bairro: S/N e NAO INFORMADO', () => {
		const t = dps.montarDps(dados({ tomador: { CNPJ: '123.456.789-09', RAZAO_SOCIAL: 'Fulano', ENDERECO: '', NUMERO: '', BAIRRO: '', CEP: '', COD_CIDADE_IBGE: 0 } })).tomador;
		expect(t.endereco).toMatchObject({ logradouro: 'NAO INFORMADO', numero: 'S/N', bairro: 'NAO INFORMADO', municipio_ibge: '0' });
	});

	test('sem CPF/CNPJ válido a DPS segue sem tomador', () => {
		expect(dps.montarDps(dados({ tomador: { CNPJ: '', RAZAO_SOCIAL: 'X', COD_CIDADE_IBGE: 1 } })).tomador).toBeUndefined();
		expect(dps.montarDps(dados({ tomador: { CNPJ: '123', RAZAO_SOCIAL: 'X', COD_CIDADE_IBGE: 1 } })).tomador).toBeUndefined();
	});
});

describe('serviço', () => {
	test('códigos: tributação nacional, NBS, município de prestação (credor do ISS) e código municipal opcional', () => {
		const s = dps.montarDps(dados({ nf: { C_NBS: '1.1203.29.00', COD_IBGE_MUNICIPIO_CREDOR_ISS: 4104303, CODIGO_SERVICO_MUNICIPIO: '1401' } })).servico;
		expect(s).toMatchObject({ municipio_prestacao_ibge: '4104303', codigo_trib_nacional: '010101', codigo_nbs: '112032900', codigo_trib_municipal: '1401' });
		const sem = dps.montarDps(dados()).servico;
		expect(sem.municipio_prestacao_ibge).toBe('4113700');
		expect(sem.codigo_nbs).toBeUndefined();
		expect(sem.codigo_trib_municipal).toBeUndefined();
	});

	test('item de obra leva codigo_obra 0000', () => {
		expect(dps.montarDps(dados({ nf: { C_TRIB_NAC: '070201' } })).servico.codigo_obra).toBe('0000');
		expect(dps.montarDps(dados()).servico.codigo_obra).toBeUndefined();
	});

	test('descrição junta a aplicação de todos os serviços, sem acento, com \\n literal', () => {
		const servicos = [
			{ ...dados().servicos[0], APLICACAO: 'Instalação & configuração' },
			{ ...dados().servicos[0], MVTO_SERVICO_ID: 2, ITEM: 2, APLICACAO: 'Treinamento' },
		];
		const s = dps.montarDps(dados({ servicos })).servico;
		expect(s.descricao).toBe('Instalacao E configuracao\\nTreinamento\\n'.replace(/\\n$/, '\\n'));
		expect(s.descricao.includes('\n')).toBe(false); // barra + n, não quebra de linha
	});

	test('informações complementares: observações e DADOS1..5 do último serviço conforme os parâmetros', () => {
		const servicos = [{ ...dados().servicos[0], DADOS1: 'Contrato 15', DADOS2: 'Pedido 9' }];
		const c = dps.montarDps(dados({ servicos, nf: { OBSERVACOES: 'Pagar até dia 10,\nsem multa' }, param: { IMPRIME_OBSERVACOES: 'S', IMPRIME_INF_COMPLEMENTARES: 'S' } }));
		expect(c.servico.informacoes_complementares).toBe('Pagar ate dia 10;sem multa Contrato 15 Pedido 9');
		expect(dps.montarDps(dados({ servicos })).servico.informacoes_complementares).toBeUndefined();
	});

	test('modelo personalizado: seções, variáveis e fim de linha', () => {
		const modelo = [
			// o marcador de fim de linha vai no fim da linha de texto: sozinho numa linha o desktop soma ";" em todas as seções
			`${MARCA}[CABECALHO]`, `Servicos prestados:${MARCA}[FIMDELINHA]`,
			`${MARCA}[SERVICOS]`, `»S4 - R$ »A6${MARCA}[FIMDELINHA]`,
			`${MARCA}[RODAPE]`, `»A8`,
			`${MARCA}[OBSERVACAO]`, `Obs: »A7`,
		].join('\r\n');
		const servicos = [{ ...dados().servicos[0], TOTAL: '1000.00', APLICACAO: 'Suporte & apoio' }];
		const c = dps.montarDps(dados({ servicos, param: { DESCRICAO_SERVICO_PERSONALIZADA: 'S', DESCRICAO_SERV: modelo }, nf: { OBSERVACOES: 'Linha 1\nLinha 2' } }));
		expect(c.servico.descricao).toBe('Servicos prestados:\\nSuporte E apoio - R$ 1.000,00\\n\\nValor aproximado total dos tributos R$0,00 (0,00%)');
		expect(c.servico.informacoes_complementares).toBe('Obs: Linha 1;Linha 2');
	});

	test('limites: descrição e informações até 2000 caracteres', () => {
		const longo = 'a'.repeat(3000);
		const c = dps.montarDps(dados({ servicos: [{ ...dados().servicos[0], APLICACAO: longo }], nf: { OBSERVACOES: longo }, param: { IMPRIME_OBSERVACOES: 'S' } }));
		expect(c.servico.descricao.length).toBe(2000);
		expect(c.servico.informacoes_complementares.length).toBe(2000);
	});
});

describe('valores e ISS', () => {
	test('ISS normal: alíquota = ISS / base, não retido, retenções zeradas', () => {
		const v = dps.montarDps(dados()).valores;
		expect(v.servicos).toBe('1000.00');
		expect(v.iss).toEqual({ tipo: 'tributavel', retencao: 'nao_retido', aliquota: '5.00' });
		expect(v.retencoes).toEqual({ contribuicao_previdenciaria: '0.00', irrf: '0.00' });
		expect(v.desconto_incondicionado).toBeUndefined();
	});

	test('ISS retido tem prioridade e só é retido pelo tomador quando a responsabilidade é T ou P', () => {
		const v = dps.montarDps(dados({ nf: { ISSQN: '0', ISSQN_RETIDO: '30.00', RESP_RETENCAO_ISS: 'T' } })).valores;
		expect(v.iss).toMatchObject({ retencao: 'retido_tomador', aliquota: '3.00' });
		const semResp = dps.montarDps(dados({ nf: { ISSQN: '0', ISSQN_RETIDO: '30.00', RESP_RETENCAO_ISS: 'N' } })).valores;
		expect(semResp.iss.retencao).toBe('nao_retido');
	});

	test('exigibilidade: EP exportação, IM imunidade, NI sem ISS é não incidência, NI cobrando ISS segue tributável', () => {
		const tipo = (nf) => dps.montarDps(dados({ nf })).valores.iss.tipo;
		expect(tipo({ EXIG_ISS: 'EP' })).toBe('exportacao');
		expect(tipo({ EXIG_ISS: 'IM' })).toBe('imunidade');
		expect(tipo({ EXIG_ISS: 'NI', ISSQN: '0' })).toBe('nao_incidencia');
		expect(tipo({ EXIG_ISS: 'NI', ISSQN: '10' })).toBe('tributavel');
		expect(tipo({ EXIG_ISS: 'EX' })).toBe('tributavel');
	});

	test('desconto incondicionado é a soma dos descontos dos itens', () => {
		const servicos = [{ ...dados().servicos[0], VALOR_DESCONTO: '10.00' }, { ...dados().servicos[0], MVTO_SERVICO_ID: 2, VALOR_DESCONTO: '5.50' }];
		expect(dps.montarDps(dados({ servicos })).valores.desconto_incondicionado).toBe('15.50');
	});

	test('dedução: em valor; em percentual para o município 4104303; com benefício municipal vira percentual de redução', () => {
		expect(dps.montarDps(dados({ nf: { DEDUCOES_ISS: '100.00' } })).valores.deducao).toEqual({ valor: '100.00' });
		expect(dps.montarDps(dados({ nf: { DEDUCOES_ISS: '100.00', COD_IBGE_MUNICIPIO_CREDOR_ISS: 4104303 } })).valores.deducao).toEqual({ percentual: '10.00' });
		const v = dps.montarDps(dados({ nf: { DEDUCOES_ISS: '100.00', CODIGO_BENEFICIO_MUNICIPIO: 'B123' } })).valores;
		expect(v.deducao).toBeUndefined();
		expect(v.iss.beneficio_municipal).toEqual({ numero: 'B123', percentual_reducao: '10.00' });
	});

	test('retenções federais e PIS/COFINS/CSLL: tipo de retenção pela combinação retida', () => {
		const v = (nf, pc) => dps.montarDps(dados({ nf, pisCofins: pc })).valores.retencoes;
		const todas = v({ INSS: '110.00', IRRF: '15.00', PIS_DEST: '6.50', COFINS_DEST: '30.00', CSLL_DEST: '10.00' }, { reter: 'S', totalizaCsll: 'N' });
		expect(todas).toMatchObject({ contribuicao_previdenciaria: '110.00', irrf: '15.00', csll: '10.00' });
		expect(todas.pis_cofins).toEqual({ cst: '01', base_calculo: '1000.00', aliquota_pis: '0.65', aliquota_cofins: '3.00', valor_pis: '6.50', valor_cofins: '30.00', tipo_retencao: '3' });
		expect(v({ PIS_DEST: '6.50', COFINS_DEST: '30.00' }, { reter: 'S' }).pis_cofins.tipo_retencao).toBe('0');
		expect(v({ PIS_DEST: '6.50' }, { reter: 'S' }).pis_cofins.tipo_retencao).toBe('5');
		expect(v({ COFINS_DEST: '30.00' }, { reter: 'S' }).pis_cofins.tipo_retencao).toBe('6');
		expect(v({ CSLL_DEST: '10.00' }, { reter: 'S' }).pis_cofins.tipo_retencao).toBe('8');
		expect(v({ PIS_DEST: '6.50', CSLL_DEST: '10.00' }, { reter: 'S' }).pis_cofins.tipo_retencao).toBe('9');
		expect(v({ COFINS_DEST: '30.00', CSLL_DEST: '10.00' }, { reter: 'S' }).pis_cofins.tipo_retencao).toBe('7');
		expect(v({ PIS_DEST: '6.50', COFINS_DEST: '30.00' }, { reter: 'N' }).pis_cofins.tipo_retencao).toBe('0');
		expect(v({ INSS: '5.00' }, null).pis_cofins).toBeUndefined();
	});

	test('totalizar em CSLL soma PIS + COFINS + CSLL', () => {
		const r = dps.montarDps(dados({ nf: { PIS_DEST: '6.50', COFINS_DEST: '30.00', CSLL_DEST: '10.00' }, pisCofins: { reter: 'S', totalizaCsll: 'S' } })).valores.retencoes;
		expect(r.csll).toBe('46.50');
	});
});

describe('total de tributos', () => {
	const ibs = (e, m, c) => ({ VALOR_IBS_ESTADUAL: e, VALOR_IBS_MUNICIPAL: m, VALOR_CBS: c });

	test('optante: percentual aproximado do IBS/CBS sobre o total dos serviços', () => {
		const servicos = [{ ...dados().servicos[0], IBSCBS: ibs('1.00', '2.00', '7.00') }];
		expect(dps.montarDps(dados({ servicos })).valores.total_tributos).toEqual({ tipo: 'simples_nacional', percentual: '1.00' });
		expect(dps.montarDps(dados()).valores.total_tributos).toEqual({ tipo: 'simples_nacional', percentual: '0.00' });
	});

	test('não optante com IBPT: percentual federal e municipal; sem IBPT: valor zerado', () => {
		const emp = { empresa: { REGIME_TRIBUT: 'N' } };
		expect(dps.montarDps(dados({ ...emp, ibpt: { ALIQNAC: '13.45', ALIQUOTAMUNICIPAL: '3.96' } })).valores.total_tributos)
			.toEqual({ tipo: 'percentual', federal: '13.45', estadual: '0', municipal: '3.96' });
		expect(dps.montarDps(dados(emp)).valores.total_tributos).toEqual({ tipo: 'valor', federal: '0', estadual: '0', municipal: '0' });
		expect(dps.montarDps(dados({ ...emp, ibpt: { ALIQNAC: '13.45', ALIQUOTAMUNICIPAL: '0' } })).valores.total_tributos.tipo).toBe('valor');
	});
});

describe('IBS/CBS', () => {
	const item = (extra = {}) => ({ SITUACAO_TRIBUTARIA_IBSCBS: '000', CLASSIFICACAO_TRIBUTARIA_IBSCBS: '000001', VALOR_IBS_ESTADUAL: 0, VALOR_IBS_MUNICIPAL: 0, VALOR_CBS: 0, ...extra });
	const com = (i, nf = {}) => dps.montarDps(dados({ servicos: [{ ...dados().servicos[0], IBSCBS: i }], nf })).ibs_cbs;

	test('só vai com situação e classificação tributárias', () => {
		expect(com(item())).toEqual({ indicador_operacao: '050101', cst: '000', classificacao_tributaria: '000001', consumidor_final: false });
		expect(com(item({ SITUACAO_TRIBUTARIA_IBSCBS: '' }))).toBeUndefined();
		expect(com(item({ CLASSIFICACAO_TRIBUTARIA_IBSCBS: '' }))).toBeUndefined();
		expect(com(null)).toBeUndefined();
	});

	test('consumidor final, fornecimento e diferimento', () => {
		expect(com(item(), { PARA_CONSUMO: 'S' }).consumidor_final).toBe(true);
		expect(com(item(), { C_TRIB_NAC: '100501' }).tipo_operacao).toBe('1');
		expect(com(item({ DIFERIMENTO_IBS_ESTADUAL: '10', DIFERIMENTO_CBS: '5.5' })).diferimento).toEqual({ estadual: '10.00', municipal: '0.00', cbs: '5.50' });
	});
});

describe('conferência dos dados', () => {
	test('sem problemas', () => { expect(dps.conferirDados(dados())).toEqual([]); });

	test('lista o que falta no cadastro', () => {
		const erros = dps.conferirDados(dados({ empresa: { CNPJ: '123', COD_CIDADE_IBGE: 0 }, nf: { C_TRIB_NAC: null, TOTAL_SERVICOS: '0' }, servicos: [] }));
		expect(erros).toHaveLength(5);
		expect(erros.join(' ')).toMatch(/CNPJ/);
		expect(erros.join(' ')).toMatch(/IBGE/);
		expect(erros.join(' ')).toMatch(/tributação nacional/);
	});
});

describe('auxiliares', () => {
	test('arredondar5 arredonda para cima no 5 (não para o par)', () => {
		expect(dps.arredondar5(2.345, 2)).toBe(2.35);
		expect(dps.arredondar5(0.125, 2)).toBe(0.13);
		expect(dps.arredondar5(-2.345, 2)).toBe(-2.35);
	});

	test('valorBr no formato do Brasil e valorJson com ponto', () => {
		expect(dps.valorBr(1234.5)).toBe('1.234,50');
		expect(dps.valorJson('7.005')).toBe('7.01');
		expect(dps.valorJson(null)).toBe('0.00');
	});
});

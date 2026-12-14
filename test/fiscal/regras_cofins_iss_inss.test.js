/*
 * Testes das regras de PIS/COFINS/CSLL, ISSQN e contribuição previdenciária (services/fiscal/tributacao/regras).
 * Sem banco: a escolha entre as regras candidatas é pura e o acesso ao banco é simulado. Rodar: npx jest test/fiscal
 */
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => '`teste_publico`',
	PRI: () => '`teste_principal`',
	FIN: () => '`teste_financeiro`',
	consultar: jest.fn(),
	primeira: jest.fn(),
}));

const banco = require('../../services/fiscal/tributacao/banco');
const cofins = require('../../services/fiscal/tributacao/regras/cofins');
const issqn = require('../../services/fiscal/tributacao/regras/issqn');
const inss = require('../../services/fiscal/tributacao/regras/contribuicao_previdenciaria');

const CTX = {
	empresaId: 1,
	transacao: { id: 23, codigo: 12, tipo: 'V', entSai: 'S' },
	origem: { uf: 'PR', suframa: '', atividade: 'I', regime: 'N', contribuinte: 'S', fisicaJuridica: 'J', ibge: 4115200 },
	destino: { uf: 'SP', suframa: '', atividade: 'R', regime: 'S', contribuinte: 'S', fisicaJuridica: 'J', ibge: 3550308 },
	empresa: { uf: 'PR', suframa: '', atividade: 'I', regime: 'N', regimeServico: 'S' },
	consumidorFinal: 'N',
};
const PRODUTO = { codigo: 10, grupo: 3, subgrupo: 4, marca: 5, classFiscal: 6, tipo: 2 };

// Linha de regras_cofins com os padrões do banco
const rc = (campos) => ({
	CODIGO: 1, TIPO_TRANS: '*', ORIGEM: '*', REGIME_EMIT: '*', ATIV_EMIT: '*', DESTINO: '*', PESSOA_DEST: '*',
	CONSUM_FINAL: '*', ATIV_DEST: '*', SUFR_DEST: '*', REGIME_TRIBUT: '*', APLIC_PROD: 'G', SUBAPLIC_PROD: 'C',
	GRUPO: 0, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 0, FORNECEDOR: 0, APLIC_SERV: 'G', SUBAPLIC_SERV: 'S',
	APLIC_CFOP: 'G', APLIC_TRANS: 'G', ...campos,
});

beforeEach(() => {
	banco.consultar.mockReset();
	banco.primeira.mockReset();
});

describe('PIS/COFINS: escolha da regra', () => {
	test('específica da transação vence a geral', () => {
		const r = cofins.escolher([rc({ CODIGO: 1, APLIC_TRANS: 'G' }), rc({ CODIGO: 2, APLIC_TRANS: 'E' })], 'P');
		expect(r.CODIGO).toBe(2);
	});
	test('produto: específica > condicional > geral; subaplicação produto > classificação > grupo', () => {
		const linhas = [rc({ CODIGO: 1, APLIC_PROD: 'G' }), rc({ CODIGO: 2, APLIC_PROD: 'C' }), rc({ CODIGO: 3, APLIC_PROD: 'E', SUBAPLIC_PROD: 'G' })];
		expect(cofins.escolher(linhas, 'P').CODIGO).toBe(3);
		const sub = [rc({ CODIGO: 4, APLIC_PROD: 'E', SUBAPLIC_PROD: 'G' }), rc({ CODIGO: 5, APLIC_PROD: 'E', SUBAPLIC_PROD: 'P' }), rc({ CODIGO: 6, APLIC_PROD: 'E', SUBAPLIC_PROD: 'C' })];
		expect(cofins.escolher(sub, 'P').CODIGO).toBe(5);
	});
	test('produto não usa a prioridade de serviço (diferença do desktop)', () => {
		const linhas = [rc({ CODIGO: 1, APLIC_SERV: 'N', TIPO_TRANS: 'V' }), rc({ CODIGO: 2, APLIC_SERV: 'E' })];
		expect(cofins.escolher(linhas, 'P').CODIGO).toBe(1); // vence pelo tipo de transação, não pelo APLIC_SERV
	});
	test('serviço: específica do serviço vence a do grupo', () => {
		const linhas = [rc({ CODIGO: 1, APLIC_SERV: 'E', SUBAPLIC_SERV: 'G' }), rc({ CODIGO: 2, APLIC_SERV: 'E', SUBAPLIC_SERV: 'S' }), rc({ CODIGO: 3 })];
		expect(cofins.escolher(linhas, 'S').CODIGO).toBe(2);
	});
	test('valor informado antes do "*" e condicional mais detalhada primeiro; desempate pelo código', () => {
		expect(cofins.escolher([rc({ CODIGO: 1 }), rc({ CODIGO: 2, CONSUM_FINAL: 'N' })], 'P').CODIGO).toBe(2);
		expect(cofins.escolher([rc({ CODIGO: 1, APLIC_PROD: 'C' }), rc({ CODIGO: 2, APLIC_PROD: 'C', GRUPO: 3 })], 'P').CODIGO).toBe(2);
		expect(cofins.escolher([rc({ CODIGO: 9 }), rc({ CODIGO: 7 })], 'P').CODIGO).toBe(7);
		expect(cofins.escolher([], 'P')).toBeNull();
	});
	test('resultado: CST vazio = 99, CSLL só no serviço, campos vazios = não', () => {
		const linha = rc({ CODIGO: 8, CST_COFINS: '', CST_PIS: null, ALIQ_COFINS: '7.60', ALIQ_PIS: '1.65', ALIQ_CSLL: '1.00', FRETE_BASE: '', RETER_VALOR: 'S', INCIDENCIA_PIS: 1, INCIDENCIA_IPI_PIS: 'N', INCIDENCIA_IPI_COFINS: 'S' });
		const p = cofins.resultado(linha, 'P');
		expect(p).toMatchObject({ regraId: 8, cstCofins: '99', cstPis: '99', aliquotaCofins: 7.6, aliquotaPis: 1.65, aliquotaCsll: 0, freteNaBase: false, reterValor: true, indiceIncidenciaPis: 1, ipiNaBasePis: false, ipiNaBaseCofins: true });
		expect(cofins.resultado(linha, 'S').aliquotaCsll).toBe(1);
	});
	test('sem regra: padrões do desktop', () => {
		expect(cofins.semRegra()).toMatchObject({
			regraId: 0, cstCofins: '99', cstPis: '99', aliquotaCofins: 0, aliquotaPis: 0, aliquotaCsll: 0, reterValor: false,
			totalizaEmCsll: false, freteNaBase: false, ipiNaBasePis: true, iiNaBaseCofins: true, outrasDespesasNaBasePis: true,
			somarPisTotalNota: false, subtrairIcmsStBaseCofins: false,
		});
	});
});

describe('PIS/COFINS: entrada e consulta', () => {
	test('tipo 10 e 11 do produto vão para a posição 11/12 do TIPO_PROD (vazia: a regra condicional não casa)', () => {
		const { replacements } = cofins.montarConsulta(cofins.entrada(CTX, { produto: { ...PRODUTO, tipo: 11 } }));
		expect(replacements.posicaoTipo).toBe(12);
	});
	test('origem/destino BR × EX, SUFRAMA, CFOP e transação reais', () => {
		const e = cofins.entrada({ ...CTX, destino: { ...CTX.destino, uf: 'EX', suframa: '123' } }, { produto: PRODUTO, cfopId: 384 });
		expect(e).toMatchObject({ familia: 'P', origem: 'BR', destino: 'EX', suframaDest: 'S', cfopId: 384, transacaoCodigo: 12, filial: 1, regimeDest: 'S' });
	});
	test('serviço: grupo do serviço passado para a regra por grupo', () => {
		const e = cofins.entrada(CTX, { servico: 39 }, { codigo: 39, grupo: 7 });
		const { sql, replacements } = cofins.montarConsulta(e);
		expect(sql).toMatch(/SUBAPLIC_SERV = 'G' AND CODIGO IN \(SELECT REGRA FROM `teste_publico`\.itens_regra_cofins WHERE PROD_SERV = 'S' AND COD_ITEM = :grupoServico\)/);
		expect(replacements).toMatchObject({ servico: 39, grupoServico: 7 });
		expect(sql).not.toMatch(/:grupo\b/);
	});
	test('item de transação confere a filial; padronizado sem parâmetros de produto', () => {
		const { sql, replacements } = cofins.montarConsulta(cofins.entrada(CTX, { produto: PRODUTO, padronizado: 55 }));
		expect(sql).toMatch(/PROD_SERV = 'T' AND COD_ITEM = :transacao AND FILIAL IN \(0, :filial\)/);
		expect(sql).toMatch(/SUBAPLIC_PROD = 'Z'/);
		expect(replacements.padronizado).toBe(55);
		expect(replacements.grupo).toBeUndefined();
		for (const nome of sql.match(/:[a-zA-Z]+/g)) expect(replacements).toHaveProperty(nome.slice(1));
	});
	test('produto: posição do tipo na TIPO_PROD é o tipo + 1', () => {
		const { replacements } = cofins.montarConsulta(cofins.entrada(CTX, { produto: PRODUTO }));
		expect(replacements.posicaoTipo).toBe(3);
	});
	test('buscar sem regra devolve os padrões; serviço sem grupo lê o cad_serv', async () => {
		banco.primeira.mockResolvedValue({ GRUPO: 7 });
		banco.consultar.mockResolvedValue([]);
		const r = await cofins.buscar(CTX, { servico: 39 });
		expect(r).toEqual(cofins.semRegra());
		expect(banco.consultar.mock.calls[0][1]).toMatchObject({ servico: 39, grupoServico: 7 });
	});
	test('buscar escolhe entre as candidatas', async () => {
		banco.consultar.mockResolvedValue([rc({ CODIGO: 10, ALIQ_PIS: '1.65', CST_PIS: '01' }), rc({ CODIGO: 4, APLIC_TRANS: 'E', CST_PIS: '99' })]);
		const r = await cofins.buscar(CTX, { produto: PRODUTO });
		expect(r.regraId).toBe(4);
	});
	test('item sem produto e sem serviço: sem regra, sem consulta', async () => {
		expect(await cofins.buscar(CTX, {})).toEqual(cofins.semRegra());
		expect(banco.consultar).not.toHaveBeenCalled();
	});
});

// Linha de regras_issqn
const ri = (campos) => ({
	CODIGO: 1, TIPO_TRANS: '*', UF_EMIT: '*', REGIME_EMIT: 'N', SUFR_EMIT: '*', ATIV_EMIT: '*', UF_DEST: '*',
	CONSUM_FINAL: '*', CONTRIB: '*', SUFR_DEST: '*', ATIV_DEST: '*', APLIC_SERV: 'G', SUBAPLIC_SERV: 'S',
	APLICACAO_CIDADE: 'GERAL', ALIQ_ISSQN: '3.00', RETER_ISSQN: 'N', RESP_RETENCAO_ISS: 'P', ITEM_LISTA_SERVICO: 174,
	SITUACAO_ISS_LONDRINA: 'TP', TRIBUTACAO_MUNICIPIO_ID: 1, ...campos,
});

describe('ISSQN', () => {
	test('específica vence a geral; serviço > grupo > filial (a filial não vence mais o serviço)', () => {
		expect(issqn.escolher([ri({ CODIGO: 1 }), ri({ CODIGO: 2, APLIC_SERV: 'E', SUBAPLIC_SERV: 'F' })]).CODIGO).toBe(2);
		const linhas = [ri({ CODIGO: 3, APLIC_SERV: 'E', SUBAPLIC_SERV: 'F' }), ri({ CODIGO: 4, APLIC_SERV: 'E', SUBAPLIC_SERV: 'G' }), ri({ CODIGO: 5, APLIC_SERV: 'E', SUBAPLIC_SERV: 'S' })];
		expect(issqn.escolher(linhas).CODIGO).toBe(5);
		expect(issqn.escolher(linhas.slice(0, 2)).CODIGO).toBe(4);
	});
	test('cidade específica antes da geral, depois dos campos do cabeçalho', () => {
		expect(issqn.escolher([ri({ CODIGO: 1 }), ri({ CODIGO: 2, APLICACAO_CIDADE: 'ESPECIFICA' })]).CODIGO).toBe(2);
		expect(issqn.escolher([ri({ CODIGO: 1, UF_DEST: 'SP' }), ri({ CODIGO: 2, APLICACAO_CIDADE: 'ESPECIFICA' })]).CODIGO).toBe(1);
	});
	test('entrada: emitente é a empresa com o regime de serviço; tipo real da transação', () => {
		const e = issqn.entrada({ ...CTX, transacao: { ...CTX.transacao, tipo: 'O' } }, { servico: 39 }, { codigo: 39, grupo: 7 });
		expect(e).toMatchObject({ tipoTrans: 'O', ufEmit: 'PR', regimeEmit: 'S', ufDest: 'SP', contribuinte: 'S', municipioIbge: '3550308', filial: 1 });
		const semRegime = issqn.entrada({ ...CTX, empresa: { ...CTX.empresa, regimeServico: '' } }, { servico: 39, municipioIncidencia: 4115200 }, { codigo: 39, grupo: 0 });
		expect(semRegime).toMatchObject({ regimeEmit: 'N', municipioIbge: '4115200' });
	});
	test('consulta: ramo de grupo e cada ramo amarrado à subaplicação', () => {
		const { sql, replacements } = issqn.montarConsulta(issqn.entrada(CTX, { servico: 39 }, { codigo: 39, grupo: 7 }));
		expect(sql).toMatch(/SUBAPLIC_SERV = 'G' AND :grupoServico > 0 AND R\.CODIGO IN \(SELECT REGRA FROM `teste_publico`\.itens_regra_issqn WHERE TIPO = 'G'/);
		expect(sql).toMatch(/SUBAPLIC_SERV = 'S' AND R\.CODIGO IN \(SELECT REGRA FROM `teste_publico`\.itens_regra_issqn WHERE TIPO = 'S'/);
		expect(sql).toMatch(/SUBAPLIC_SERV = 'F' AND R\.CODIGO IN \(SELECT REGRA FROM `teste_publico`\.itens_regra_issqn WHERE TIPO = 'F'/);
		for (const nome of sql.match(/:[a-zA-Z]+/g)) expect(replacements).toHaveProperty(nome.slice(1));
	});
	test('resultado e sem regra', async () => {
		expect(issqn.resultado(ri({ CODIGO: 1, RETER_ISSQN: 'S', RESP_RETENCAO_ISS: 'T' }), '4115200')).toMatchObject({ regraId: 1, aliquota: 3, reter: true, responsavelRetencao: 'T', itemListaServico: 174, tributacaoMunicipioId: 1, aplicacaoCidade: 'GERAL' });
		banco.consultar.mockResolvedValue([]);
		const r = await issqn.buscar(CTX, { servico: { codigo: 39, grupo: 7 } });
		expect(r).toMatchObject({ regraId: 0, aliquota: 0, reter: false, responsavelRetencao: 'P', itemListaServico: 0, situacaoIssLondrina: 'TP' });
		expect(banco.primeira).not.toHaveBeenCalled();
		expect(await issqn.buscar(CTX, { produto: PRODUTO })).toEqual(issqn.semRegra());
	});
});

const rp = (campos) => ({
	CODIGO: 1, TIPO_TRANS: '*', ORIGEM: '*', REGIME_EMIT: '*', ATIV_EMIT: '*', DESTINO: '*', PESSOA_DEST: '*',
	CONSUM_FINAL: '*', ATIV_DEST: '*', APLIC_PROD: 'G', SUBAPLIC_PROD: 'C', GRUPO: 0, SUBGRUPO: 0, MARCA: 0,
	CLASS_FISCAL: 0, FORNECEDOR: 0, APLIC_SERV: 'G', SUBAPLIC_SERV: 'S', APLIC_CNAE: 'G', ALIQ_CONT: '1.50', ...campos,
});

describe('Contribuição previdenciária', () => {
	test('alíquota da coluna ALIQ_CONT; sem regra = 0', () => {
		expect(inss.resultado(rp({ CODIGO: 3, ALIQ_CONT: '2.50' }))).toEqual({ regraId: 3, aliquota: 2.5 });
		expect(inss.semRegra()).toEqual({ regraId: 0, aliquota: 0 });
	});
	test('CNAE específico entra na ordem depois da prioridade do produto', () => {
		expect(inss.escolher([rp({ CODIGO: 1 }), rp({ CODIGO: 2, APLIC_CNAE: 'E' })], 'P').CODIGO).toBe(2);
		expect(inss.escolher([rp({ CODIGO: 1, APLIC_PROD: 'E', SUBAPLIC_PROD: 'P' }), rp({ CODIGO: 2, APLIC_CNAE: 'E' })], 'P').CODIGO).toBe(1);
	});
	test('vigência no SQL, término vazio = sem fim, CNAE também no padronizado', () => {
		const e = inss.entrada(CTX, { produto: PRODUTO, padronizado: 9, cnae: 2511000 }, null, { dataEmissao: '2026-11-10' });
		const { sql, replacements } = inss.montarConsulta(e);
		expect(sql).toMatch(/DATA_INICIO <= :emissao/);
		expect(sql).toMatch(/DATA_TERMINO IS NULL OR DATA_TERMINO < '1900-01-01' OR DATA_TERMINO >= :emissao/);
		expect(sql).toMatch(/TIPO = 'C' AND COD_ITEM = :cnae/);
		expect(replacements).toMatchObject({ emissao: '2026-11-10', cnae: 2511000, padronizado: 9 });
		for (const nome of sql.match(/:[a-zA-Z]+/g)) expect(replacements).toHaveProperty(nome.slice(1));
	});
	test('data de emissão: texto, Date e padrão hoje', () => {
		expect(inss.dataSql('2026-01-05T10:00:00')).toBe('2026-01-05');
		expect(inss.dataSql(new Date(2026, 0, 5))).toBe('2026-01-05');
		expect(inss.dataSql(null)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});
	test('buscar: serviço com grupo e sem regra', async () => {
		banco.consultar.mockResolvedValue([]);
		expect(await inss.buscar(CTX, { servico: { codigo: 39, grupo: 7 } }, { cnae: 1 })).toEqual({ regraId: 0, aliquota: 0 });
		expect(banco.consultar.mock.calls[0][1]).toMatchObject({ servico: 39, grupoServico: 7, cnae: 1 });
		banco.consultar.mockResolvedValue([rp({ CODIGO: 5, ALIQ_CONT: '1.00' })]);
		expect(await inss.buscar(CTX, { produto: PRODUTO })).toEqual({ regraId: 5, aliquota: 1 });
	});
});

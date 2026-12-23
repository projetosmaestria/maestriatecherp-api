/*
 * SPED Fiscal, importação e antecipação do RS (services/sped_fiscal/icmsRs.js), sem banco: C110/C112, C195/C197, E111/E113,
 * ICMS fora do C190 e avisos.
 * Rodar: npx jest test/sped_fiscal/icmsRs
 */
process.env.MULTI_EMPRESA = 'N';

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, multiEmpresa: () => false,
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const principal = require('../../databases/sq_principal');
const { Referencias } = require('../../services/sped_fiscal/referencias');
const icmsRs = require('../../services/sped_fiscal/icmsRs');

const MES = { dtIni: '2026-11-01', dtFin: '2026-11-30' };
const lanc = (x = {}) => ({
	ID: 1, TIPO: 'IMPORTACAO', ID_NOTA: 10, CODIGO: 10, NUMERO_NF: 500, CHAVE_NFE: '4'.repeat(44), SITUACAO_NFE: 'A', CANCELADA: 'N', CLI_FOR: 'F', CODIGO_CLI_FOR: 46, MODELO: '55', ORIGEM: 'P', SERIE_CADASTRO: '1', ENT_SAI: 'E',
	DATA_EMISSAO: '2026-11-05', DATA_SAIDA_ENTRADA: '2026-11-05', DATA_DESEMBARACO: '2026-11-04', COMPETENCIA_DEBITO: '2026-11-01', COMPETENCIA_CREDITO: '2026-11-01', FORMA_PAGAMENTO: 'PAGAMENTO_FATO_GERADOR',
	GUIA_TIPO: 'GNRE', GUIA_NUMERO: '99', GUIA_VALOR: 300, GUIA_VENCIMENTO: '2026-11-04', GUIA_PAGAMENTO: '2026-11-04', TOTAL_DEBITO: 300, TOTAL_CREDITO: 200, AUTORIZACAO: null,
	itens: [{ ITEM: 1, PRODUTO: 1, ICMS: 200, VALOR_DEBITO: 200, VALOR_CREDITO: 200 }, { ITEM: 2, PRODUTO: 2, ICMS: 100, VALOR_DEBITO: 100, VALOR_CREDITO: 0 }], ...x,
});
const rodar = (linhas, x = {}) => icmsRs.montar({ ...MES, opcoes: x.opcoes }, { empresa: { ESTADO: x.uf || 'RS' }, icmsRs: linhas, notas: x.notas || [] }, new Referencias());
const codigos = (r) => r.ajustes.map((a) => [a.codigo, a.valor, a.documentos.length]);

test('paga no desembaraço: débito por item, pagamento e crédito por nota', () => {
	const r = rodar([lanc()]);
	expect(codigos(r)).toEqual([['RS000009', 300, 2], ['RS020020', 300, 1], ['RS020102', 200, 1]]);
	expect(r.resumo).toEqual({ debitos: 300, creditos: 500 });
	expect(r.avisos).toEqual([]);
});

test('nota emitida depois do mês: códigos sem documento', () => {
	expect(codigos(rodar([lanc({ DATA_EMISSAO: '2026-12-02', COMPETENCIA_CREDITO: '2026-12-01' })]))).toEqual([['RS000019', 300, 0], ['RS020220', 300, 0]]);
});

test('pagamento de outro mês não é lançado; sem a guia, avisa', () => {
	expect(codigos(rodar([lanc({ GUIA_PAGAMENTO: '2026-10-31' })])).map((x) => x[0])).toEqual(['RS000009', 'RS020102']);
	expect(rodar([lanc({ GUIA_PAGAMENTO: null })]).avisos).toMatchObject([{ reg: 'C112' }]);
});

test('sistema especial e antecipação de meses diferentes', () => {
	const r = rodar([lanc({ FORMA_PAGAMENTO: 'SISTEMA_ESPECIAL', COMPETENCIA_DEBITO: '2026-10-01' }), lanc({ TIPO: 'ANTECIPACAO', FORMA_PAGAMENTO: null, COMPETENCIA_CREDITO: '2026-12-01' }), lanc({ TIPO: 'ANTECIPACAO', FORMA_PAGAMENTO: null, COMPETENCIA_DEBITO: '2026-10-01' })]);
	expect(codigos(r)).toEqual([['RS001503', 300, 2], ['RS020002', 200, 1], ['RS021401', 200, 1]]);
});

test('fora do RS, nota cancelada e ajuste digitado em dobro', () => {
	expect(rodar([lanc()], { uf: 'PR' }).ajustes).toEqual([]);
	expect(rodar([lanc({ SITUACAO_NFE: 'C' })])).toMatchObject({ ajustes: [], avisos: [{ reg: 'E111' }] });
	expect(rodar([lanc()], { opcoes: { ajustesApuracao: [{ codigo: 'rs020102' }] } }).avisos[0].mensagem).toContain('em dobro');
});

test('nota de importação sem lançamento, com o ICMS mudado ou com ST gera aviso', () => {
	const nota = (codigo, icms, st = 0) => ({ CODIGO: codigo, NUMERO_NF: codigo, ENT_SAI: 'E', sit: { cancelada: false }, itens: [{ CFOP: '3.102', VALOR_ICMS: icms, VALOR_SUBST: st }] });
	const textos = rodar([lanc()], { notas: [nota(11, 50), nota(10, 301), nota(10, 300, 5)] }).avisos.map((a) => a.mensagem);
	expect(textos).toHaveLength(3);
	expect(textos[0]).toContain('sem o lançamento');
	expect(textos[1]).toContain('mudou');
	expect(textos[2]).toContain('ICMS ST');
});

test('C112 só com a guia paga; tipo da guia no COD_DA', () => {
	const ref = new Referencias();
	expect(icmsRs.guiaDaNota(lanc(), ref)[1]).toMatchObject({ REG: 'C112', COD_DA: '1', UF: 'RS', NUM_DA: '99', VL_DA: 300 });
	expect(icmsRs.guiaDaNota(lanc({ GUIA_TIPO: 'DOCUMENTO_ESTADUAL' }), ref)[1].COD_DA).toBe('0');
	expect(icmsRs.guiaDaNota(lanc({ FORMA_PAGAMENTO: 'SISTEMA_ESPECIAL' }), ref)).toEqual([]);
});

test('C197: item e valor só com crédito, código pelo mês do desembaraço e linha da compensação', () => {
	const gerar = (x, versao = '020') => icmsRs.ajustesDaNota(lanc(x), versao, {}, new Referencias(), (p) => `P${p}`).filter((r) => r.REG === 'C197');
	expect(gerar().map((r) => [r.COD_AJ, r.COD_ITEM, r.VL_ICMS])).toEqual([['RS99993008', 'P1', 200], ['RS99993008', '', '']]);
	expect(gerar({ DATA_DESEMBARACO: '2026-10-30' })[0].COD_AJ).toBe('RS99993007');
	expect(gerar({ FORMA_PAGAMENTO: 'COMPENSACAO_SALDO', AUTORIZACAO: '20260001234' }).pop()).toMatchObject({ COD_AJ: 'RS99993001', VL_ICMS: 300, VL_OUTROS: 20260001234 });
	expect(gerar({}, '021')[0].IND_BENEFICIO).toBe('0');
	expect(gerar({}, '020')[0]).not.toHaveProperty('IND_BENEFICIO');
});

test('o ICMS da importação sai do item, sem mexer nas outras compras', () => {
	const itens = [{ cfop: '3102', bc: 10, aliq: 17, icms: 1.7 }, { cfop: '2102', bc: 10, aliq: 12, icms: 1.2 }];
	icmsRs.zerarIcms(itens);
	expect(itens.map((i) => i.icms)).toEqual([0, 1.2]);
});

test('base sem as tabelas da tela não impede a geração; outro erro aparece', async () => {
	principal.query.mockRejectedValueOnce(new Error("Table 'x.sped_icms_rs' doesn't exist"));
	expect(await icmsRs.ler(22, MES.dtIni, MES.dtFin)).toBeNull();
	principal.query.mockRejectedValueOnce(new Error('conexão perdida'));
	await expect(icmsRs.ler(22, MES.dtIni, MES.dtFin)).rejects.toThrow('conexão');
});

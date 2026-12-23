/*
 * Testes da apuração do SPED PIS/COFINS (apuracao.js) e da conferência dos lançamentos (cadastro.lerLancamento), sem banco. Dados inventados.
 * Rodar: npx jest test/sped_contribuicoes/apuracao
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn() }));

const { apurar, repartir } = require('../../services/sped_contribuicoes/apuracao');
const { lerLancamento } = require('../../services/sped_contribuicoes/cadastro');
const { parcelaDoMes } = require('../../services/sped_contribuicoes/blocoF');

const RECEITA = (extra) => ({ tributada: 0, naoTributada: 0, exportacao: 0, cumulativa: 0, ...extra });
const ctx = (extra = {}) => ({
	regime: '1', rateio: true, dtIni: '2026-09-01', dtFin: '2026-09-30', avisos: [], bloqueios: [], lancamentos: [], naturezas: [], ncm: new Map(), cnpjs: new Map([[1, '11222333000181']]), contas: { conta: () => '3.01' },
	creditosAnteriores: { arquivo: '2026-08-01', linhas: [] }, resumo: { receitaBruta: RECEITA({ tributada: 1000 }), devolucoesVenda: [], devolucoesCompra: [] }, ...extra,
});
const valores = (cst, base, p = 1.65, c = 7.6) => ({ CST_PIS: cst, VL_BC_PIS: base, ALIQ_PIS: p, CST_COFINS: cst, VL_BC_COFINS: base, ALIQ_COFINS: c });
const venda = (cst, valor, p, c) => [{ REG: 'C100', IND_OPER: '1' }, { REG: 'C170', CFOP: '5102', VL_ITEM: valor, COD_CTA: '3.01', _produtos: [[10, valor]], ...valores(cst, valor, p, c) }];
const compra = (cst, base, cfop = '1102', p, c) => [{ REG: 'C100', IND_OPER: '0' }, { REG: 'C170', CFOP: cfop, VL_ITEM: base, ...valores(cst, base, p, c) }];
const de = (r, reg) => [...r.M, ...r['1']].filter((x) => x.REG === reg);
const textos = (l) => l.map((x) => x.mensagem).join(' | ');
const devolucao = (extra) => ({ codigo: 5, numero: 5, cfop: '5202', cst: '50', data: '2026-09-15', filial: 1, valor: 100, bcPis: 100, aliqPis: 1.65, pis: 1.65, bcCofins: 100, aliqCofins: 7.6, cofins: 7.6, ...extra });
const saldo = (origem, valor, extra) => ({ origem, tributo: 'PIS', codigo: '101', apurado: valor, descontado: 0, ressarcido: 0, compensado: 0, outros: 0, saldo: valor, ...extra });

test('repartir: partes proporcionais, com o resíduo na última que tem peso', () => {
	expect(repartir(100, [1, 1, 1])).toEqual([33.33, 33.33, 33.34]);
	expect(repartir(100, [1, 1, 0])).toEqual([50, 50, 0]);
	expect(repartir(100, [0, 0])).toEqual([100, 0]);
});

test('crédito comum rateado pela receita bruta: 101, 201 e 301', () => {
	const r = apurar(ctx({ resumo: { receitaBruta: RECEITA({ tributada: 500, naoTributada: 300, exportacao: 200 }), devolucoesVenda: [], devolucoesCompra: [] } }), [...compra('56', 1000), ...compra('50', 100)]);
	expect(de(r, 'M100').map((x) => [x.COD_CRED, x.VL_BC_PIS])).toEqual([['101', 600], ['201', 300], ['301', 200]]);
	expect(de(r, 'M105').filter((x) => x.CST_PIS === '56').map((x) => [x.VL_BC_PIS_TOT, x.VL_BC_PIS_NC, x.VL_BC_PIS, x.VL_BC_PIS_CUM])).toEqual([[1000, 1000, 500, ''], [1000, 1000, 300, ''], [1000, 1000, 200, '']]);
	expect(de(r, '1100').map((x) => [x.COD_CRED, x.SLD_CRED_FIM])).toEqual([['101', 9.9], ['201', 4.95], ['301', 3.3]]);
});

test('dois regimes: a parte cumulativa do crédito sai e a receita a 0,65% é cumulativa', () => {
	const r = apurar(ctx({ regime: '3', resumo: { receitaBruta: RECEITA({ tributada: 750, cumulativa: 250 }), devolucoesVenda: [], devolucoesCompra: [] } }), [...venda('01', 750), ...venda('01', 250, 0.65, 3), ...compra('50', 100)]);
	expect(de(r, 'M105')[0]).toMatchObject({ VL_BC_PIS_TOT: 100, VL_BC_PIS_CUM: 25, VL_BC_PIS_NC: 75, VL_BC_PIS: 75 });
	expect(de(r, 'M210').map((x) => x.COD_CONT)).toEqual(['01', '51']);
	expect(de(r, 'M205').map((x) => [x.NUM_CAMPO, x.COD_REC])).toEqual([['08', '691201'], ['12', '810902']]);
});

test('apropriação direta com CST comum bloqueia', () => {
	const c = ctx({ rateio: false });
	apurar(c, compra('53', 100));
	expect(textos(c.bloqueios)).toMatch(/apropriação direta/);
});

test('importação e alíquota diferenciada têm código próprio; CFOP fora da tabela não gera crédito', () => {
	const r = apurar(ctx(), [...compra('50', 100, '3101', 2.1, 9.65), ...compra('50', 100, '1102', 0.65, 3), ...compra('50', 100, '1949')]);
	expect(de(r, 'M100').map((x) => x.COD_CRED)).toEqual(['102', '108']);
});

test('devolução de compra: estorna o crédito e, se faltar crédito, soma na contribuição', () => {
	const com = (lista) => ctx({ resumo: { receitaBruta: RECEITA({ tributada: 1000 }), devolucoesVenda: [], devolucoesCompra: lista } });
	const r = apurar(com([devolucao()]), [...venda('01', 1000), ...compra('50', 400)]);
	expect(de(r, 'M100')[0]).toMatchObject({ VL_CRED: 6.6, VL_AJUS_REDUC: 1.65, VL_CRED_DISP: 4.95 });
	expect(de(r, 'M110')[0]).toMatchObject({ IND_AJ: '0', COD_AJ: '06', VL_AJ: 1.65, NUM_DOC: '5' });
	const c = com([devolucao()]);
	const falta = apurar(c, [...venda('01', 1000), ...compra('50', 40)]);
	expect(de(falta, 'M100')[0].VL_CRED_DISP).toBe(0);
	expect(de(falta, 'M220')[0]).toMatchObject({ IND_AJ: '1', VL_AJ: 0.99 });
	expect(de(falta, 'M210')[0].VL_CONT_PER).toBe(17.49);
	expect(textos(c.avisos)).toMatch(/maior que os créditos do mês/);
	const sem = com([devolucao({ pis: 0, bcPis: 0, cofins: 0, bcCofins: 0 })]);
	apurar(sem, compra('50', 40));
	expect(textos(sem.avisos)).toMatch(/não foi estornado/);
});

test('créditos: o mais antigo primeiro, depois os do mês; o que sobra vai para o saldo', () => {
	const linhas = [saldo('2026-08-01', 10), saldo('2026-06-01', 5, { apurado: 8, descontado: 3 })];
	const r = apurar(ctx({ creditosAnteriores: { arquivo: '2026-08-01', linhas } }), [...venda('01', 1000), ...compra('50', 400)]);
	expect(de(r, 'M200')[0]).toMatchObject({ VL_TOT_CONT_NC_PER: 16.5, VL_TOT_CRED_DESC_ANT: 15, VL_TOT_CRED_DESC: 1.5, VL_TOT_CONT_REC: 0 });
	expect(de(r, 'M100')[0]).toMatchObject({ IND_DESC_CRED: '1', VL_CRED_DESC: 1.5, SLD_CRED: 5.1 });
	expect(de(r, 'M205')).toEqual([]);
	expect(de(r, '1100').map((x) => [x.PER_APU_CRED, x.VL_CRED_DESC_PA_ANT, x.VL_CRED_DESC_EFD, x.SLD_CRED_FIM])).toEqual([['062026', 3, 5, 0], ['082026', 0, 10, 0], ['092026', 1.5, 0, 5.1]]);
	const soma = de(r, '1100').reduce((s, x) => s + x.VL_CRED_DESC_EFD, 0);
	expect(soma).toBe(de(r, 'M200')[0].VL_TOT_CRED_DESC_ANT);
	expect(r.saldos.filter((s) => s.tributo === 'PIS' && s.saldo)).toEqual([{ origem: '2026-09-01', tributo: 'PIS', codigo: '101', apurado: 6.6, descontado: 1.5, ressarcido: 0, compensado: 0, outros: 0, saldo: 5.1 }]);
});

test('ressarcimento sai do saldo antes do desconto e confere tipo e valor', () => {
	const uso = (extra) => ({ TIPO: 'USO_CREDITO', FORMA_USO: 'RESSARCIMENTO', CODIGO_APURACAO: '301', COMPETENCIA_CREDITO: '2026-08-01', VALOR_PIS: 6, VALOR_COFINS: 0, ...extra });
	const com = (l, codigo = '301') => ctx({ lancamentos: [l], creditosAnteriores: { arquivo: '2026-08-01', linhas: [saldo('2026-08-01', 10, { codigo })] } });
	const r = apurar(com(uso()), venda('01', 1000));
	expect(de(r, '1100')[0]).toMatchObject({ VL_CRED_PER_EFD: 6, VL_CRED_DESC_EFD: 4, SLD_CRED_FIM: 0 });
	const demais = com(uso({ VALOR_PIS: 11 }));
	apurar(demais, []);
	expect(textos(demais.bloqueios)).toMatch(/maior que o saldo/);
	const tipo = com(uso({ CODIGO_APURACAO: '101' }), '101');
	apurar(tipo, []);
	expect(textos(tipo.bloqueios)).toMatch(/não aceita ressarcimento/);
});

test('ajustes digitados do crédito e da contribuição', () => {
	const aj = (TIPO, SINAL, VALOR_PIS, extra) => ({ TIPO, SINAL, VALOR_PIS, VALOR_COFINS: 0, CODIGO_AJUSTE: '05', DESCRICAO: 'Ajuste', ...extra });
	const lancamentos = [aj('AJUSTE_CREDITO', 'ACRESCIMO', 2, { CODIGO_APURACAO: '106' }), aj('AJUSTE_CREDITO', 'REDUCAO', 1, { CODIGO_APURACAO: '101' }), aj('AJUSTE_CONTRIBUICAO', 'REDUCAO', 3), aj('AJUSTE_CONTRIBUICAO', 'ACRESCIMO', 1)];
	const c = ctx({ lancamentos });
	const r = apurar(c, [...venda('01', 1000), ...compra('50', 400)]);
	expect(de(r, 'M100').map((x) => [x.COD_CRED, x.VL_CRED_DISP])).toEqual([['101', 5.6], ['106', 2]]);
	expect(de(r, 'M210')[0]).toMatchObject({ VL_AJUS_ACRES: 1, VL_AJUS_REDUC: 3, VL_CONT_PER: 14.5 });
	expect(c.bloqueios).toEqual([]);
	const grande = ctx({ lancamentos: [aj('AJUSTE_CONTRIBUICAO', 'REDUCAO', 99)] });
	apurar(grande, venda('01', 1000));
	expect(textos(grande.bloqueios)).toMatch(/maior que a contribuição/);
});

test('retenção que sobra vai para o 1300, com aviso', () => {
	const c = ctx({ lancamentos: [{ TIPO: 'RETENCAO', NATUREZA_RETENCAO: 'EMPRESA_PRIVADA', VALOR_PIS: 20, VALOR_COFINS: 0 }] });
	const r = apurar(c, venda('01', 1000));
	expect(de(r, 'M200')[0]).toMatchObject({ VL_RET_NC: 16.5, VL_TOT_CONT_REC: 0 });
	expect(de(r, '1300')).toMatchObject([{ IND_NAT_RET: '03', PR_REC_RET: '092026', VL_RET_DED: 16.5, SLD_RET: 3.5 }]);
	expect(textos(c.avisos)).toMatch(/não passa sozinha/);
});

test('natureza da receita: o NCM mais específico vale antes; a falta bloqueia uma vez', () => {
	const naturezas = [{ CST: '06', NCM: '', NATUREZA: '999' }, { CST: '06', NCM: '1006', NATUREZA: '101' }, { CST: '06', NCM: '100630', NATUREZA: '102' }];
	const c = ctx({ naturezas, ncm: new Map([[10, '10063021']]) });
	const r = apurar(c, venda('06', 80, 0, 0));
	expect(de(r, 'M410')).toMatchObject([{ NAT_REC: '102', VL_REC: 80 }]);
	expect(de(r, 'M810')).toHaveLength(1);
	const falta = ctx({ ncm: new Map([[10, '10063021']]) });
	apurar(falta, venda('06', 80, 0, 0));
	expect(falta.bloqueios).toHaveLength(1);
	expect(falta.resumo.naturezasFaltando).toEqual([{ cst: '06', ncm: '10063021', valor: 80 }]);
});

test('saldo que não chegou ao mês anterior bloqueia; sem nenhum, avisa', () => {
	const velho = ctx({ creditosAnteriores: { arquivo: '2026-06-01', linhas: [] } });
	apurar(velho, []);
	expect(textos(velho.bloqueios)).toMatch(/gere os arquivos dos meses que faltam/);
	const nenhum = ctx({ creditosAnteriores: { arquivo: null, linhas: [] } });
	apurar(nenhum, []);
	expect(textos(nenhum.avisos)).toMatch(/saldo inicial/);
	const janeiro = ctx({ dtIni: '2027-01-01', dtFin: '2027-01-31', creditosAnteriores: { arquivo: '2026-12-01', linhas: [] } });
	apurar(janeiro, []);
	expect(janeiro.bloqueios).toEqual([]);
});

test('parcela do imobilizado: partes iguais, resíduo na última e nada fora do prazo', () => {
	const l = { VALOR: 100, VALOR_EXCLUIDO: 0, PARCELAS: 3, MES_AQUISICAO: '2026-11-01' };
	expect(['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01'].map((m) => parcelaDoMes(l, m))).toEqual([null, 33.33, 33.33, 33.34, null]);
});

describe('conferência dos lançamentos', () => {
	const base = { filial: 1, competencia: '2026-09', descricao: 'Teste' };
	test('depreciação certa calcula a base e os valores', () => {
		const { linha, erros } = lerLancamento({ ...base, tipo: 'DEPRECIACAO', competencia_fim: '2026-12', valor: 500, valor_excluido: 100, aliquota_pis: 1.65, aliquota_cofins: 7.6, bem: 'MAQUINA', utilizacao: 'PRODUCAO' });
		expect(erros).toEqual([]);
		expect(linha).toMatchObject({ CST: '50', NATUREZA_CREDITO: '09', COMPETENCIA: '2026-09-01', COMPETENCIA_FIM: '2026-12-01', BASE_PIS: 400, VALOR_PIS: 6.6, VALOR_COFINS: 30.4 });
	});
	test('imobilizado: o fim é o da última parcela', () => {
		const corpo = { ...base, tipo: 'AQUISICAO_IMOBILIZADO', valor: 4800, parcelas: 48, mes_aquisicao: '2026-08', aliquota_pis: 1.65, aliquota_cofins: 7.6, bem: 'MAQUINA', utilizacao: 'PRODUCAO' };
		expect(lerLancamento(corpo).linha.COMPETENCIA_FIM).toBe('2030-07-01');
		expect(lerLancamento({ ...corpo, parcelas: 1 }).erros.join()).toMatch(/terminou em 08\/2026/);
	});
	test('lista os problemas de uma vez', () => {
		expect(lerLancamento({}).erros).toEqual(['Escolha o tipo do lançamento.']);
		expect(lerLancamento({ tipo: 'OUTRA_OPERACAO', cst: '50', valor: 10 }).erros.join(' ')).toMatch(/Escolha a empresa.*Informe o mês.*descrição.*alíquotas.*fornecedor/);
		expect(lerLancamento({ ...base, tipo: 'OUTRA_OPERACAO', cst: '06', valor: 10 }).erros.join()).toMatch(/natureza da receita/);
		expect(lerLancamento({ ...base, tipo: 'RETENCAO', natureza_retencao: 'EMPRESA_PRIVADA', cnpj: '11111111111111', valor: 10, valor_pis: 1 }).erros).toEqual(['CNPJ inválido.']);
		expect(lerLancamento({ ...base, tipo: 'USO_CREDITO', forma_uso: 'RESSARCIMENTO', codigo_apuracao: '101', competencia_credito: '2026-09', valor_pis: 1 }).erros.join()).toMatch(/só desconta.*mês anterior/);
		expect(lerLancamento({ ...base, tipo: 'AJUSTE_CREDITO', sinal: 'REDUCAO', codigo_ajuste: '05', codigo_apuracao: '999', valor_pis: 1 }).erros.join()).toMatch(/código do tipo de crédito/);
	});
});

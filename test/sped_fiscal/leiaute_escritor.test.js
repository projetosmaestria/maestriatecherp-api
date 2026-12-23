/*
 * Testes do motor do SPED Fiscal (EFD ICMS/IPI), parte 2a, sem banco:
 *   - leiaute: semente JSON (numeração, versões 020/021, IND_BENEFICIO só no 021), versão pela data inicial, script SQL
 *     em dia com o JSON;
 *   - formatação dos campos: texto (pipe, controle, Latin-1, espaços), números com vírgula e casas do leiaute, inteiros
 *     com tamanho fixo, datas ddmmaaaa, tamanho máximo/exato;
 *   - escritor: abertura/encerramento dos blocos com IND_MOV/IND_DAD, contagem do x990 (0990 conta o 0000), blocos
 *     vazios, bloco 9 (9900 de todos os registros, inclusive 9900/9990/9999), 9999, obrigatórios, hierarquia, campo
 *     inexistente e campo de outra versão, CRLF e Latin-1.
 * Rodar: npx jest test/sped_fiscal/leiaute_escritor
 */
process.env.MULTI_EMPRESA = 'N';

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const fs = require('fs');
const principal = require('../../databases/sq_principal');
const leiaute = require('../../services/sped_fiscal/leiaute');
const formatar = require('../../services/sped_fiscal/formatar');
const { Escritor, paraLatin1 } = require('../../services/sped_fiscal/escritor');
const gerador = require('../../scripts/sped_leiaute_sql');
const semente = require('../../services/sped_fiscal/leiaute/registros.json');

const L020 = leiaute.doArquivo('020');
const L021 = leiaute.doArquivo('021');
const def = (lay, reg, campo) => lay.registros.get(reg).campos.find((c) => c.campo === campo);

const R0000 = { REG: '0000', COD_VER: '020', COD_FIN: '0', DT_INI: '2026-09-01', DT_FIN: '2026-09-30', NOME: 'Empresa Teste Ltda', CNPJ: '11222333000181',
	UF: 'PR', IE: '9012345678', COD_MUN: '4115200', IND_PERFIL: 'A', IND_ATIV: '1' };
const R0005 = { REG: '0005', FANTASIA: 'Teste', CEP: '87000000', END: 'Rua A', NUM: '10', BAIRRO: 'Centro' };
const R0100 = { REG: '0100', NOME: 'Contador', CPF: '52998224725', CRC: 'PR012345O1', CEP: '87000000', END: 'Rua B', BAIRRO: 'Centro', EMAIL: 'c@x.com', COD_MUN: '4115200' };
const linhas = (texto) => texto.split('\r\n').filter(Boolean);

describe('leiaute (semente e versões)', () => {
	test('versões 020 (2026) e 021 (a partir de 2027) com vigência', () => {
		expect(semente.versoes.map((v) => [v.cod_ver, v.inicio, v.fim])).toEqual([['020', '2026-01-01', '2026-12-31'], ['021', '2027-01-01', null]]);
		expect(leiaute.versaoPorData('2026-09-01')).toBe('020');
		expect(leiaute.versaoPorData('2026-12-31')).toBe('020');
		expect(leiaute.versaoPorData('01/01/2027')).toBe('021');
		expect(leiaute.versaoPorData(new Date(Date.UTC(2027, 5, 1)))).toBe('021');
		expect(() => leiaute.versaoPorData('2025-12-01')).toThrow(/Não há leiaute/);
		expect(() => leiaute.versaoPorData('xx')).toThrow(/inválida/);
	});

	test('campos numerados em sequência e IND_BENEFICIO só a partir do 021', () => {
		for (const reg of ['C197', 'E111', 'E220', '1921']) {
			expect(def(L020, reg, 'IND_BENEFICIO')).toBeUndefined();
			expect(def(L021, reg, 'IND_BENEFICIO')).toMatchObject({ tipo: 'N', tam: 1 });
			expect(L021.registros.get(reg).campos.length).toBe(L020.registros.get(reg).campos.length + 1);
			expect(L020.camposConhecidos.get(reg).has('IND_BENEFICIO')).toBe(true);
		}
		expect(def(L021, 'C197', 'IND_BENEFICIO').obrig).toBe('OC');
		expect(def(L021, 'E111', 'IND_BENEFICIO').obrig).toBe('O');
		expect(L020.registros.size).toBe(109);
	});

	test('atributos conferidos com o Guia (amostra)', () => {
		expect(def(L020, '0000', 'CNPJ')).toMatchObject({ tipo: 'C', tam: 14, fixo: true });
		expect(def(L020, '0150', 'COD_PAIS')).toMatchObject({ tipo: 'N', tam: 5, fixo: false, obrig: 'O' });
		expect(def(L020, '0220', 'FAT_CONV')).toMatchObject({ tipo: 'N', dec: 6, obrig: 'O' });
		expect(def(L020, 'C100', 'COD_PART')).toMatchObject({ obrig: 'O', obrigSaida: 'O' });
		expect(L020.registros.get('0205')).toMatchObject({ nivel: 3, pai: '0200' });
		expect(L020.registros.get('C170')).toMatchObject({ nivel: 3, pai: 'C100' });
		expect(L020.registros.get('C191')).toMatchObject({ nivel: 4, pai: 'C190' });
		expect(L020.registros.get('C191').campos.map((c) => c.campo)).toEqual(['REG', 'VL_FCP_OP', 'VL_FCP_ST', 'VL_FCP_RET']);
	});

	test('montar rejeita numeração com buraco', () => {
		const l = leiaute.linhasDoArquivo().filter((x) => !(x.REG === '0005' && x.CAMPO_NUM === 3));
		expect(() => leiaute.montar('020', l)).toThrow(/0005 não estão numerados/);
	});

	test('carregar lê do banco e avisa quando a tabela não existe', async () => {
		principal.query.mockResolvedValueOnce(leiaute.linhasDoArquivo());
		const lay = await leiaute.carregar('021');
		expect(lay.registros.get('E111').campos.length).toBe(5);
		expect(principal.query.mock.calls[0][0]).toMatch(/demo_principal.*sped_leiaute/s);
		await expect(leiaute.carregar('021')).resolves.toBe(lay); // cache
		principal.query.mockRejectedValueOnce(new Error("Table 'demo_principal.sped_leiaute' doesn't exist"));
		await expect(leiaute.carregar('020')).rejects.toThrow(/aplique o scripts_banco\/script_sped_leiaute.sql/);
	});

	test('script SQL em dia com o JSON e parametrizado', () => {
		const sql = fs.readFileSync(gerador.ARQ_SQL, 'utf8');
		expect(gerador.gerar()).toBe(sql);
		expect(gerador.gerarSax()).toBe(fs.readFileSync(gerador.ARQ_SQL_SAX, 'utf8')); // versão do "Atualizar banco"
		expect(sql).toMatch(/USE `\$\{DB_PREFIX\}_principal`;/);
		expect(sql.replace(/^--.*$/gm, '')).not.toMatch(/engepad|demo_/);
	});
});

describe('formatação dos campos', () => {
	const C = (tam, extra = {}) => ({ campo: 'X', tipo: 'C', tam, fixo: false, dec: null, ...extra });
	test('texto: pipe, controles, Latin-1, espaços', () => {
		expect(formatar.campo(C(60), '  A|B\tC\r\nD  ').texto).toBe('A B C D');
		expect(formatar.campo(C(60), 'Aço – “ótimo”…').texto).toBe('Aço - "ótimo"...');
		expect(formatar.campo(C(60), 'Ŝtraße ✓').texto).toBe('Straße');
		expect(formatar.campo(C(3), 'ABCD').erro).toMatch(/máximo é 3/);
		expect(formatar.campo(C(14, { fixo: true }), '123').erro).toMatch(/exatamente 14/);
		expect(formatar.campo(C(null), 'x'.repeat(256)).erro).toMatch(/máximo é 255/);
		expect(formatar.cortar('  abc|def  ', 5)).toBe('abc d');
	});
	test('números com vírgula, casas do leiaute e sem sinal', () => {
		const N = (dec) => ({ campo: 'VL', tipo: 'N', tam: null, fixo: false, dec });
		expect(formatar.campo(N(2), 1234.5).texto).toBe('1234,50');
		expect(formatar.campo(N(2), '10.005').texto).toBe('10,01');
		expect(formatar.campo(N(6), 2.976).texto).toBe('2,976000');
		expect(formatar.campo(N(2), 0).texto).toBe('0,00');
		expect(formatar.campo(N(2), -1).erro).toMatch(/negativo/);
		expect(formatar.campo(N(2), '1.234,56').erro).toMatch(/inválido/);
	});
	test('inteiros e datas', () => {
		expect(formatar.campo({ campo: 'COD_MUN', tipo: 'N', tam: 7, fixo: true }, 4115200).texto).toBe('4115200');
		expect(formatar.campo({ campo: 'CEP', tipo: 'N', tam: 8, fixo: true }, 1310100).texto).toBe('01310100');
		expect(formatar.campo({ campo: 'CEP', tipo: 'N', tam: 8, fixo: true }, '1310100').erro).toMatch(/exatamente 8/);
		expect(formatar.campo({ campo: 'IND', tipo: 'N', tam: 1, fixo: true }, 'A').erro).toMatch(/só algarismos/);
		const D = { campo: 'DT_INI', tipo: 'N', tam: 8, fixo: true };
		expect(formatar.campo(D, '2026-09-01').texto).toBe('01092026');
		expect(formatar.campo(D, '01/09/2026').texto).toBe('01092026');
		expect(formatar.campo(D, new Date(Date.UTC(2027, 0, 31))).texto).toBe('31012027');
		expect(formatar.campo(D, '2026-02-30').erro).toBeTruthy();
		expect(formatar.campo(D, '').texto).toBe('');
	});
});

describe('escritor', () => {
	test('arquivo mínimo: blocos vazios, contagens, bloco 9 e 9999', () => {
		const e = new Escritor(L020);
		e.bloco('0', [R0000, R0005, R0100]);
		const r = e.finalizar();
		expect(r.erros).toEqual([]);
		const ls = linhas(r.texto);
		expect(ls.slice(0, 6)).toEqual([
			'|0000|020|0|01092026|30092026|Empresa Teste Ltda|11222333000181||PR|9012345678|4115200|||A|1|',
			'|0001|0|',
			'|0005|Teste|87000000|Rua A|10||Centro||||',
			'|0100|Contador|52998224725|PR012345O1||87000000|Rua B|||Centro|||c@x.com|4115200|',
			'|0990|5|',
			'|B001|1|',
		]);
		expect(ls).toContain('|B990|2|');
		expect(ls).toContain('|C001|1|');
		expect(ls).toContain('|C990|2|');
		expect(ls).toContain('|1001|1|');
		expect(ls).toContain('|9001|0|');
		const blocosVazios = ['B', 'C', 'D', 'E', 'G', 'H', 'K', '1'];
		const regs = ['0000', '0001', '0005', '0100', '0990', ...blocosVazios.flatMap((b) => [`${b}001`, `${b}990`]), '9001', '9900', '9990', '9999'];
		const q9900 = ls.filter((l) => l.startsWith('|9900|'));
		expect(q9900.length).toBe(regs.length);
		expect(ls).toContain(`|9900|9900|${regs.length}|`);
		expect(ls).toContain('|9900|9990|1|');
		expect(ls).toContain('|9900|9999|1|');
		expect(ls).toContain(`|9990|${regs.length + 3}|`);
		expect(ls[ls.length - 1]).toBe(`|9999|${ls.length}|`);
		expect(r.qtdLinhas).toBe(ls.length);
		expect(r.totais['0000']).toBe(1);
		expect(r.totais['9900']).toBe(regs.length);
		expect(r.texto.endsWith('|\r\n')).toBe(true);
		expect(r.texto).not.toMatch(/[^\r]\n/);
	});

	test('bloco 0 com dados: IND_MOV 0 e 0990 contando o 0000; Latin-1', () => {
		const e = new Escritor(L020);
		e.bloco('0', [R0000, R0005, R0100, { REG: '0190', UNID: 'UN', DESCR: 'Unidade ção' }]);
		const r = e.finalizar();
		const ls = linhas(r.texto);
		expect(ls).toContain('|0990|6|');
		const buf = paraLatin1(r.texto);
		expect(buf.includes(Buffer.from([0xe7, 0xe3, 0x6f]))).toBe(true); // "ção" em Latin-1
	});

	test('obrigatórios, campo inexistente, campo de outra versão e tipo', () => {
		const e = new Escritor(L020);
		e.bloco('0', [R0000, { ...R0005, END: '' }, { ...R0100, XYZ: 1 }, { REG: '0150', COD_PART: 'C1', NOME: 'A', COD_PAIS: '1058', END: 'Rua', COD_MUN: 'abc' }]);
		e.bloco('E', [{ REG: 'E100', DT_INI: '2026-09-01', DT_FIN: '2026-09-30' },
			{ REG: 'E110', VL_TOT_DEBITOS: 0, VL_AJ_DEBITOS: 0, VL_TOT_AJ_DEBITOS: 0, VL_ESTORNOS_CRED: 0, VL_TOT_CREDITOS: 0, VL_AJ_CREDITOS: 0, VL_TOT_AJ_CREDITOS: 0,
				VL_ESTORNOS_DEB: 0, VL_SLD_CREDOR_ANT: 0, VL_SLD_APURADO: 0, VL_TOT_DED: 0, VL_ICMS_RECOLHER: 0, VL_SLD_CREDOR_TRANSPORTAR: 0, DEB_ESP: 0 },
			{ REG: 'E111', COD_AJ_APUR: 'PR020001', VL_AJ_APUR: 10, IND_BENEFICIO: '1' }]);
		const r = e.finalizar();
		const msg = r.erros.map((x) => `${x.reg}.${x.campo}: ${x.mensagem}`);
		expect(msg).toContain('0005.END: campo obrigatório não informado');
		expect(msg).toContain('0100.XYZ: campo XYZ não existe no registro 0100');
		expect(msg.find((m) => m.startsWith('0150.COD_MUN'))).toMatch(/só algarismos/);
		expect(msg.some((m) => m.includes('IND_BENEFICIO'))).toBe(false); // existe no 021: ignorado no 020
		expect(r.texto).toContain('|E111|PR020001||10,00|\r\n');
	});

	test('IND_BENEFICIO sai no 021', () => {
		const e = new Escritor(L021);
		e.bloco('0', [{ ...R0000, COD_VER: '021', DT_INI: '2027-01-01', DT_FIN: '2027-01-31' }, R0005, R0100]);
		e.bloco('E', [{ REG: 'E100', DT_INI: '2027-01-01', DT_FIN: '2027-01-31' },
			{ REG: 'E110', VL_TOT_DEBITOS: 0, VL_AJ_DEBITOS: 0, VL_TOT_AJ_DEBITOS: 0, VL_ESTORNOS_CRED: 0, VL_TOT_CREDITOS: 0, VL_AJ_CREDITOS: 0, VL_TOT_AJ_CREDITOS: 0,
				VL_ESTORNOS_DEB: 0, VL_SLD_CREDOR_ANT: 0, VL_SLD_APURADO: 0, VL_TOT_DED: 0, VL_ICMS_RECOLHER: 0, VL_SLD_CREDOR_TRANSPORTAR: 0, DEB_ESP: 0 },
			{ REG: 'E111', COD_AJ_APUR: 'PR020001', VL_AJ_APUR: 10 }]);
		const r = e.finalizar();
		expect(r.erros.map((x) => `${x.reg}.${x.campo}`)).toEqual(['E111.IND_BENEFICIO']);
	});

	test('hierarquia e ordem dos blocos', () => {
		const e = new Escritor(L020);
		e.bloco('0', [R0000, R0005, R0100, { REG: '0205', DESCR_ANT_ITEM: 'x', DT_INI: '2026-01-01', DT_FIN: '2026-02-01' }]);
		expect(e.erros[0].mensagem).toMatch(/fora da hierarquia: deve vir depois de um 0200/);
		e.bloco('E', []);
		expect(() => e.bloco('C', [])).toThrow(/fora de ordem/);
		expect(() => e.adicionar({ REG: 'C990', QTD_LIN_C: 2 })).toThrow(/gerado pelo escritor/);
		const r = e.finalizar();
		expect(linhas(r.texto).filter((l) => /^\|[A-Z0-9]001\|/.test(l)).map((l) => l.slice(1, 5))).toEqual(['0001', 'B001', 'C001', 'D001', 'E001', 'G001', 'H001', 'K001', '1001', '9001']);
	});

	test('0000 obrigatório como primeiro registro', () => {
		const e = new Escritor(L020);
		expect(() => e.bloco('0', [R0005])).toThrow(/0000 precisa ser o primeiro/);
		expect(() => new Escritor(L020).finalizar()).toThrow(/começar pelo registro 0000/);
	});
});

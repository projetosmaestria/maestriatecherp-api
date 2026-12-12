/*
 * Testes do bloco 0 do SPED Fiscal (services/sped_fiscal/bloco0.js), das referências (referencias.js), do motor parcial
 * (motor.js) e do histórico de gerações (geracao.js), sem banco (consultas respondidas por mock conforme a tabela):
 *   - 0000 (versão, perfil, IND_ATIV e 0002 só com IPI), 0005, 0100 com o contador da empresa ou da opção;
 *   - 0150: CNPJ alfanumérico mantido, CPF/CNPJ com zeros à esquerda, IE ISENTO vazia, exterior sem documento,
 *     SUFRAMA, participante não cadastrado vira aviso;
 *   - 0190/0200/0205/0220: unidade base, GTIN válido (não o "GTIN-13" literal nem o número do fabricante), ALIQ_ICMS
 *     vazio, CEST do produto ou único do NCM, 0205 sem sobreposição e sem gravar, 0220 com o fator do cadastro;
 *   - 0400 das transações citadas; consultas só de leitura;
 *   - referências: exclusões do desktop (modelo, 01 sem notas de serviço, não transmitida, avulsa pela série da chave);
 *   - motor: arquivo parcial com bloco B (IND_DAD 1) e demais blocos vazios;
 *   - geração: criar/concluir/falhar com SHA-256.
 * Rodar: npx jest test/sped_fiscal/bloco0
 */
process.env.MULTI_EMPRESA = 'N';

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));

const principal = require('../../databases/sq_principal');
const bloco0 = require('../../services/sped_fiscal/bloco0');
const referencias = require('../../services/sped_fiscal/referencias');
const motor = require('../../services/sped_fiscal/motor');
const geracao = require('../../services/sped_fiscal/geracao');
const leiaute = require('../../services/sped_fiscal/leiaute');

const EMPRESA = {
	FILIAL: 1, RAZAO_SOCIAL: 'Empresa Teste Ltda', NOME_FANTASIA: 'Teste', CNPJ: '11.222.333/0001-81', INSCRICAO: '901.23456-78', ESTADO: 'PR',
	COD_CIDADE_IBGE: 4115200, CMC: '0', SUFRAMA: '', ENDERECO: 'Rua A', NUMERO: '10', COMPLEMENTO: '', BAIRRO: 'Centro', CEP: '87.000-000',
	TELEFONE: '(44) 3222-1111', FAX: '', EMAIL: 'a@b.com', SPED_PERFIL_EMPRESA: 'B',
	NOME_CON: 'Contador', CPF_CON: '529.982.247-25', CRC_CON: 'PR-012345/O-1', CNPJ_CON: '', CEP_CON: '87000000', END_CON: 'Rua B', NUM_CON: '1',
	COM_CON: '', BAI_CON: 'Centro', TEL_CON: '44 3222-2222', FAX_CON: '', EMA_CON: 'c@x.com', COD_CIDCON_IBGE: '4115200',
};
const CLIENTES = [
	{ CODIGO: 1, NOME: 'Cliente | Um', FIS_JUR: 'J', DOC: '12.ABC.345/01DE-35', IE: 'ISENTO', SUFRAMA: '', PAIS: '1058', ESTADO: 'PR', COD_CIDADE_IBGE: 4115200, ENDERECO: 'Rua C', NUMERO: '1', COMPLEMENTO: '', BAIRRO: 'B' },
	{ CODIGO: 2, NOME: 'Pessoa Física', FIS_JUR: 'F', DOC: '529.982.247-25', IE: '0', SUFRAMA: '12345678', PAIS: '', ESTADO: 'AM', COD_CIDADE_IBGE: 1302603, ENDERECO: 'Rua D', NUMERO: '', COMPLEMENTO: '', BAIRRO: 'B' },
];
const FORNECEDORES = [
	{ CODIGO: 7, NOME: 'Foreign Inc', FIS_JUR: 'J', DOC: '', IE: '', SUFRAMA: '', PAIS: '2496', ESTADO: 'EX', COD_CIDADE_IBGE: 9999999, ENDERECO: 'Main St', NUMERO: '5', COMPLEMENTO: '', BAIRRO: 'Down' },
	{ CODIGO: 8, NOME: 'Fornecedor Oito', FIS_JUR: 'J', DOC: '191', IE: '12345', SUFRAMA: '', PAIS: '1058', ESTADO: 'SP', COD_CIDADE_IBGE: 3550308, ENDERECO: 'Av E', NUMERO: '9', COMPLEMENTO: 'Sala 1', BAIRRO: 'Centro' },
];
const PRODUTOS = [
	{ CODIGO: 10, DESCRICAO: 'Parafuso', TIPO: 0, CEST: '', NCM: '7318.15.00', EX: '' },
	{ CODIGO: 11, DESCRICAO: 'Chapa', TIPO: 3, CEST: '1000100', NCM: '7208.51.00', EX: '01' },
];
const UNIDADES = [
	{ PRODUTO: 10, ITEM: 1, SIGLA: 'CX', FATOR_QTDE: 100, FATOR_VAL: 100, PADR_ENT: 'S', CODIGO_BARRAS: '7891234567895', DESCRICAO: 'Caixa' },
	{ PRODUTO: 10, ITEM: 2, SIGLA: 'UN', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'N', CODIGO_BARRAS: 'GTIN-13', DESCRICAO: 'Unidade' },
	{ PRODUTO: 11, ITEM: 1, SIGLA: 'KG', FATOR_QTDE: 1, FATOR_VAL: 1, PADR_ENT: 'S', CODIGO_BARRAS: '1234567890123', DESCRICAO: 'Quilo' },
];
const REG205 = [
	{ ID: 1, PRODUTO: 10, DESCR_ANT_ITEM: 'Parafuso antigo', DT_INI: '2020-01-01', DT_FIM: '2026-09-10', ID_SPED: 0 },
	{ ID: 2, PRODUTO: 10, DESCR_ANT_ITEM: 'Parafuso repetido', DT_INI: '2020-01-01', DT_FIM: '2026-09-10', ID_SPED: 0 },
];

let consultas;
function responder(sql, { replacements = {} } = {}) {
	consultas.push(sql);
	if (/FROM demo_principal\.empresas/.test(sql)) return [EMPRESA];
	if (/cad_clie/.test(sql)) return CLIENTES.filter((c) => replacements.lote.includes(c.CODIGO));
	if (/cad_forn/.test(sql)) return FORNECEDORES.filter((c) => replacements.lote.includes(c.CODIGO));
	if (/FROM demo_publico\.cad_prod/.test(sql)) return PRODUTOS.filter((p) => replacements.lote.includes(p.CODIGO));
	if (/unid_prod U LEFT JOIN/.test(sql)) return UNIDADES.filter((u) => replacements.lote.includes(u.PRODUTO));
	if (/cad_cest/.test(sql)) return [{ NCM: '73181500', CEST: '0100100', QTD: 1 }];
	if (/cad_serv/.test(sql)) return [{ CODIGO: 3, APLICACAO: 'Serviço de corte', COD_LISTA: '1401' }];
	if (/reg205/.test(sql)) return REG205;
	if (/transacoes WHERE FILIAL/.test(sql)) return [{ CODIGO: 5, NATUREZA: 'Compra para industrialização' }];
	return [];
}

beforeEach(() => {
	consultas = [];
	principal.query.mockReset();
	principal.query.mockImplementation(async (sql, opcoes) => responder(sql, opcoes));
});

function refPadrao() {
	const ref = new referencias.Referencias();
	ref.participante('C1'); ref.participante('C2'); ref.participante('F7'); ref.participante('F8'); ref.participante('C99');
	ref.item('P10', 'CX'); ref.item('P10', 'UN'); ref.item('P11', 'KG'); ref.item('P11', 'PC'); ref.item('S3');
	ref.natureza(5); ref.natureza(6);
	return ref;
}
const CTX = { filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30', codVer: '020', opcoes: {} };
const porReg = (registros, reg) => registros.filter((r) => r.REG === reg);

describe('bloco 0', () => {
	test('0000, 0005 e 0100', async () => {
		const { registros } = await bloco0.montar(CTX, refPadrao());
		expect(registros[0]).toMatchObject({ REG: '0000', COD_VER: '020', COD_FIN: '0', CNPJ: '11222333000181', IE: '9012345678', COD_MUN: '4115200', IM: '',
			IND_PERFIL: 'B', IND_ATIV: '1' });
		expect(porReg(registros, '0002')).toEqual([]);
		expect(porReg(registros, '0005')[0]).toMatchObject({ CEP: '87000000', FONE: '4432221111', FANTASIA: 'Teste' });
		expect(porReg(registros, '0100')[0]).toMatchObject({ NOME: 'Contador', CPF: '52998224725', CRC: 'PR012345O1', FONE: '4432222222', COD_MUN: '4115200' });
	});

	test('0002 só com a apuração do IPI; contador da opção', async () => {
		const { registros, avisos } = await bloco0.montar({ ...CTX, opcoes: { apuracaoIpi: true, perfil: 'a', contador: { nome: 'Outro', crc: 'SP-1' } } }, refPadrao());
		expect(registros[0]).toMatchObject({ IND_ATIV: '0', IND_PERFIL: 'A' });
		expect(registros[1]).toEqual({ REG: '0002', CLAS_ESTAB_IND: '00' });
		expect(avisos.some((a) => a.reg === '0002')).toBe(true);
		expect(porReg(registros, '0100')[0]).toMatchObject({ NOME: 'Outro', CRC: 'SP1', CPF: '52998224725' });
	});

	test('0150: CNPJ alfanumérico, zeros à esquerda, IE, exterior, SUFRAMA e não cadastrado', async () => {
		const { registros, avisos } = await bloco0.montar(CTX, refPadrao());
		const p = porReg(registros, '0150');
		expect(p.map((r) => r.COD_PART)).toEqual(['C1', 'C2', 'F7', 'F8']);
		expect(p[0]).toMatchObject({ NOME: 'Cliente Um', CNPJ: '12ABC34501DE35', CPF: '', IE: '', COD_PAIS: '1058' });
		expect(p[1]).toMatchObject({ CPF: '52998224725', CNPJ: '', IE: '', SUFRAMA: '012345678', COD_PAIS: '1058', COD_MUN: '1302603' });
		expect(p[2]).toMatchObject({ COD_PAIS: '2496', CNPJ: '', CPF: '', IE: '', COD_MUN: '' });
		expect(p[3]).toMatchObject({ CNPJ: '00000000000191', IE: '12345' });
		expect(avisos).toContainEqual({ reg: '0150', chave: 'C99', mensagem: 'cliente 99 não cadastrado' });
		expect(avisos.some((a) => a.chave === 'C1')).toBe(false); // DV do CNPJ alfanumérico confere
	});

	test('0190, 0200, 0205 e 0220', async () => {
		const { registros, avisos } = await bloco0.montar(CTX, refPadrao());
		const regs = registros.map((r) => r.REG);
		expect(regs.indexOf('0190')).toBeLessThan(regs.indexOf('0200'));
		expect(porReg(registros, '0190')).toEqual([
			{ REG: '0190', UNID: 'CX', DESCR: 'Caixa' }, { REG: '0190', UNID: 'KG', DESCR: 'Quilo' }, { REG: '0190', UNID: 'UN', DESCR: 'Unidade' }]);
		const itens = porReg(registros, '0200');
		expect(itens.map((r) => r.COD_ITEM)).toEqual(['P10', 'P11', 'S3']);
		expect(itens[0]).toMatchObject({ UNID_INV: 'UN', TIPO_ITEM: '07', COD_NCM: '73181500', COD_GEN: '73', CEST: '0100100', ALIQ_ICMS: '', COD_BARRA: '' });
		expect(itens[1]).toMatchObject({ UNID_INV: 'KG', TIPO_ITEM: '01', EX_IPI: '01', CEST: '1000100', COD_BARRA: '' }); // 1234567890123: DV errado
		expect(itens[2]).toMatchObject({ TIPO_ITEM: '09', UNID_INV: 'UN', COD_LST: '14.01', COD_NCM: '' });
		// filhos do P10 logo depois dele: 0205 (só um, sem sobreposição) e 0220 da caixa com o GTIN válido
		const i = regs.indexOf('0200');
		expect(registros.slice(i + 1, i + 3)).toEqual([
			{ REG: '0205', DESCR_ANT_ITEM: 'Parafuso antigo', DT_INI: '2020-01-01', DT_FIM: '2026-09-10', COD_ANT_ITEM: '' },
			{ REG: '0220', UNID_CONV: 'CX', FAT_CONV: 100, COD_BARRA: '7891234567895' },
		]);
		expect(avisos.map((a) => a.mensagem)).toEqual(expect.arrayContaining([
			expect.stringMatching(/sobrepõe a anterior/), expect.stringMatching(/unidade PC usada no documento não está no cadastro/)]));
		expect(porReg(registros, '0400')).toEqual([{ REG: '0400', COD_NAT: '5', DESCR_NAT: 'Compra para industrialização' }]);
		expect(avisos).toContainEqual({ reg: '0400', chave: '6', mensagem: 'transação 6 não cadastrada na empresa' });
	});

	test('só consultas de leitura; 0205 sem o banco sped_efd', async () => {
		principal.query.mockImplementation(async (sql, opcoes) => {
			if (/reg205/.test(sql)) throw new Error("Unknown database 'demo_sped_efd'");
			return responder(sql, opcoes);
		});
		const { registros } = await bloco0.montar(CTX, refPadrao());
		expect(porReg(registros, '0205')).toEqual([]);
		expect(consultas.every((s) => /^\s*SELECT/i.test(s))).toBe(true);
	});

	test('documentos', () => {
		expect(bloco0.cnpjValido('12ABC34501DE35')).toBe(true);
		expect(bloco0.cnpjValido('11222333000181')).toBe(true);
		expect(bloco0.cnpjValido('11222333000182')).toBe(false);
		expect(bloco0.cpfValido('52998224725')).toBe(true);
		expect(bloco0.gtin('7891234567895')).toBe('7891234567895');
		expect(bloco0.gtin('GTIN-13')).toBe('');
		expect(bloco0.telefone('+55 (44) 99999-0000')).toBe('44999990000');
		expect(bloco0.documento('0', 14)).toBe('');
	});
});

describe('referências do espelho', () => {
	test('exclusões', () => {
		const n = (x) => ({ MODELO: '55', ORIGEM: 'T', ENT_SAI: 'E', SITUACAO_NFE: 'A', CFOP: '1.102', ...x });
		expect(referencias.motivoExclusao(n({ MODELO: '99' }))).toMatch(/fora do SPED/);
		expect(referencias.motivoExclusao(n({ MODELO: '01', CFOP: '1.933' }))).toMatch(/nota de serviço/);
		expect(referencias.motivoExclusao(n({ MODELO: '01', CFOP: '1.933' }), { notasServico: true })).toBeNull();
		expect(referencias.motivoExclusao(n({ ORIGEM: 'P', SITUACAO_NFE: 'N' }))).toBe('nota própria não transmitida');
		expect(referencias.motivoExclusao(n({ SITUACAO_NFE: 'N' }))).toBeNull();
		expect(referencias.motivoExclusao(n({ CFOP: '' }))).toBe('nota sem CFOP');
		expect(referencias.motivoExclusao(n({ CFOP: '1.405' }))).toMatch(/1.405/);
	});
	test('série da chave e itens', () => {
		const chave = '41260911222333000181558950000012341000012345';
		expect(referencias.serieFiscal({ MODELO: '55', ORIGEM: 'T', ENT_SAI: 'E', CHAVE_NFE: chave, SERIE_CADASTRO: '1' })).toBe('895');
		expect(referencias.serieFiscal({ MODELO: '55', ORIGEM: 'P', ENT_SAI: 'S', CHAVE_NFE: chave, SERIE_CADASTRO: '1' })).toBe('1');
		expect(referencias.temItens({ MODELO: '55', ORIGEM: 'T', ENT_SAI: 'E', SERIE_FISCAL: '895', CFOP: '1.128' })).toBe(false);
		expect(referencias.temItens({ MODELO: '55', ORIGEM: 'T', ENT_SAI: 'E', SERIE_FISCAL: '1', CFOP: '1.102' })).toBe(true);
		expect(referencias.temItens({ MODELO: '55', ORIGEM: 'P', ENT_SAI: 'E', SERIE_FISCAL: '1', CFOP: '1.202' })).toBe(false);
		expect(referencias.temItens({ MODELO: '55', ORIGEM: 'P', ENT_SAI: 'S', SERIE_FISCAL: '1', CFOP: '5.102' })).toBe(false);
	});
	test('coletarDoEspelho', async () => {
		principal.query.mockImplementation(async (sql) => {
			if (/cad_nf_espelho CN/.test(sql)) {
				return [
					{ CODIGO: 1, NUMERO_NF: 10, CLI_FOR: 'F', CODIGO_CLI_FOR: 8, SITUACAO_NFE: 'A', TRANSACAO: 5, CFOP: '1.102', CHAVE_NFE: '', MODELO: '55', ORIGEM: 'T', SERIE_CADASTRO: '1', ENT_SAI: 'E' },
					{ CODIGO: 2, NUMERO_NF: 11, CLI_FOR: 'C', CODIGO_CLI_FOR: 1, SITUACAO_NFE: 'C', TRANSACAO: 6, CFOP: '5.102', CHAVE_NFE: '', MODELO: '55', ORIGEM: 'P', SERIE_CADASTRO: '1', ENT_SAI: 'S' },
					{ CODIGO: 3, NUMERO_NF: 12, CLI_FOR: 'C', CODIGO_CLI_FOR: 2, SITUACAO_NFE: 'A', TRANSACAO: 6, CFOP: '5.102', CHAVE_NFE: '', MODELO: '99', ORIGEM: 'P', SERIE_CADASTRO: '1', ENT_SAI: 'S' },
				];
			}
			if (/mvto_produtos_espelho/.test(sql)) return [{ CHAVE_MVTO: 1, PRODUTO: 10, UNIDADE: 'cx' }];
			return [];
		});
		const { ref, resumo } = await referencias.coletarDoEspelho({ filial: 1, dtIni: '2026-09-01', dtFin: '2026-09-30' });
		expect([...ref.participantes.keys()]).toEqual(['F8']);
		expect([...ref.itens.get('P10')]).toEqual(['CX']);
		expect([...ref.naturezas]).toEqual([5]);
		expect(resumo).toMatchObject({ notas: 3, consideradas: 2, excluidas: { 'modelo 99 fora do SPED Fiscal': 1 }, ctes: 0 });
	});
});

describe('motor parcial', () => {
	test('bloco 0, bloco B com IND_DAD 1 e demais vazios', async () => {
		const r = await motor.gerarParcial({ filial: 1, ano: 2026, mes: 9, leiaute: leiaute.doArquivo('020'), ref: refPadrao() });
		expect(r.dtFin).toBe('2026-09-30');
		const ls = r.texto.split('\r\n');
		expect(ls).toContain('|B001|1|');
		expect(ls).toContain('|B990|2|');
		expect(ls).toContain('|C001|1|');
		expect(r.totais['0150']).toBe(4);
		expect(r.totais['0200']).toBe(3);
		expect(r.erros).toEqual([]);
		expect(motor.periodo(2027, 2)).toEqual({ dtIni: '2027-02-01', dtFin: '2027-02-28' });
		expect(() => motor.periodo(2026, 13)).toThrow(/inválido/);
	});
});

describe('histórico das gerações', () => {
	test('criar, concluir com SHA-256 e falhar', async () => {
		principal.query.mockImplementation(async (sql) => (/^\s*INSERT/.test(sql) ? [42, 1] : []));
		const id = await geracao.criar({ filial: 1, ano: 2026, mes: 9, dtIni: '2026-09-01', dtFin: '2026-09-30', perfil: 'A', codVer: '020', opcoes: { x: 1 }, usuario: 3 });
		expect(id).toBe(42);
		const [sql, { replacements }] = principal.query.mock.calls[0];
		expect(sql).toMatch(/INSERT INTO demo_principal\.sped_geracao/);
		expect(replacements).toMatchObject({ finalidade: '0', opcoes: '{"x":1}', usuario: 3, idOriginal: null });
		await geracao.concluir(42, { conteudo: Buffer.from('abc'), qtdLinhas: 3, totais: { '0000': 1 } });
		expect(principal.query.mock.calls[1][1].replacements).toMatchObject({ tamanho: 3, hash: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', totais: '{"0000":1}' });
		await geracao.falhar(42, 'deu erro');
		expect(principal.query.mock.calls[2][0]).toMatch(/SITUACAO = 'E'/);
		await expect(geracao.criar({ filial: 1, finalidade: '1' })).rejects.toThrow(/geração original/);
	});
});

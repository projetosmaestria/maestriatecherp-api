/*
 * Testes do arquivo da Dimob (services/imobiliaria/dimob_arquivo.js e o controller), sem banco:
 *   - funções de texto do desktop (Acentos, Espacos, campo de tamanho fixo, zeros) e a tabela de municípios;
 *   - validações (todas numa mensagem), ordem IRPF do ano exigida, filiais da raiz do CNPJ liberadas;
 *   - o TXT com os dados do demo: tamanho de cada tipo de linha (374/270/799/102), posição dos campos do R01 e do R02,
 *     sequencial de 7 posições, valores por mês somados, meses de outro locatário, locação sem valor fora, nome cortado em
 *     60, cidade fora da tabela, CRLF e latin1;
 *   - controller: 403 sem a 461.01, 422, arquivo com o log do desktop e o histórico da ordem.
 * Rodar: npx jest test/imobiliaria/dimob_arquivo
 */
const mockEstado = { regras: [] };

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0' }));
const mockPermissoes = new Set(['461.01']);
const mockFiliais = { lista: null };
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockFiliais.lista),
	liberada: jest.fn(async (req, f) => mockFiliais.lista === null || mockFiliais.lista.includes(Number(f))),
	condicao: jest.fn(async () => ''),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const arquivo = require('../../services/imobiliaria/dimob_arquivo');
const controller = require('../../controllers/imobiliaria/dimob_arquivo');

const { acentos, espacos, campo, zeros, codigoMunicipio, municipioPadrao } = arquivo._interno;
const quando = (padrao, resposta) => mockEstado.regras.unshift([padrao, resposta]);

const EMPRESAS = [
	{ f: 1, c: '11.222.333/0001-81' }, { f: 2, c: '11.222.333/0002-62' }, { f: 3, c: '99.888.777/0001-66' },
];
const NOME_LONGO = 'Distribuidora Paranaense de Materiais Elétricos e Hidráulicos para Construção Ltda';
const PARES = [
	{ ano: 2025, filial: 1, locacao: 136, proprietario: 32, locatario: 2, locatario_nome: 'Construtora Ipê Amarelo Ltda', locatario_documento: '77.524.984/0001-34',
		proprietario_nome: 'Rogerio Almeida Fontes', proprietario_documento: '418.257.630-55', inicio: '2023-07-01', endereco: 'Rua das Hortênsias', numero: '1087',
		cep: '87663-031', cidade: 'Nova Esperança', estado: 'PR' },
	{ ano: 2025, filial: 1, locacao: 137, proprietario: 31, locatario: 44, locatario_nome: 'Comercial Exemplo Ltda', locatario_documento: '11.222.333/0001-81',
		proprietario_nome: 'Helena Prado Martins', proprietario_documento: '284.613.950-07', inicio: '2023-07-01', endereco: 'Rua Pioneiro João Batista', numero: '47',
		cep: '86008-293', cidade: 'Londrina', estado: 'PR' },
	{ ano: 2025, filial: 1, locacao: 160, proprietario: 32, locatario: 90, locatario_nome: NOME_LONGO, locatario_documento: '45.723.174/0001-10',
		proprietario_nome: 'Rogerio Almeida Fontes', proprietario_documento: '418.257.630-55', inicio: null, endereco: 'Rua Paraná', numero: '1500',
		cep: '85810-010', cidade: 'Cascavel', estado: 'PR' },
	// sem valor no ano: fica de fora
	{ ano: 2025, filial: 2, locacao: 170, proprietario: 31, locatario: 14, locatario_nome: 'Pinturas', locatario_documento: '26.442.959/0001-70',
		proprietario_nome: 'Helena Prado Martins', proprietario_documento: '284.613.950-07', inicio: '2024-01-01', endereco: 'Rua', numero: '1', cep: '87000-000',
		cidade: 'Maringá', estado: 'PR' },
	// filial de outra raiz de CNPJ: fora da Dimob do declarante
	{ ano: 2025, filial: 3, locacao: 180, proprietario: 31, locatario: 15, locatario_nome: 'Outra', locatario_documento: '1', proprietario_nome: 'X',
		proprietario_documento: '1', inicio: '2024-01-01', endereco: 'R', numero: '1', cep: '1', cidade: 'Maringá', estado: 'PR' },
];
const MVTO = [
	{ competencia: 1, filial: 1, proprietario: 32, locatario: 2, locacao: 136, base: 4100, taxa: 410, ir: 0, tem_par: 1 },
	{ competencia: 1, filial: 1, proprietario: 32, locatario: 2, locacao: 136, base: 100.005, taxa: 0, ir: 0, tem_par: 1 },
	{ competencia: 4, filial: 1, proprietario: 31, locatario: 7, locacao: 137, base: 6500, taxa: 650, ir: 487.5, tem_par: 0 },
	{ competencia: 5, filial: 1, proprietario: 31, locatario: 44, locacao: 137, base: 6500, taxa: 650, ir: 487.5, tem_par: 1 },
	// outro locatário COM par próprio: não entra no par da empresa
	{ competencia: 6, filial: 1, proprietario: 31, locatario: 99, locacao: 137, base: 999, taxa: 0, ir: 0, tem_par: 1 },
	{ competencia: 12, filial: 1, proprietario: 32, locatario: 90, locacao: 160, base: 1800, taxa: 180, ir: 0, tem_par: 1 },
	{ competencia: 3, filial: 2, proprietario: 31, locatario: 14, locacao: 170, base: 0, taxa: 0, ir: 0, tem_par: 1 },
	{ competencia: 3, filial: 3, proprietario: 31, locatario: 15, locacao: 180, base: 50, taxa: 0, ir: 0, tem_par: 1 },
];
const CORPO = { filial: 1, ano: 2025, cod_municipio: '7691', cpf_responsavel: '529.982.247-25', retificadora: 'N', situacao_especial: 'N' };

beforeEach(() => {
	mockEstado.regras = [];
	mockPermissoes.clear();
	mockPermissoes.add('461.01');
	mockFiliais.lista = null;
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, op = {}) => {
		const r = mockEstado.regras.find(([p]) => p.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](op.replacements || {}, sql) : r[1];
	});
	quando(/FROM `dp_principal`\.empresas E LEFT JOIN/, [{ filial: 1, razao_social: 'Comercial Exemplo Ltda', endereco: 'Avenida das Indústrias', numero: '1500',
		cidade: 'Maringá', estado: 'PR', cep: '87065-000', cod_municipio: 7691, cnpj: '11.222.333/0001-81' }]);
	quando(/SELECT FILIAL f, CNPJ c FROM `dp_principal`\.empresas/, EMPRESAS);
	quando(/FROM `dp_principal`\.ordens_irpf/, [{ id: 17, exercicio_ir: 2026 }]);
	quando(/FROM `dp_principal`\.mvto_irpf_cnpj J/, PARES);
	quando(/FROM `dp_principal`\.mvto_irpf_dimob a/, MVTO);
});

function resposta() {
	const r = { statusCode: 200, corpo: null, cabecalhos: {} };
	r.status = jest.fn((s) => { r.statusCode = s; return r; });
	r.json = jest.fn((c) => { r.corpo = c; return r; });
	r.set = jest.fn((k, v) => { r.cabecalhos[k] = v; return r; });
	r.send = jest.fn((c) => { r.corpo = c; return r; });
	return r;
}
const req = (extra = {}) => ({ userId: 5, query: {}, params: {}, body: {}, ...extra });

describe('funções de texto do desktop', () => {
	test('Acentos, Espacos, campo e zeros', () => {
		expect(acentos('Ação Nº 1 º ª ° & ñ')).toBe('Acao No. 1 o. a. . E ñ');
		expect(espacos('123', 8, 'D', '0')).toBe('00000123');
		expect(espacos('ABC', 5, 'E', ' ')).toBe('ABC  ');
		expect(campo('ABCDEFG', 4)).toBe('ABCD');
		expect(zeros(410000.49999, 14)).toBe('00000000410000');
		expect(zeros(0.29 * 100, 3)).toBe('029');
	});
	test('tabela de municípios e o padrão por estado', () => {
		expect(codigoMunicipio('PR', 'MARINGA')).toBe('7691');
		expect(codigoMunicipio('MS', 'DOURDOS')).toBe('9073');
		expect(codigoMunicipio('PR', 'CASCAVEL')).toBe('');
		expect(municipioPadrao('PR', 1234)).toBe('7691');
		expect(municipioPadrao('MT', 1234)).toBe('1234');
	});
});

describe('validações', () => {
	test('todas as pendências numa mensagem só', async () => {
		quando(/FROM `dp_principal`\.ordens_irpf/, []);
		await expect(arquivo.validar({ filial: 1, ano: 2025, cod_municipio: 'abc', cpf_responsavel: '111.111.111-11', retificadora: 'S', situacao_especial: 'S', tipo_situacao: 0 }, {}))
			.rejects.toMatchObject({ tipo: 'invalido', detalhes: { erros: [
				'Informe o código do município do declarante (tabela de municípios da Receita Federal, até 4 dígitos).',
				'CPF do responsável inválido.',
				'Declaração retificadora: informe o número do recibo da declaração que será retificada.',
				'Situação especial: informe a data do evento e o tipo da situação.',
				'Não foi gerado movimento para Dimob desta empresa/ano-calendário: cadastre a ordem e gere o movimento em Consulta imposto de renda.',
			] } });
	});
	test('todas as filiais da raiz do CNPJ precisam estar liberadas', async () => {
		await expect(arquivo.validar(CORPO, { filiais: [1] })).rejects.toThrow(/empresas 2 não estão liberadas/);
		const p = await arquivo.validar(CORPO, { filiais: [1, 2] });
		expect(p.filiais).toEqual([1, 2]);
	});
});

describe('o arquivo (dados do demo)', () => {
	let r;
	beforeEach(async () => { r = await arquivo.montar(await arquivo.validar(CORPO, {})); });

	test('tamanho de cada tipo de linha, CRLF e latin1', () => {
		const texto = r.conteudo.toString('latin1');
		expect(texto.endsWith('\r\n')).toBe(true);
		const linhas = texto.split('\r\n').slice(0, -1);
		expect(linhas.map((l) => [l.slice(0, 3), l.length])).toEqual([['DIM', 374], ['R01', 270], ['R02', 799], ['R02', 799], ['R02', 799], ['T9 ', 102]]);
		expect([...r.conteudo].every((b) => b < 128)).toBe(true);
		expect(r.nome).toBe('Dimob2025.txt');
	});

	test('R01: posições dos campos', () => {
		const l = r.linhas[1];
		expect(l.slice(0, 3)).toBe('R01');
		expect(l.slice(3, 17)).toBe('11222333000181');
		expect(l.slice(17, 21)).toBe('2025');
		expect(l.slice(21, 43)).toBe('0' + '0000000000' + '0' + '00000000' + '00');
		expect(l.slice(43, 103)).toBe(campo('Comercial Exemplo Ltda', 60));
		expect(l.slice(103, 114)).toBe('52998224725');
		expect(l.slice(114, 234)).toBe(campo('Avenida das Industrias 1500', 120));
		expect(l.slice(234, 236)).toBe('PR');
		expect(l.slice(236, 240)).toBe('7691');
		expect(l.slice(240, 270)).toBe(campo('MARINGA', 30));
	});

	test('R02: posições, sequencial de 7, valores somados por mês, outro locatário e sem valor fora', () => {
		expect(r.resumo).toMatchObject({ pares: 4, locacoes: 3, sem_valor: 1 });
		const [a, b, c] = r.linhas.slice(2, 5);
		expect(a.slice(0, 28)).toBe('R02112223330001812025' + '0000001');
		expect(c.slice(21, 28)).toBe('0000003');
		expect(a.slice(28, 42)).toBe(campo('41825763055', 14));
		expect(a.slice(42, 102)).toBe(campo('Rogerio Almeida Fontes', 60));
		expect(a.slice(102, 116)).toBe('77524984000134');
		expect(a.slice(116, 176)).toBe(campo('Construtora Ipe Amarelo Ltda', 60));
		expect(a.slice(176, 182)).toBe('000136');
		expect(a.slice(182, 190)).toBe('01072023');
		// janeiro: 4100 + 100,005 = 4200,01 (arredondado como o FormatFloat do desktop), taxa 410, IR 0
		expect(a.slice(190, 204)).toBe('00000000420001');
		expect(a.slice(204, 218)).toBe('00000000041000');
		expect(a.slice(218, 232)).toBe('00000000000000');
		expect(a.slice(694, 695)).toBe('U');
		expect(a.slice(695, 755)).toBe(campo('Rua das Hortensias,1087', 60));
		expect(a.slice(755, 763)).toBe('87663031');
		expect(a.slice(763, 767)).toBe('7691');
		expect(a.slice(767, 787)).toBe(' '.repeat(20));
		expect(a.slice(787, 789)).toBe('PR');
		expect(a.slice(789, 799)).toBe(' '.repeat(10));
		// par da empresa (locação 137): abril de outro locatário sem par entra; junho de outro locatário com par não
		const mes = (l, m) => [l.slice(190 + (m - 1) * 42, 204 + (m - 1) * 42), l.slice(204 + (m - 1) * 42, 218 + (m - 1) * 42), l.slice(218 + (m - 1) * 42, 232 + (m - 1) * 42)];
		expect(b.slice(116, 176)).toBe(campo('Comercial Exemplo Ltda', 60));
		expect(mes(b, 4)).toEqual(['00000000650000', '00000000065000', '00000000048750']);
		expect(mes(b, 5)).toEqual(['00000000650000', '00000000065000', '00000000048750']);
		expect(mes(b, 6)).toEqual(['00000000000000', '00000000000000', '00000000000000']);
		expect(b.slice(763, 767)).toBe('7667');
		// nome com mais de 60 letras: cortado; sem início: 30121899; Cascavel fora da tabela: o padrão do PR
		expect(c.slice(116, 176)).toBe(acentos(NOME_LONGO).slice(0, 60));
		expect(c.slice(182, 190)).toBe('30121899');
		expect(c.slice(763, 767)).toBe('7691');
		expect(r.resumo.avisos.nomes_cortados).toEqual([`Locação 160 - ${NOME_LONGO}: nome do locatário com 82 letras (cortado em 60)`]);
		expect(r.resumo.avisos.municipios).toHaveLength(2);
		expect(r.resumo.avisos.sem_inicio).toHaveLength(1);
		expect(r.resumo.total).toEqual({ aluguel: 19000.01, taxa: 1890, ir: 975 });
	});
});

describe('controller', () => {
	test('403 sem a 461.01', async () => {
		mockPermissoes.clear();
		const r = resposta();
		await controller.gerar(req({ body: CORPO }), r);
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toMatch(/461 - Dimob &gt; Marcar Acessar \(461\.01\)/);
	});
	test('422 na prévia com os dados inválidos', async () => {
		const r = resposta();
		await controller.previa(req({ body: { ...CORPO, cpf_responsavel: '1' } }), r);
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['CPF do responsável inválido.']);
	});
	test('gerar: o arquivo latin1 com o log do desktop e o histórico da ordem', async () => {
		const r = resposta();
		await controller.gerar(req({ body: CORPO }), r);
		expect(r.statusCode).toBe(200);
		expect(Buffer.isBuffer(r.corpo)).toBe(true);
		expect(r.cabecalhos['Content-Type']).toBe('text/plain; charset=ISO-8859-1');
		expect(r.cabecalhos['Content-Disposition']).toBe('attachment; filename="Dimob2025.txt"');
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/^GEROU ARQUIVO DIMOB, ANO CALENDÁRIO: 2025, Filial: 1/));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ordens_irpf', registroId: 17, acao: 'A' }));
	});
});

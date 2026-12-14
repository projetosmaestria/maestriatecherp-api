/*
 * Testes da geração do NOTFIS (services/compras/notfis e o controller), sem banco, com o banco falso de
 * test/financeiro/banco_falso.js: layout PROCEDA 3.1 e 5.0 nas posições do ACBr (tamanho das linhas, campos, totais,
 * latin1 com CRLF), as regras do formulário, a prévia (notas do período e da expedição, destinatários, cubagem, avisos),
 * a geração numa transação (histórico, sequencial, arquivo guardado, banco sem cad_notfis) e a permissão 694.01.
 * Dados fictícios. Rodar: npx jest test/compras/notfis.test.js
 */
jest.mock('../../utils/banco_empresa', () => ({
	banco: (n) => ({ financeiro: 'fin', principal: 'pri', publico: 'pub' }[n] || `x_${n}`), prefixo: () => 'x', multiEmpresa: () => false, config: () => '',
	chave: () => 'x', porEmpresa: (f) => { const c = { v: f() }; return () => c.v; },
}));
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('../financeiro/banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: jest.fn((t, rotina) => rotina(t || 'T')),
		__falso: falso,
	};
});
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => null), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const colunas = require('../../services/vendas/nota_saida_nucleo/colunas');
const layout = require('../../services/compras/notfis/layout');
const regras = require('../../services/compras/notfis/regras');
const servico = require('../../services/compras/notfis');
const controller = require('../../controllers/compras/notfis');

const falso = b.__falso;

/* ---------- Dados fictícios ---------- */

const CLIENTE = {
	codigo: 501, nome: 'Maria Exemplo da Silva', documento: '123.456.789-09', ie: '', endereco: 'Rua das Flores', numero: '10', complemento: 'Ap 2',
	bairro: 'Centro', cidade: 'Cidade Exemplo', cep: '80000-000', uf: 'PR', municipio: 4106902, pais: '1058', telefone: '4199990000', contribuinte: 'N', atividade: 'U',
};
const FORNECEDOR = { ...CLIENTE, codigo: 77, nome: 'Comércio Modelo Ltda', documento: '12.345.678/0001-95', ie: '123.456.789', contribuinte: 'S', atividade: 'I' };
const EMPRESA = {
	codigo: 1, razao: 'Loja Exemplo Ltda', reduzido: 'LOJA EXEMPLO', cnpj: '44.555.666/0001-99', ie: '9012345678', endereco: 'Av. Teste', numero: '100',
	complemento: '', bairro: 'Industrial', cidade: 'Curitiba', cep: '81000-000', uf: 'PR', municipio: 4106902, telefone: '4133330000',
};

function notaBanco(extra = {}) {
	return {
		codigo: 9001, filial: 1, numero: 1501, serie: '1', chave: '41261244555666000199550010000015011000015011', protocolo: 141260000012345,
		emissao: '2026-12-01', saida: '2026-12-02', destino: 501, cli_for: 'C', cfop: '5.102', frete: 'C', total_produtos: 2350.9, total_nf: 2412.37,
		desconto: 0, seguro: 0, outras: 0, base_icms: 2350.9, icms: 282.11, base_st: 0, st: 0, icms_retido: 12.5, ipi: 61.47, pis: 15.28, cofins: 70.53,
		peso_bruto: 35.5, peso_liquido: 32, volumes: 3, cidade_destino: 'Cidade Exemplo', ...extra,
	};
}

let notas;
let expedicaoLinha;
let colunasNotfis;
let parametrosLinha;

beforeEach(() => {
	falso.limpar();
	colunas.limparCache();
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.liberada.mockResolvedValue(true);
	notas = [notaBanco(), notaBanco({ codigo: 9002, numero: 1502, destino: 77, cli_for: 'F', chave: '', peso_bruto: 0, total_nf: 640, total_produtos: 640, volumes: 1.6 })];
	expedicaoLinha = [{ codigo: 55, data: '2026-12-10', hora: '08:30', transportadora: 230, responsavel: 'JOAO TESTE', ativa: 1 }];
	colunasNotfis = ['ID', 'SEQUENCIA', 'FILIAL', 'TRANSPORTADORA_ID', 'EXPEDICAO_ID', 'USUARIO_ID', 'DATA_INICIAL', 'DATA_FINAL', 'DATA_CADASTRO',
		'LOCAL_ARQUIVO', 'NOME_ARQUIVO', 'VERSAO', 'QTDE_NOTAS', 'VALOR_TOTAL', 'ARQUIVO'];
	parametrosLinha = [{ sequencial: 7, cubagem: 12 }];

	falso.quando(/^SHOW COLUMNS FROM (\S+)/, (repl, sql) => {
		const tabela = sql.match(/^SHOW COLUMNS FROM (\S+)/)[1];
		if (tabela === 'pri.cad_notfis') {
			if (!colunasNotfis) throw new Error("Table 'cad_notfis' doesn't exist");
			return colunasNotfis.map((Field) => ({ Field }));
		}
		if (tabela === 'pri.parametros') return ['NOTFIS_SEQUENCIAL', 'CARACTERISTICA_CUBAGEM_ID'].map((Field) => ({ Field }));
		return [];
	});
	falso.quando(/FROM pri\.parametros LIMIT 1/, () => parametrosLinha);
	falso.quando(/FROM pri\.empresas E/, [{ codigo: 1, nome: 'LOJA EXEMPLO' }]);
	falso.quando(/FROM pri\.empresas WHERE FILIAL = :c/, (r) => (r.c === 1 ? [EMPRESA] : []));
	falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :c/, (r) => (r.c === 230 ? [{ codigo: 230, razao: 'Transportes Rapido Exemplo Ltda', fantasia: 'RAPIDO', cnpj: '11.222.333/0001-81' }] : []));
	falso.quando(/FROM pri\.expedicoes e LEFT JOIN/, (r) => (r.c === 55 ? expedicaoLinha : []));
	falso.quando(/FROM pri\.cad_nf nf JOIN pri\.transacoes/, () => notas);
	falso.quando(/FROM pri\.fatur_exped fe JOIN pri\.cad_nf/, () => [...notas.map((x) => ({ ...x, entra: 1 })), notaBanco({ codigo: 9100, filial: 2, entra: 0 })]);
	falso.quando(/FROM pub\.cad_clie WHERE CODIGO IN/, (r) => [CLIENTE].filter((c) => r.lista.includes(c.codigo)));
	falso.quando(/FROM pub\.cad_forn WHERE CODIGO IN/, (r) => [FORNECEDOR].filter((c) => r.lista.includes(c.codigo)));
	falso.quando(/FROM pri\.mvto_produtos m JOIN pub\.carac_prod/, [{ nota: 9001, cubagem: 0.4567 }]);
	falso.quando(/FROM pri\.cad_notfis\s+WHERE SEQUENCIA/, []);
});

const corpoPeriodo = (extra = {}) => ({ empresa: 1, transportadora: 230, data_inicial: '2026-12-01', data_final: '2026-12-14', versao: '31', sequencia: 8, ...extra });
const req = (extra = {}) => ({ userId: 9, body: {}, query: {}, params: {}, ...extra });
function res() {
	const r = { statusCode: 200, corpo: null };
	r.status = jest.fn((c) => { r.statusCode = c; return r; });
	r.json = jest.fn((c) => { r.corpo = c; return r; });
	return r;
}

/* ---------- Layout ---------- */

describe('layout PROCEDA', () => {
	const destinatario = regras.destinatarioDoCadastro(CLIENTE);
	const nota = regras.notaDoBanco(notaBanco(), destinatario, 0.4567, 'PR');
	const dados = (versao) => ({
		versao, geradoEm: { data: '2026-12-14', hora: '10:35' }, sequencia: 8, remetente: 'LOJA EXEMPLO LTDA', destinatario: 'TRANSPORTES RAPIDO EXEMPLO LTDA',
		embarcadora: regras.embarcadoraDaEmpresa(EMPRESA), notas: [nota, { ...nota, numero: 1502, totalNF: 100, pesoBruto: 1.5, volumes: 2 }],
	});

	test.each([['31', 240, ['000', '310', '311', '312', '313', '333', '312', '313', '333', '318']], ['50', 320, ['000', '500', '501', '503', '505', '506', '503', '505', '506', '519']]])(
		'versão %s: registros na ordem do desktop, todos com %i posições', (versao, tamanho, ids) => {
			const linhas = layout.linhas(dados(versao));
			expect(linhas.map((l) => l.slice(0, 3))).toEqual(ids);
			linhas.forEach((l) => expect(l).toHaveLength(tamanho));
		},
	);

	test('cabeçalho e identificações seguem o layout (e não o nome do arquivo)', () => {
		const [c31, d31] = layout.linhas(dados('31'));
		expect(c31.slice(3, 38).trim()).toBe('LOJA EXEMPLO LTDA');
		expect(c31.slice(73, 79)).toBe('141226');
		expect(c31.slice(79, 83)).toBe('1035');
		expect(c31.slice(83, 95)).toBe('NOT141210358');
		expect(d31.slice(3, 17)).toBe('NOTFI1412008  ');
		const [c50, d50] = layout.linhas(dados('50'));
		expect(c50.slice(83, 95)).toBe('NOT501412008');
		expect(d50.slice(3, 17)).toBe('NOTAS501412008');
	});

	test('311 traz a empresa (embarcadora) e não a transportadora', () => {
		const l = layout.linhas(dados('31'))[2];
		expect(l.slice(3, 17)).toBe('44555666000199');
		expect(l.slice(17, 32).trim()).toBe('9012345678');
		expect(l.slice(32, 72).trim()).toBe('AV. TESTE 100');
		expect(l.slice(133, 173).trim()).toBe('LOJA EXEMPLO LTDA');
	});

	test('312: destinatário pessoa física (tipo 2) com CPF, CEP com zeros e código IBGE', () => {
		const l = layout.linhas(dados('31'))[3];
		expect(l.slice(3, 43).trim()).toBe('MARIA EXEMPLO DA SILVA');
		expect(l.slice(43, 57)).toBe('12345678909   ');
		expect(l.slice(72, 112).trim()).toBe('RUA DAS FLORES 10 AP 2');
		expect(l.slice(167, 176)).toBe('080000000');
		expect(l.slice(176, 185)).toBe('004106902');
		expect(l.slice(233, 234)).toBe('2');
	});

	test('313 (3.1): número com 8 dígitos, valores com 2 casas implícitas, ICMS e retido sem multiplicar por 100', () => {
		const l = layout.linhas(dados('31'))[4];
		expect(l.slice(25, 29)).toBe('112C');
		expect(l.slice(29, 32)).toBe('1  ');
		expect(l.slice(32, 40)).toBe('00001501');
		expect(l.slice(40, 48)).toBe('01122026');
		expect(l.slice(78, 85)).toBe('0000300');
		expect(l.slice(85, 100)).toBe('000000000241237');
		expect(l.slice(100, 107)).toBe('0003550');
		expect(l.slice(107, 112)).toBe('00046');
		expect(l.slice(213, 225)).toBe('000000028211');
		expect(l.slice(225, 237)).toBe('000000001250');
	});

	test('333 (3.1): CFOP, datas da emissão, hora da geração, cidade e veículo BR04', () => {
		const l = layout.linhas(dados('31'))[5];
		expect(l.slice(3, 7)).toBe('5102');
		expect(l.slice(8, 16)).toBe('01122026');
		expect(l.slice(16, 20)).toBe('1035');
		expect(l.slice(32, 47)).toBe('CIDADE EXEMPLO ');
		expect(l.slice(203, 208)).toBe('BR04 ');
	});

	test('505/506 (5.0): chave, protocolo, datas não usadas com zeros e IPI/PIS/COFINS pelo valor da nota', () => {
		const [, , , , n505, v506] = layout.linhas(dados('50'));
		expect(n505.slice(6, 15)).toBe('000001501');
		expect(n505.slice(85, 89)).toBe('5102');
		expect(n505.slice(89, 91)).toBe('PR');
		expect(n505.slice(205, 229)).toBe('0'.repeat(24));
		expect(n505.slice(229, 238)).toBe('000001501');
		expect(n505.slice(238, 283).trim()).toBe(nota.chave);
		expect(n505.slice(283, 298).trim()).toBe('141260000012345');
		expect(n505.slice(298, 299)).toBe('I');
		expect(v506.slice(3, 11)).toBe('00000300');
		expect(v506.slice(11, 20)).toBe('000035500');
		expect(v506.slice(29, 39)).toBe('0000004567');
		expect(v506.slice(186, 201)).toBe('000000000001250');
		expect(v506.slice(216, 231)).toBe('000000000006147');
		expect(v506.slice(231, 246)).toBe('000000000001528');
		expect(v506.slice(246, 261)).toBe('000000000007053');
	});

	test('totais 318 e 519: valor, peso, volumes e quantidade de notas', () => {
		const t31 = layout.linhas(dados('31')).pop();
		expect(t31.slice(3, 18)).toBe('000000000251237');
		expect(t31.slice(18, 33)).toBe('000000000003700');
		expect(t31.slice(48, 63)).toBe('000000000000500');
		const t50 = layout.linhas(dados('50')).pop();
		expect(t50.slice(48, 58)).toBe('0000000002');
	});

	test('arquivo em latin1 com CRLF em todas as linhas (acentos preservados)', () => {
		const d = dados('31');
		d.notas[0] = { ...d.notas[0], destinatario: { ...d.notas[0].destinatario, cidade: 'SÃO JOSÉ' } };
		const buf = layout.arquivo(d);
		const texto = buf.toString('latin1');
		expect(texto.endsWith('\r\n')).toBe(true);
		expect(texto.split('\r\n')).toHaveLength(11);
		expect(buf.includes(Buffer.from('SÃO JOSÉ', 'latin1'))).toBe(true);
	});

	test('nome do arquivo como o desktop', () => {
		expect(layout.nomeArquivo('31', '2026-12-01', 8)).toBe('NOT310112_008.txt');
		expect(layout.nomeArquivo('50', '2026-12-10', 123)).toBe('NOT501012_123.txt');
	});
});

/* ---------- Regras ---------- */

describe('regras', () => {
	test('formulário: sem expedição exige transportadora e período; sequencial até 999', () => {
		const erros = regras.conferirFiltro(regras.dadosDoCorpo({ empresa: 1, versao: '31', sequencia: 1000 }));
		expect(erros).toEqual(expect.arrayContaining([
			'O sequencial vai até 999 (três dígitos no nome do arquivo).', 'Escolha a transportadora ou uma expedição.', 'Informe um período válido.',
		]));
		expect(regras.conferirFiltro(regras.dadosDoCorpo({ empresa: 1, versao: '50', sequencia: 2, expedicao: 55 }))).toEqual([]);
		expect(regras.conferirFiltro(regras.dadosDoCorpo(corpoPeriodo({ data_final: '2026-11-30' })))).toEqual(['A data final é anterior à inicial.']);
		expect(regras.conferirFiltro(regras.dadosDoCorpo(corpoPeriodo({ versao: '30' })))).toEqual(['Escolha a versão do layout (3.1 ou 5.0).']);
	});

	test('destinatário: CNPJ = tipo 1; não contribuinte N, indústria I, senão C', () => {
		expect(regras.destinatarioDoCadastro(CLIENTE)).toMatchObject({ tipo: '2', comercio: 'N', documento: '12345678909' });
		expect(regras.destinatarioDoCadastro(FORNECEDOR)).toMatchObject({ tipo: '1', comercio: 'I', razao: 'COMÉRCIO MODELO LTDA' });
		expect(regras.destinatarioDoCadastro({ ...FORNECEDOR, atividade: 'R' }).comercio).toBe('C');
	});
});

/* ---------- Prévia ---------- */

describe('prévia', () => {
	test('período: só notas de saída, não canceladas, da empresa e da transportadora; destinatários cliente e fornecedor', async () => {
		const r = await servico.previa(req(), corpoPeriodo());
		const sql = falso.consultar.mock.calls.find(([s]) => /FROM pri\.cad_nf nf JOIN pri\.transacoes/.test(s));
		expect(sql[0]).toMatch(/nf\.FILIAL = :empresa AND nf\.TRANSPORTADORA = :transportadora AND t\.ENT_SAI = 'S' AND IFNULL\(nf\.CANCELADA, 'N'\) <> 'S'/);
		expect(sql[1]).toMatchObject({ empresa: 1, transportadora: 230, di: '2026-12-01', df: '2026-12-14' });
		expect(r.nome_arquivo).toBe('NOT310112_008.txt');
		expect(r.transportadora).toMatchObject({ codigo: 230 });
		expect(r.notas.map((x) => x.destinatario)).toEqual(['501 - Maria Exemplo da Silva', '77 - Comércio Modelo Ltda']);
		expect(r.notas[0]).toMatchObject({ peso_cubado: 0.4567, avisos: [] });
		expect(r.notas[1].avisos).toEqual(['Nota sem chave de acesso', 'Nota sem peso bruto']);
		expect(r.resumo).toMatchObject({ notas: 2, total_nf: 3052.37, volumes: 4, com_aviso: 1 });
		expect(r.cubagem_configurada).toBe(true);
	});

	test('expedição: transportadora e data vêm dela; notas de outra empresa ficam de fora e são contadas', async () => {
		const r = await servico.previa(req(), { empresa: 1, expedicao: 55, versao: '50', sequencia: 3 });
		expect(r.transportadora.codigo).toBe(230);
		expect(r.periodo).toEqual({ data_inicial: '2026-12-10', data_final: '2026-12-10' });
		expect(r.nome_arquivo).toBe('NOT501012_003.txt');
		expect(r.notas).toHaveLength(2);
		expect(r.fora_da_empresa).toBe(1);
	});

	test('expedição cancelada, empresa não liberada e transportadora inexistente respondem 422', async () => {
		expedicaoLinha = [{ ...expedicaoLinha[0], ativa: 0 }];
		await expect(servico.previa(req(), { empresa: 1, expedicao: 55, versao: '31', sequencia: 1 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/cancelada/) });
		filiais.liberada.mockResolvedValue(false);
		await expect(servico.previa(req(), corpoPeriodo({ transportadora: 999 }))).rejects.toMatchObject({
			status: 422, detalhes: { erros: ['Empresa não liberada para o seu usuário.', 'Transportadora 999 não encontrada.'] },
		});
	});

	test('sem característica de cubagem no parâmetro, não consulta os produtos', async () => {
		parametrosLinha = [{ sequencial: 7, cubagem: 0 }];
		const r = await servico.previa(req(), corpoPeriodo());
		expect(r.notas[0].peso_cubado).toBe(0);
		expect(falso.consultar.mock.calls.some(([s]) => /carac_prod/.test(s))).toBe(false);
	});

	test('opções: próximo sequencial e histórico disponível', async () => {
		const r = await servico.opcoes(req());
		expect(r.padroes).toMatchObject({ empresa: 1, versao: '31', sequencia: 8 });
		expect(r.padroes.data_inicial).toMatch(/^\d{4}-\d{2}-01$/);
		expect(r.historico_disponivel).toBe(true);
		colunas.limparCache();
		colunasNotfis = null;
		expect((await servico.opcoes(req())).historico_disponivel).toBe(false);
	});
});

/* ---------- Geração ---------- */

describe('gerar', () => {
	test('grava o histórico com o arquivo, avança o sequencial e devolve o arquivo em base64', async () => {
		const r = await servico.gerar(req(), corpoPeriodo());
		const [ins] = falso.gravados(/INSERT INTO pri\.cad_notfis/);
		expect(ins.repl).toMatchObject({
			SEQUENCIA: 8, FILIAL: 1, TRANSPORTADORA_ID: 230, EXPEDICAO_ID: 0, USUARIO_ID: 9, DATA_INICIAL: '2026-12-01', DATA_FINAL: '2026-12-14',
			LOCAL_ARQUIVO: 'MaestriaTech (download)', NOME_ARQUIVO: 'NOT310112_008.txt', VERSAO: 've31', QTDE_NOTAS: 2, VALOR_TOTAL: 3052.37,
		});
		expect(Buffer.isBuffer(ins.repl.ARQUIVO)).toBe(true);
		const [seq] = falso.gravados(/UPDATE pri\.parametros SET NOTFIS_SEQUENCIAL/);
		expect(seq.sql).toMatch(/GREATEST/);
		expect(seq.repl).toEqual({ s: 8 });
		expect(r).toMatchObject({ id: 1000, novo: true, historico_gravado: true, nome: 'NOT310112_008.txt' });
		const linhas = Buffer.from(r.conteudo, 'base64').toString('latin1').split('\r\n').filter(Boolean);
		expect(linhas.map((l) => l.slice(0, 3))).toEqual(['000', '310', '311', '312', '313', '333', '312', '313', '333', '318']);
		expect(ins.repl.ARQUIVO.toString('base64')).toBe(r.conteudo);
	});

	test('gerar de novo um arquivo do histórico atualiza o registro e não mexe no sequencial', async () => {
		falso.quando(/FROM pri\.cad_notfis a WHERE a\.ID = :id/, [{ id: 40, sequencia: 5, empresa: 1, transportadora: 230, expedicao: 0, data_inicial: '2026-11-01', data_final: '2026-11-30', nome_arquivo: 'NOT310111_005.txt', versao: 've31', arquivo: null }]);
		const r = await servico.gerar(req(), corpoPeriodo({ id: 40, sequencia: 5 }));
		expect(falso.gravados(/INSERT INTO pri\.cad_notfis/)).toHaveLength(0);
		const [upd] = falso.gravados(/UPDATE pri\.cad_notfis SET/);
		expect(upd.repl).toMatchObject({ __onde: 40, SEQUENCIA: 5, NOME_ARQUIVO: 'NOT310112_005.txt' });
		expect(falso.gravados(/UPDATE pri\.parametros/)).toHaveLength(0);
		expect(r).toMatchObject({ id: 40, novo: false, antes: { id: 40, versao: '31' } });
	});

	test('sem a tabela cad_notfis: gera e guarda o sequencial, sem histórico', async () => {
		colunasNotfis = null;
		const r = await servico.gerar(req(), corpoPeriodo());
		expect(falso.gravados(/cad_notfis/)).toHaveLength(0);
		expect(falso.gravados(/UPDATE pri\.parametros/)).toHaveLength(1);
		expect(r).toMatchObject({ id: 0, historico_gravado: false });
	});

	test('sem notas: 422 e nada gravado', async () => {
		notas = [];
		await expect(servico.gerar(req(), corpoPeriodo())).rejects.toMatchObject({ status: 422, message: 'Nenhuma nota de saída da transportadora no período.' });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('baixar: devolve o arquivo guardado; registro do desktop sem arquivo responde 404', async () => {
		falso.quando(/FROM pri\.cad_notfis a WHERE a\.ID = :id/, (r) => (r.id === 41
			? [{ id: 41, sequencia: 1, empresa: 1, nome_arquivo: 'NOT310112_001.txt', versao: 've31', arquivo: Buffer.from('000TESTE\r\n', 'latin1') }]
			: [{ id: 42, sequencia: 2, empresa: 1, nome_arquivo: 'X.txt', versao: 've31', arquivo: null }]));
		expect(await servico.baixar(req(), 41)).toEqual({ id: 41, nome: 'NOT310112_001.txt', conteudo: Buffer.from('000TESTE\r\n').toString('base64') });
		await expect(servico.baixar(req(), 42)).rejects.toMatchObject({ status: 404 });
	});
});

/* ---------- Controller ---------- */

describe('controller', () => {
	test('sem 694.01 responde 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const r = res();
		await controller.gerar(req({ body: corpoPeriodo() }), r);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('694.01', 9);
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toMatch(/694 - Arquivo NOTFIS/);
	});

	test('gerar registra a auditoria e o log do desktop como o btnGerarArqClick', async () => {
		const r = res();
		await controller.gerar(req({ body: corpoPeriodo() }), r);
		expect(r.statusCode).toBe(201);
		expect(r.corpo.antes).toBeUndefined();
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_notfis', registroId: 1000, acao: 'I' }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', 'ARQUIVO NOTFIS Período 01/12/2026 a 14/12/2026');
	});

	test('excluir apaga o registro e grava o log 3 do desktop', async () => {
		falso.quando(/FROM pri\.cad_notfis a WHERE a\.ID = :id/, [{ id: 43, sequencia: 3, empresa: 1, nome_arquivo: 'NOT310112_003.txt', versao: 've31', data_inicial: '2026-12-01', data_final: '2026-12-14' }]);
		const r = res();
		await controller.excluir(req({ params: { id: '43' } }), r);
		expect(falso.gravados(/DELETE FROM pri\.cad_notfis WHERE ID = :id/)[0].repl).toEqual({ id: 43 });
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '3', 'ARQUIVO NOTFIS Cód: 43');
		expect(r.corpo.message).toMatch(/excluído/);
	});

	test('histórico sem a tabela: lista vazia e o aviso', async () => {
		colunasNotfis = null;
		const r = res();
		await controller.historico(req(), r);
		expect(r.corpo).toEqual({ total: 0, data: [], historico_disponivel: false });
	});

	test('excluir arquivo de empresa não liberada responde 403', async () => {
		falso.quando(/FROM pri\.cad_notfis a WHERE a\.ID = :id/, [{ id: 44, sequencia: 1, empresa: 2, nome_arquivo: 'X.txt', versao: 've31' }]);
		filiais.liberada.mockResolvedValue(false);
		const r = res();
		await controller.excluir(req({ params: { id: '44' } }), r);
		expect(r.statusCode).toBe(403);
		expect(falso.gravados(/DELETE/)).toHaveLength(0);
	});
});

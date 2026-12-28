/*
 * Testes da importação CONEMB (services/compras/conemb e o controller), sem banco, com o banco falso de
 * test/financeiro/banco_falso.js: leitura do arquivo 3.1, regras do desktop (movimentos, parcelas, documento, colunas
 * da cad_nf com as correções), prévia (emitente/embarcador pelo CNPJ, já lançados, notas da transportadora) e a
 * gravação numa transação (conhecimento, movimentos, contas a pagar, nota referenciada, coleta no rastreio, histórico,
 * integrações) e a permissão 466.01.
 * Rodar: npx jest test/compras/conemb.test.js
 */
jest.mock('../../services/contabil/fechamento_fiscal/trava_documentos', () => require('../utils/mock_trava_fiscal'));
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
jest.mock('../../services/financeiro/teto_gastos', () => {
	class ErroTetoGastos extends Error { constructor(bloqueios) { super('Teto de gastos'); this.bloqueios = bloqueios; } }
	return { exigir: jest.fn(async () => {}), ErroTetoGastos };
});
jest.mock('../../services/vendas/ocoren/importacao', () => {
	const real = jest.requireActual('../../services/vendas/ocoren/importacao');
	return { serieIgual: real.serieIgual, rastreioDaNota: jest.fn(async () => null), previsaoDoPedido: jest.fn(async () => '2026-12-20 00:00:00') };
});

const travaFiscal = require('../utils/mock_trava_fiscal');
afterEach(() => { travaFiscal.estado.fechado = false; });
const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const teto = require('../../services/financeiro/teto_gastos');
const ocoren = require('../../services/vendas/ocoren/importacao');
const colunas = require('../../services/vendas/nota_saida_nucleo/colunas');
const leitor = require('../../services/compras/conemb/leitor');
const regras = require('../../services/compras/conemb/regras');
const servico = require('../../services/compras/conemb');
const controller = require('../../controllers/compras/conemb');

const falso = b.__falso;

/* ---------- Arquivo de exemplo (dados fictícios) ---------- */

/** Linha de largura fixa: campos = [[posição (1 = primeira), texto]]. */
function fixo(campos, tamanho = 680) {
	const l = Array(tamanho).fill(' ');
	for (const [pos, t] of campos) String(t).split('').forEach((ch, i) => { l[pos - 1 + i] = ch; });
	return l.join('');
}
const num = (v, tam) => String(Math.round(v * 100)).padStart(tam, '0');

const CNPJ_TRANSP = '11222333000181';
const CNPJ_EMBARC = '44555666000199';

function linha322({ numero = '000000001234', emissao = '05122026', frete = 87.41, icms = 9.75, notas = [['1', '1501']] } = {}) {
	const campos = [
		[1, '322'], [4, 'MATRIZ'], [14, 'U'], [19, numero], [31, emissao], [39, 'C'],
		[40, num(51.74, 7)], [47, num(frete, 15)], [62, num(81.25, 15)], [77, num(12, 4)], [81, num(icms, 15)],
		[96, num(65.53, 15)], [111, num(4.04, 15)], [126, num(0, 15)], [141, num(4.98, 15)], [156, num(3.99, 15)],
		[171, num(6.17, 15)], [186, num(2.7, 15)], [201, '0'], [205, CNPJ_TRANSP], [219, CNPJ_EMBARC],
		[673, 'I'], [674, 'N'], [675, '5353'], [679, '57'],
	];
	notas.forEach(([serie, n], i) => { campos.push([233 + i * 11, serie.padEnd(3, ' ')], [236 + i * 11, n.padStart(8, '0')]); });
	return fixo(campos);
}
const linha329 = (chave = '41261211222333000181570010000012341000012340') => fixo([[1, '329'], [4, 'RODO'], [9, num(0, 15)], [24, num(0, 15)], [135, '57'], [137, chave]]);

function arquivoTexto(conhecimentos = [linha322() + '\r\n' + linha329()]) {
	return [
		fixo([[1, '000'], [4, 'TRANSPORTES TESTE'], [39, 'EMPRESA TESTE'], [74, '051226'], [80, '1030'], [84, 'CON31051200']]),
		fixo([[1, '320'], [4, 'CONHE051200001']]),
		fixo([[1, '321'], [4, CNPJ_TRANSP], [18, 'TRANSPORTES TESTE LTDA']]),
		...conhecimentos,
	].join('\r\n');
}
const arquivo = (texto = arquivoTexto()) => ({ nome: 'CONEMB_TESTE.txt', buffer: Buffer.from(texto, 'latin1') });

/* ---------- Banco falso ---------- */

const COLUNAS = {
	'pri.cad_nf': ['FILIAL', 'NUMERO_NF', 'SERIE', 'TRANSACAO', 'VEND1', 'CLI_FOR', 'CODIGO_CLI_FOR', 'TOTAL_NF', 'TOTAL_PRODUTOS', 'VALOR_FRETE', 'FRETE', 'TABELA',
		'DATA_EMISSAO', 'DATA_SAIDA_ENTRADA', 'DATA_CADASTRO', 'COMPETENCIA', 'CENTRO_CUSTO', 'DEPART', 'QTDE_PARCELAS', 'DIAS_PRIMEIRA', 'INTERVALO_PARCELAS',
		'BASE_ICMS', 'VALOR_ICMS', 'CHAVE_NFE', 'CANCELADA', 'SITUACAO_NFE', 'ENDERECO_CLI_FOR', 'NUMERO_CLI_FOR', 'COMPLEMENTO_CLI_FOR', 'BAIRRO_CLI_FOR',
		'CIDADE_CLI_FOR', 'ESTADO_CLI_FOR', 'CEP_CLI_FOR', 'CODIGO_IBGE_CLI_FOR', 'ID_EMITENTE', 'ID_REMETENTE', 'CODIGO_NUMERO_CHAVE_CTE', 'USUARIO_FATURAMENTO_ID'],
	'pri.mvto_cte': ['CHAVE_MVTO', 'ITEM', 'ENT_SAI', 'PRODUTO', 'VALOR_UNITARIO', 'TIPO', 'ITEM_UNIDCTE', 'CARGACTE', 'ALIQ_ICMS'],
	'fin.ct_pagar': ['FILIAL', 'DOCUMENTO', 'FORNECEDOR', 'COMPRADOR', 'VALOR', 'VENCIMENTO', 'HISTORICO', 'CENTRO_CUSTO', 'DEPART', 'SERIE', 'DATA_LANCAMENTO',
		'CHAVE_MVTO', 'PARCELA', 'TIPO_PAGAMENTO', 'COMPETENCIA', 'JUROS', 'DESCONTO', 'PARCIAL'],
};

let geraFinanceiro;
function cenario() {
	geraFinanceiro = 'S';
	falso.quando(/^SHOW COLUMNS FROM (\S+)/, (repl, sql) => (COLUNAS[sql.match(/^SHOW COLUMNS FROM (\S+)/)[1]] || []).map((Field) => ({ Field })));
	falso.quando(/FROM pri\.empresas E/, [{ codigo: 1, nome: 'MATRIZ' }]);
	falso.quando(/FROM pri\.transacoes T/, () => [{ codigo: 5, nome: 'CT-E ENTRADA', gera_financeiro: geraFinanceiro, plano: 0, SERIE1: 7, SERIE2: 0, SERIE3: 0, SERIE4: 0, SERIE5: 0 }]);
	falso.quando(/FROM pri\.series WHERE FILIAL/, [{ codigo: 7, nome: 'TR', serie: '1', origem: 'T' }]);
	falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :c/, (r) => ({
		23: [{ codigo: 23, fantasia: 'TRANSP TESTE', razao: 'TRANSPORTES TESTE LTDA', ativo: 'S', endereco: 'RUA A', numero: '10', complemento: 'SALA 1', bairro: 'CENTRO', cidade: 'CIDADE TESTE', estado: 'PR', cep: '86000000', ibge: '4113700' }],
		32: [{ codigo: 32, fantasia: 'EMBARCADOR TESTE', razao: 'EMBARCADOR', ativo: 'S' }],
	}[r.c] || []));
	falso.quando(/FROM pub\.cad_forn WHERE REPLACE/, [{ codigo: 23, fantasia: 'TRANSP TESTE', cnpj: '11.222.333/0001-81' }, { codigo: 32, fantasia: 'EMBARCADOR TESTE', cnpj: '44.555.666/0001-99' }]);
	falso.quando(/FROM pub\.cad_vend WHERE CODIGO/, [{ codigo: 4, apelido: 'COMPRADOR TESTE' }]);
	falso.quando(/plano_financeiro WHERE CODIGO/, [{ codigo: 300 }]);
	falso.quando(/centro_custo WHERE CODIGO/, [{ codigo: 2 }]);
	falso.quando(/cad_fpgt WHERE CODIGO/, [{ codigo: 9, parcelas: 2, dias_entrada: 30, intervalo: 30 }]);
	falso.quando(/tip_rece WHERE CODIGO/, [{ codigo: 3 }]);
	falso.quando(/n\.TRANSPORTADORA = :transportadora/, (r) => (r.numero === 1501 ? [{ nota: 900, filial: 1, numero: 1501, serie: '1', pedido: 77 }] : []));
}

const DADOS = { empresa: 1, transacao: 5, serie: 7, fornecedor: 23, remetente: 32, vendedor: 4, plano: 300, centro_custo: 2, forma: 9, tipo_pagamento: 3 };
const req = (extra = {}) => ({ userId: 15, query: {}, body: {}, ...extra });

beforeEach(() => {
	falso.limpar();
	jest.clearAllMocks();
	colunas.limparCache();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.liberada.mockImplementation(async () => true);
	ocoren.rastreioDaNota.mockImplementation(async () => null);
	teto.exigir.mockImplementation(async () => {});
	cenario();
});

/* ---------- Leitor ---------- */

describe('leitor CONEMB 3.1', () => {
	test('lê transportadora, conhecimento, valores, notas e o complemento 329', () => {
		const lido = leitor.ler(Buffer.from(arquivoTexto(), 'latin1'));
		expect(lido.erros).toEqual([]);
		expect(lido.transportadora).toMatchObject({ cnpj: CNPJ_TRANSP, nome: 'TRANSPORTES TESTE LTDA' });
		expect(lido.conhecimentos).toHaveLength(1);
		const c = lido.conhecimentos[0];
		expect(c).toMatchObject({
			numero: '1234', serie: 'U', emissao: '2026-12-05', condicao_frete: 'CIF', peso: 51.74, valor_frete: 87.41, base_icms: 81.25,
			aliquota_icms: 12, valor_icms: 9.75, frete_peso: 65.53, frete_valor: 4.04, itr: 4.98, despacho: 3.99, pedagio: 6.17, ademe: 2.7,
			cnpj_emissor_formatado: '11.222.333/0001-81', tipo_descricao: 'NORMAL', cfop: '5353', modelo_cte: '57', meio_transporte: 'RODO',
		});
		expect(c.chave_cte).toHaveLength(44);
		expect(c.notas).toEqual([{ serie: '1', numero: '1501' }]);
	});

	test('nota com série em branco entra quando tem número (o desktop pulava)', () => {
		const lido = leitor.ler(arquivoTexto([linha322({ notas: [['', '42'], ['2', '43']] })]));
		expect(lido.conhecimentos[0].notas).toEqual([{ serie: '', numero: '42' }, { serie: '2', numero: '43' }]);
	});

	test('linha inválida vira erro da linha sem parar o arquivo', () => {
		const lido = leitor.ler(arquivoTexto([linha322({ emissao: '31022026' }), linha329(), linha322({ numero: '000000000099' }), fixo([[1, '999']])]));
		expect(lido.conhecimentos.map((c) => c.numero)).toEqual(['99']);
		expect(lido.erros.map((e) => e.linha)).toEqual([4, 5, 7]);
		expect(lido.erros[0].mensagem).toMatch(/data de emissão inválida/);
		expect(lido.erros[1].mensagem).toMatch(/329/);
	});
});

/* ---------- Regras ---------- */

describe('regras', () => {
	test('movimentos na ordem do desktop: peso (produto, KG) e os componentes com valor', () => {
		const c = leitor.ler(arquivoTexto()).conhecimentos[0];
		const m = regras.movimentos(c);
		expect(m[0]).toMatchObject({ ITEM: 1, TIPO: 'P', ITEM_UNIDCTE: 'KG', PRODUTO: 'PESO BASE DE CALCULO', VALOR_UNITARIO: 51.74, ALIQ_ICMS: 12 });
		expect(m.slice(1).map((x) => [x.ITEM, x.PRODUTO, x.VALOR_UNITARIO])).toEqual([
			[1, 'FRETE PESO', 65.53], [2, 'FRETE VALOR', 4.04], [3, 'OUTROS VALORES', 9.75], [4, 'PEDAGIO', 6.17], [5, 'GRIS/ADEME', 2.7], [6, 'ITR', 4.98], [7, 'DESPACHO', 3.99],
		]);
		expect(m.find((x) => x.PRODUTO === 'OUTROS VALORES').ALIQ_ICMS).toBe(12);
		expect(m.find((x) => x.PRODUTO === 'PEDAGIO').ALIQ_ICMS).toBe(0);
	});

	test('parcelas: intervalo múltiplo de 30 soma meses (como o IncMonth), senão dias; resto na última', () => {
		expect(regras.parcelas({ total: 100, forma: { parcelas: 3, dias_entrada: 0, intervalo: 30 }, emissao: '2027-01-31' })).toEqual([
			{ parcela: 1, vencimento: '2027-01-31', valor: 33.33 }, { parcela: 2, vencimento: '2027-02-28', valor: 33.33 }, { parcela: 3, vencimento: '2027-03-28', valor: 33.34 },
		]);
		expect(regras.parcelas({ total: 50, forma: { parcelas: 2, dias_entrada: 10, intervalo: 15 }, emissao: '2026-12-05' }).map((p) => p.vencimento)).toEqual(['2026-12-15', '2026-12-30']);
		expect(regras.parcelas({ total: 50, forma: { parcelas: 0 }, emissao: '2026-12-05' })).toEqual([]);
	});

	test('documento do título e rótulo como o desktop', () => {
		expect(regras.documento('TR', '1234', 1, 2)).toBe('TR-00000123401-02');
		expect(regras.rotulo('TR', 1234)).toBe('TR - 000001234');
	});

	test('conferência do rodapé: financeiro só obrigatório quando a transação gera financeiro', () => {
		const ctx = { empresaLiberada: true, transacao: { gera_financeiro: false }, serie: {}, fornecedor: {}, vendedor: {} };
		expect(regras.conferirDados({ empresa: 1 }, ctx)).toEqual([]);
		const erros = regras.conferirDados({ empresa: 1 }, { ...ctx, transacao: { gera_financeiro: true } });
		expect(erros.join(' ')).toMatch(/plano de contas/);
		expect(erros.join(' ')).toMatch(/forma de pagamento/);
		expect(erros.join(' ')).toMatch(/tipo de pagamento/);
		expect(regras.conferirDados({ empresa: 2 }, { ...ctx, empresaLiberada: false, fornecedor: null })).toHaveLength(2);
	});

	test('colunas da cad_nf: endereço em cada coluna, plano em CENTRO_CUSTO e centro de custo em DEPART', () => {
		const c = leitor.ler(arquivoTexto()).conhecimentos[0];
		const v = regras.colunasNota({
			c, dados: DADOS, transacao: { codigo: 5, gera_financeiro: true }, serie: { codigo: 7 }, forma: { parcelas: 2, dias_entrada: 30, intervalo: 30 },
			endereco: { endereco: 'RUA A', numero: '10', complemento: '', bairro: 'CENTRO', cidade: 'CIDADE TESTE', estado: 'PR', cep: '86000000', ibge: '1' },
			emitente: 23, remetente: 32, usuarioId: 15, agora: '2026-12-09 10:00:00',
		});
		expect(v).toMatchObject({
			FILIAL: 1, NUMERO_NF: '1234', SERIE: 7, TRANSACAO: 5, CLI_FOR: 'F', CODIGO_CLI_FOR: 23, TOTAL_NF: 87.41, VALOR_FRETE: 87.41, FRETE: 'C', TABELA: 'C',
			DATA_EMISSAO: '2026-12-05', COMPETENCIA: '12/2026', CENTRO_CUSTO: 300, DEPART: 2, QTDE_PARCELAS: 2, CHAVE_NFE: c.chave_cte,
			NUMERO_CLI_FOR: '10', BAIRRO_CLI_FOR: 'CENTRO', CIDADE_CLI_FOR: 'CIDADE TESTE', ID_EMITENTE: 23, ID_REMETENTE: 32, CODIGO_NUMERO_CHAVE_CTE: '1234',
		});
	});
});

/* ---------- Prévia ---------- */

describe('prévia', () => {
	test('sugere fornecedor e embarcador pelo CNPJ e acha a nota da transportadora', async () => {
		const p = await servico.previa(req(), arquivo(), { dados: { empresa: 1, serie: 7 } });
		expect(p.sugestoes.fornecedor).toEqual({ codigo: 23, nome: 'TRANSP TESTE' });
		expect(p.sugestoes.remetente).toEqual({ codigo: 32, nome: 'EMBARCADOR TESTE' });
		expect(p.resumo).toMatchObject({ conhecimentos: 1, importar: 1, existentes: 0, valor_frete: 87.41, notas: 1, notas_encontradas: 1 });
		expect(p.linhas[0].notas[0]).toMatchObject({ situacao: 'E', nota_id: 900, pedido: 77, situacao_texto: 'Encontrada' });
	});

	test('conhecimento já lançado aparece como existente', async () => {
		falso.quando(/FROM pri\.cad_nf n LEFT JOIN pri\.series/, [{ codigo: 555, serie_nome: 'TR', numero: 1234, cancelada: 'N' }]);
		const p = await servico.previa(req(), arquivo(), { dados: { empresa: 1, serie: 7, fornecedor: 23 } });
		expect(p.resumo).toMatchObject({ importar: 0, existentes: 1 });
		expect(p.linhas[0].existente).toMatchObject({ codigo: 555, rotulo: 'TR - 000001234' });
	});

	test('sem empresa as notas esperam a escolha; empresa não liberada e arquivo sem conhecimento são recusados', async () => {
		const p = await servico.previa(req(), arquivo(), {});
		expect(p.linhas[0].notas[0].situacao).toBe('P');
		filiais.liberada.mockImplementation(async () => false);
		await expect(servico.previa(req(), arquivo(), { dados: { empresa: 9 } })).rejects.toMatchObject({ status: 422 });
		filiais.liberada.mockImplementation(async () => true);
		await expect(servico.previa(req(), arquivo(arquivoTexto([])), {})).rejects.toMatchObject({ status: 422 });
	});
});

/* ---------- Gravação ---------- */

describe('importação', () => {
	test('grava conhecimento, movimentos, parcelas, nota referenciada e a coleta com histórico numa transação', async () => {
		const r = await servico.importar(req(), arquivo(), { dados: DADOS });
		expect(b.emTransacao).toHaveBeenCalledTimes(1);
		expect(r.resumo).toMatchObject({ conhecimentos: 1, importados: 1, existentes: 0, valor: 87.41, parcelas: 2, notas_vinculadas: 1, coletas: 1 });

		const [nota] = falso.gravados(/INSERT INTO pri\.cad_nf/);
		expect(nota.repl).toMatchObject({ FILIAL: 1, NUMERO_NF: '1234', SERIE: 7, TABELA: 'C', CODIGO_CLI_FOR: 23, CENTRO_CUSTO: 300, DEPART: 2, ID_REMETENTE: 32 });
		expect(falso.gravados(/INSERT INTO pri\.mvto_cte/)).toHaveLength(8);

		const parcelas = falso.gravados(/INSERT INTO fin\.ct_pagar/).map((g) => g.repl);
		expect(parcelas.map((p) => [p.DOCUMENTO, p.VALOR, p.VENCIMENTO, p.CENTRO_CUSTO, p.DEPART, p.TIPO_PAGAMENTO, p.COMPRADOR])).toEqual([
			['TR-00000123401-02', '43.71', '2027-01-04', 300, 2, 3, 4], ['TR-00000123402-02', '43.70', '2027-02-04', 300, 2, 3, 4],
		]);
		expect(falso.gravados(/fatur_refer/)[0].repl).toEqual({ nf: 1000, nota: 900 });

		const [rastreio] = falso.gravados(/INSERT INTO pri\.codigo_rastreamento/);
		expect(rastreio.repl).toMatchObject({ pedido: 77, nota: 900, cod: '1501', coleta: '2026-12-05 00:00:00', previsao: '2026-12-20 00:00:00' });
		const [hist] = falso.gravados(/historico_codigo_rastreamento/);
		expect(hist.repl).toMatchObject({ origem: 'ARQUIVO_CONEMB', tipo: 'Arquivo Conemb', u: 15, dh: '2026-12-05 00:00:00' });
		expect(falso.gravados(/pendencias_integracao/)).toHaveLength(0);
		expect(teto.exigir).toHaveBeenCalledWith(expect.anything(), [
			expect.objectContaining({ plano: 300, centro: 2, competencia: '12/2026', valor: 43.71 }), expect.objectContaining({ valor: 43.7 }),
		], expect.anything());
	});

	test('transação sem financeiro: não gera parcelas mesmo com forma (o desktop gerava)', async () => {
		geraFinanceiro = 'N';
		const r = await servico.importar(req(), arquivo(), { dados: { ...DADOS, plano: 0, forma: 9, tipo_pagamento: 0 } });
		expect(r.resumo.importados).toBe(1);
		expect(falso.gravados(/ct_pagar/)).toHaveLength(0);
		expect(falso.gravados(/INSERT INTO pri\.cad_nf/)[0].repl.QTDE_PARCELAS).toBe(0);
	});

	test('conhecimento de mês fiscal fechado: 409 e nada é gravado', async () => {
		travaFiscal.estado.fechado = true;
		await expect(servico.importar(req(), arquivo(), { dados: DADOS })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Mês fiscal fechado/) });
		expect(falso.gravados(/INSERT INTO pri\.cad_nf/)).toHaveLength(0);
	});

	test('conhecimento já lançado é pulado; repetido no arquivo só grava uma vez', async () => {
		let lancado = false;
		falso.quando(/FROM pri\.cad_nf n LEFT JOIN pri\.series/, () => (lancado ? [{ codigo: 1000, serie_nome: 'TR', numero: 1234 }] : []));
		falso.quando(/INSERT INTO pri\.cad_nf/, []);
		const inserir = falso.inserir.getMockImplementation();
		falso.inserir.mockImplementation(async (sql, repl) => { if (/INSERT INTO pri\.cad_nf/.test(sql)) lancado = true; return inserir(sql, repl); });
		const r = await servico.importar(req(), arquivo(arquivoTexto([linha322(), linha322()])), { dados: DADOS });
		falso.inserir.mockImplementation(inserir);
		expect(r.resumo).toMatchObject({ importados: 1, existentes: 1 });
		expect(r.existentes[0].rotulo).toBe('TR - 000001234');
		expect(falso.gravados(/INSERT INTO pri\.cad_nf/)).toHaveLength(1);
	});

	test('rastreio com coleta já marcada não muda, mas a nota fica referenciada', async () => {
		ocoren.rastreioDaNota.mockImplementation(async () => ({ codigo: 61, pedido: 77, cod_rastreio: 'BR1', coleta: '2026-12-01 08:00:00', entrega: null, previsao: null }));
		const r = await servico.importar(req(), arquivo(), { dados: DADOS });
		expect(r.importados[0].notas[0].rastreio).toMatchObject({ pulado: 'coleta já marcada' });
		expect(falso.gravados(/codigo_rastreamento/)).toHaveLength(0);
		expect(falso.gravados(/fatur_refer/)).toHaveLength(1);
	});

	test('AnyMarket com "Atualizar pedido com CONEMB": pendência e fila da MaestriaTech API', async () => {
		falso.quando(/integracao_anymarket/, [{ ok: 1 }]);
		falso.quando(/parametro_api_sax/, [{ ok: 1 }]);
		const r = await servico.importar(req(), arquivo(), { dados: DADOS });
		expect(r.importados[0].notas[0].rastreio.integracoes).toEqual(['ANYMARKET:RASTREIO_TRANSPORTADORA', 'API_SAX:RASTREIO_PEDIDO']);
		expect(falso.gravados(/pendencias_integracao/)[0].repl).toMatchObject({ id: expect.any(Number), filial: 1 });
		expect(falso.gravados(/fila_api_sax/)).toHaveLength(1);
	});

	test('emitente sem cadastro: grava o conhecimento com o fornecedor escolhido, sem vincular notas', async () => {
		falso.quando(/FROM pub\.cad_forn WHERE REPLACE/, []);
		const r = await servico.importar(req(), arquivo(), { dados: DADOS });
		expect(r.importados[0].notas).toEqual([]);
		expect(falso.gravados(/INSERT INTO pri\.cad_nf/)[0].repl).toMatchObject({ ID_EMITENTE: 23, ID_REMETENTE: 32 });
		expect(falso.gravados(/fatur_refer/)).toHaveLength(0);
	});

	test('rodapé incompleto: 422 com todos os problemas e nada gravado', async () => {
		await expect(servico.importar(req(), arquivo(), { dados: { ...DADOS, vendedor: 0, plano: 0 } })).rejects.toMatchObject({
			status: 422, detalhes: { erros: expect.arrayContaining([expect.stringMatching(/vendedor/), expect.stringMatching(/plano de contas/)]) },
		});
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
});

/* ---------- Controller ---------- */

function resposta() {
	const res = { statusCode: 200 };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	return res;
}
const corpoArquivo = (extra = {}) => ({ nome: 'CONEMB_TESTE.txt', conteudo: Buffer.from(arquivoTexto(), 'latin1').toString('base64'), ...extra });

describe('controller', () => {
	test('sem 466.01: 403 com o caminho da liberação', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const res = resposta();
		await controller.previa(req({ body: corpoArquivo() }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/466 - Importação do Arquivo CONEMB/);
	});

	test('importar: 201, auditoria por conhecimento e log do desktop', async () => {
		const res = resposta();
		await controller.importar(req({ body: corpoArquivo({ dados: DADOS }) }), res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo.message).toMatch(/1 conhecimento importado/);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_nf', registroId: 1000, acao: 'I' }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/ARQUIVO CONEMB PROCESSADO/));
	});

	test('arquivo que não é texto ou vazio: 422', async () => {
		const res = resposta();
		await controller.previa(req({ body: { nome: 'conemb.pdf', conteudo: '' } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
	});
});

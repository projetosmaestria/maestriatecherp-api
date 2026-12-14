/*
 * Testes da importação DOCCOB (services/compras/doccob e o controller), sem banco, com o banco falso de
 * test/financeiro/banco_falso.js: leitura do arquivo 3.0A (com as correções do 354), regras do desktop (documento e
 * histórico do título, colunas do ct_pagar), prévia (transportadora e empresa pelo CNPJ, títulos e conhecimentos já
 * lançados, clientes dos destinatários), a gravação numa transação e a permissão 491.01.
 * Rodar: npx jest test/compras/doccob.test.js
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
jest.mock('../../services/financeiro/teto_gastos', () => {
	class ErroTetoGastos extends Error { constructor(bloqueios) { super('Teto de gastos'); this.mensagem = 'Teto de gastos'; this.bloqueios = bloqueios; } }
	return { exigir: jest.fn(async () => {}), ErroTetoGastos };
});

const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const teto = require('../../services/financeiro/teto_gastos');
const colunas = require('../../services/vendas/nota_saida_nucleo/colunas');
const leitor = require('../../services/compras/doccob/leitor');
const regras = require('../../services/compras/doccob/regras');
const servico = require('../../services/compras/doccob');
const controller = require('../../controllers/compras/doccob');

const falso = b.__falso;

/* ---------- Arquivo de exemplo (dados fictícios) ---------- */

/** Linha de largura fixa: campos = [[posição (1 = primeira), texto]]. */
function fixo(campos, tamanho = 170) {
	const l = Array(tamanho).fill(' ');
	for (const [pos, t] of campos) String(t).split('').forEach((ch, i) => { l[pos - 1 + i] = ch; });
	return l.join('');
}
const num = (v, tam) => String(Math.round(v * 100)).padStart(tam, '0');

const CNPJ_TRANSP = '11222333000181';
const CNPJ_EMPRESA = '44555666000199';
const CPF_CLIENTE = '12345678909';

function linha352({ numero = '0000004321', valor = 150.5, vencimento = '20122026', limite = '00000000', acao = 'I' } = {}) {
	return fixo([
		[1, '352'], [4, 'MATRIZ'], [14, '0'], [15, '001'], [18, numero], [28, '10122026'], [36, vencimento], [44, num(valor, 15)],
		[59, 'BCO'], [62, num(0, 15)], [77, num(0, 15)], [92, limite], [100, num(1.5, 15)], [115, 'BANCO TESTE'], [150, '1234'], [154, '5'],
		[155, '0000012345'], [165, '67'], [167, acao],
	]);
}
const linha353 = ({ numero = '000000001234', frete = 100.25, destinatario = `000${CPF_CLIENTE}` } = {}) => fixo([
	[1, '353'], [4, 'MATRIZ'], [14, 'U'], [19, numero], [31, num(frete, 15)], [46, '05122026'], [54, CNPJ_EMPRESA], [68, destinatario], [82, CNPJ_TRANSP],
]);
const linha354 = ({ numero = '00001501', serie = '1  ' } = {}) => fixo([
	[1, '354'], [4, serie], [7, numero], [15, '01122026'], [23, num(51.74, 7)], [30, num(1500, 15)], [45, CNPJ_EMPRESA],
]);
const linha355 = (qtde, total) => fixo([[1, '355'], [4, String(qtde).padStart(4, '0')], [8, num(total, 15)]]);

function arquivoTexto(corpo = [linha352(), linha353(), linha354(), linha354({ numero: '00001502' }), linha353({ numero: '000000001235', frete: 50.25 }), linha355(1, 150.5)]) {
	return [
		fixo([[1, '000'], [4, 'TRANSPORTES TESTE'], [39, 'EMPRESA TESTE'], [74, '101226'], [80, '1030'], [84, 'COB10121030']]),
		fixo([[1, '350'], [4, 'COBRA101200001']]),
		fixo([[1, '351'], [4, CNPJ_TRANSP], [18, 'TRANSPORTES TESTE LTDA']]),
		...corpo,
	].join('\r\n');
}
const arquivo = (texto = arquivoTexto()) => ({ nome: 'DOCCOB_TESTE.txt', buffer: Buffer.from(texto, 'latin1') });
const corpoArquivo = (extra = {}) => ({ nome: 'DOCCOB_TESTE.txt', conteudo: Buffer.from(arquivoTexto(), 'latin1').toString('base64'), ...extra });

/* ---------- Banco falso ---------- */

const COLUNAS = {
	'fin.ct_pagar': ['FILIAL', 'DOCUMENTO', 'FORNECEDOR', 'COMPRADOR', 'VALOR', 'VENCIMENTO', 'HISTORICO', 'CENTRO_CUSTO', 'SERIE', 'DEPART', 'VALOR_PAGO',
		'PARCIAL', 'PERC_MULTA', 'PERC_JUROS', 'DATA_LANCAMENTO', 'DESCONTO', 'JUROS', 'CHAVE_MVTO', 'PARCELA', 'ACEITE', 'TIPO_PAGAMENTO', 'COMPETENCIA',
		'IMPRESSO', 'AGRUP_ORIGEM', 'AGRUP_DESTINO', 'ID_INTERNA'],
};

let existentes;
let lancados;
function cenario() {
	existentes = [];
	lancados = [];
	falso.quando(/^SHOW COLUMNS FROM (\S+)/, (repl, sql) => (COLUNAS[sql.match(/^SHOW COLUMNS FROM (\S+)/)[1]] || []).map((Field) => ({ Field })));
	falso.quando(/FROM pri\.empresas E/, [{ codigo: 1, nome: 'MATRIZ', cnpj: '44.555.666/0001-99' }, { codigo: 2, nome: 'FILIAL', cnpj: '99.888.777/0001-00' }]);
	falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :c/, (r) => ({ 23: [{ codigo: 23, fantasia: 'TRANSP TESTE', razao: 'TRANSPORTES TESTE LTDA', ativo: 'S' }] }[r.c] || []));
	falso.quando(/FROM pub\.cad_forn WHERE REPLACE/, [{ codigo: 23, fantasia: 'TRANSP TESTE', cnpj: '11.222.333/0001-81', ativo: 'S' }]);
	falso.quando(/FROM pub\.cad_clie WHERE REPLACE/, [{ codigo: 501, nome: 'CLIENTE TESTE', cidade: 'CIDADE TESTE', uf: 'PR', cpf: '123.456.789-09' }]);
	falso.quando(/FROM fin\.ct_pagar WHERE DOCUMENTO IN/, () => existentes);
	falso.quando(/FROM pri\.cad_nf nf JOIN pri\.transacoes/, () => lancados);
	falso.quando(/plano_financeiro WHERE CODIGO/, [{ codigo: 300 }]);
	falso.quando(/centro_custo WHERE CODIGO/, [{ codigo: 2 }]);
	falso.quando(/tip_rece WHERE CODIGO/, [{ codigo: 3 }]);
}

const DADOS = { empresa: 1, fornecedor: 23, plano: 300, centro_custo: 2, tipo_pagamento: 3, data_lancamento: '2026-12-14', competencia: '12/2026' };
const req = (extra = {}) => ({ userId: 15, query: {}, body: {}, ...extra });
function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

beforeEach(() => {
	falso.limpar();
	jest.clearAllMocks();
	colunas.limparCache();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.liberada.mockImplementation(async () => true);
	teto.exigir.mockImplementation(async () => {});
	cenario();
});

/* ---------- Leitor ---------- */

describe('leitor DOCCOB 3.0A', () => {
	test('lê transportadora, documento, conhecimentos com as notas e o total do arquivo', () => {
		const r = leitor.ler(Buffer.from(arquivoTexto(), 'latin1'));
		expect(r.erros).toEqual([]);
		expect(r.transportadora).toMatchObject({ cnpj: CNPJ_TRANSP, nome: 'TRANSPORTES TESTE LTDA' });
		expect(r.documentos).toHaveLength(1);
		const [d] = r.documentos;
		expect(d).toMatchObject({ numero: '4321', serie: '001', tipo_descricao: 'Nota fiscal fatura', emissao: '2026-12-10', vencimento: '2026-12-20', valor: 150.5, valor_desconto: 1.5, data_limite: null, acao: 'I' });
		expect(d.conhecimentos.map((c) => [c.numero, c.valor_frete, c.emissao, c.notas.length])).toEqual([['1234', 100.25, '2026-12-05', 2], ['1235', 50.25, '2026-12-05', 0]]);
		expect(r.total).toEqual({ quantidade: 1, valor: 150.5 });
	});

	test('354 nas posições do layout (o desktop lia a série a partir da 3 e o ano a partir da 18)', () => {
		const [nota] = leitor.ler(arquivoTexto()).documentos[0].conhecimentos[0].notas;
		expect(nota).toMatchObject({ serie: '1', numero: '1501', emissao: '2026-12-01', peso: 51.74, valor: 1500, cnpj_emissor: CNPJ_EMPRESA });
	});

	test('CPF do destinatário com zeros à esquerda vira 11 dígitos; CNPJ válido que começa com 000 fica com 14', () => {
		expect(leitor.documentoFiscal(`000${CPF_CLIENTE}`)).toBe(CPF_CLIENTE);
		expect(leitor.documentoFiscal(CNPJ_TRANSP)).toBe(CNPJ_TRANSP);
		expect(leitor.documentoFiscal('00000000000000')).toBe('');
		const [c] = leitor.ler(arquivoTexto()).documentos[0].conhecimentos;
		expect(c.cnpj_destinatario_formatado).toBe('123.456.789-09');
	});

	test('linha inválida vira erro da linha sem parar o arquivo; conhecimento de documento inválido fica de fora', () => {
		const r = leitor.ler(arquivoTexto([linha352({ vencimento: '31022026' }), linha353(), linha352({ numero: '0000004322' }), linha353(), 'XYZ qualquer']));
		expect(r.documentos.map((d) => d.numero)).toEqual(['4322']);
		expect(r.erros.map((e) => e.linha)).toEqual([4, 5, 8]);
		expect(r.erros[0].mensagem).toMatch(/vencimento inválida/);
	});
});

/* ---------- Regras ---------- */

describe('regras', () => {
	test('documento e histórico do título como o desktop', () => {
		expect(regras.documentoTitulo('4321')).toBe('COB4321');
		expect(regras.historico('DOCCOB.txt', [{ numero: '1234', valor_frete: 1234.5 }, { numero: '1235', valor_frete: 50.25 }]))
			.toBe('Arquivo DOCCOB.txt\r\n(Cte: 1234/ Valor: 1.234,50), (Cte: 1235/ Valor: 50,25)');
	});

	test('situação: repetido, excluído pela transportadora, sem valor, já lançado (sem e com confirmação)', () => {
		const d = { valor: 10, acao: 'I' };
		expect(regras.situacao(d, { repetido: true })).toBe('repetido');
		expect(regras.situacao({ ...d, acao: 'E' })).toBe('excluido');
		expect(regras.situacao({ ...d, valor: 0 })).toBe('sem_valor');
		expect(regras.situacao(d, { existente: [{}] })).toBe('existente');
		expect(regras.situacao(d, { existente: [{}], confirmarExistentes: true })).toBe('importar');
	});

	test('conferência dos dados do pagamento lista todos os problemas', () => {
		const erros = regras.conferirDados({ empresa: 1, fornecedor: 23, plano: 0, tipo_pagamento: 9, centro_custo: 8 }, { empresaLiberada: false, fornecedor: null, tipoPagamento: null });
		expect(erros).toEqual([
			'A empresa 1 não está ativa ou não está liberada para você.', 'A transportadora (fornecedor) não foi encontrada ou está inativa.',
			'Escolha o plano financeiro.', 'O tipo de pagamento não foi encontrado ou está inativo.', 'O centro de custo não foi encontrado ou está inativo.',
			'Informe a data de lançamento.', 'Informe a competência no formato MM/AAAA.',
		]);
	});

	test('competência e datas inválidas são recusadas', () => {
		expect(regras.competenciaValida('13/2026')).toBeNull();
		expect(regras.competenciaValida('01/2027')).toBe('01/2027');
		expect(regras.dataIso('2026-02-30')).toBeNull();
	});
});

/* ---------- Prévia ---------- */

describe('prévia', () => {
	test('sugere transportadora e empresa pelo CNPJ, acha o cliente e o conhecimento já lançado', async () => {
		lancados = [{ nota: 900, empresa: 1, numero: 1234 }];
		const p = await servico.previa(req(), arquivo(), {});
		expect(p.sugestoes).toEqual({ fornecedor: { codigo: 23, nome: 'TRANSP TESTE' }, empresa: { codigo: 1, nome: '01 - MATRIZ' } });
		const [d] = p.documentos;
		expect(d).toMatchObject({ titulo: 'COB4321', situacao: 'importar', total_fretes: 150.5, diferenca: 0, vencimento_titulo: '2026-12-20' });
		expect(d.conhecimentos[0].cliente).toMatchObject({ codigo: 501, uf: 'PR' });
		expect(d.conhecimentos[0].lancado).toEqual({ nota: 900, empresa: 1 });
		expect(d.conhecimentos[1].lancado).toBeNull();
		expect(p.resumo).toMatchObject({ documentos: 1, importar: 1, valor_importar: 150.5, conhecimentos: 2, conhecimentos_lancados: 1, notas: 2, total_confere: true });
	});

	test('documento que já tem título aparece como já lançado, com os títulos encontrados', async () => {
		existentes = [{ codigo: 77, documento: 'COB4321', empresa: 1, fornecedor: 23, data_lancamento: '2026-12-11', valor: 150.5 }];
		const p = await servico.previa(req(), arquivo(), {});
		expect(p.documentos[0]).toMatchObject({ situacao: 'existente', existentes: [expect.objectContaining({ codigo: 77 })] });
		expect(p.resumo).toMatchObject({ importar: 0, existentes: 1 });
	});

	test('total do 355 diferente da soma dos documentos é avisado', async () => {
		const p = await servico.previa(req(), arquivo(arquivoTexto([linha352(), linha353(), linha355(1, 999)])), {});
		expect(p.resumo.total_confere).toBe(false);
	});

	test('empresa não liberada e arquivo sem documento são recusados', async () => {
		filiais.liberada.mockImplementation(async () => false);
		await expect(servico.previa(req(), arquivo(), { dados: { empresa: 2 } })).rejects.toMatchObject({ status: 422 });
		filiais.liberada.mockImplementation(async () => true);
		await expect(servico.previa(req(), arquivo(arquivoTexto([linha353()])), {})).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/nenhum documento/) });
	});
});

/* ---------- Importação ---------- */

describe('importação', () => {
	test('grava o título como o desktop numa transação, com o teto de gastos', async () => {
		const r = await servico.importar(req(), arquivo(), { dados: DADOS });
		expect(b.emTransacao).toHaveBeenCalledTimes(1);
		expect(r.resumo).toMatchObject({ documentos: 1, importados: 1, ignorados: 0, valor: 150.5, conhecimentos: 2 });
		const [titulo] = falso.gravados(/INSERT INTO fin\.ct_pagar/).map((g) => g.repl);
		expect(titulo).toMatchObject({
			FILIAL: 1, DOCUMENTO: 'COB4321', FORNECEDOR: 23, COMPRADOR: 15, VALOR: '150.50', VENCIMENTO: '2026-12-20', CENTRO_CUSTO: 300, DEPART: 2,
			PARCELA: 1, SERIE: 0, DATA_LANCAMENTO: '2026-12-14', TIPO_PAGAMENTO: 3, COMPETENCIA: '12/2026', PARCIAL: 'N', IMPRESSO: 'N', ACEITE: ' ', CHAVE_MVTO: 0,
		});
		expect(titulo.HISTORICO).toBe('Arquivo DOCCOB_TESTE.txt\r\n(Cte: 1234/ Valor: 100,25), (Cte: 1235/ Valor: 50,25)');
		expect(teto.exigir).toHaveBeenCalledWith(expect.anything(), [{ plano: 300, centro: 2, projeto: 0, atividade: 0, competencia: '12/2026', valor: 150.5 }], { transaction: 'T' });
	});

	test('um título por documento (o desktop lançava só o último) e vencimento escolhido na tela', async () => {
		const texto = arquivoTexto([linha352(), linha353(), linha352({ numero: '0000004322', valor: 80 }), linha353({ numero: '000000001300', frete: 80 })]);
		const r = await servico.importar(req(), arquivo(texto), { dados: { ...DADOS, vencimentos: { 4322: '2027-01-05', 4321: 'data ruim' } } });
		expect(r.importados.map((i) => [i.documento, i.valor, i.vencimento])).toEqual([['COB4321', 150.5, '2026-12-20'], ['COB4322', 80, '2027-01-05']]);
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar/)).toHaveLength(2);
	});

	test('excluído pela transportadora, sem valor e repetido no arquivo não são lançados', async () => {
		const texto = arquivoTexto([linha352(), linha353(), linha352({ numero: '0000004321' }), linha352({ numero: '0000000009', acao: 'E' }), linha352({ numero: '0000000010', valor: 0 })]);
		const r = await servico.importar(req(), arquivo(texto), { dados: DADOS });
		expect(r.importados.map((i) => i.numero)).toEqual(['4321']);
		expect(r.ignorados.map((i) => [i.numero, i.situacao])).toEqual([['4321', 'repetido'], ['9', 'excluido'], ['10', 'sem_valor']]);
	});

	test('documento já lançado só entra de novo com a confirmação', async () => {
		existentes = [{ codigo: 77, documento: 'COB4321', empresa: 1, fornecedor: 23, data_lancamento: '2026-12-11', valor: 150.5 }];
		await expect(servico.importar(req(), arquivo(), { dados: DADOS })).rejects.toMatchObject({ status: 422, detalhes: { ignorados: [expect.objectContaining({ situacao: 'existente' })] } });
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar/)).toHaveLength(0);
		const r = await servico.importar(req(), arquivo(), { dados: { ...DADOS, confirmar_existentes: true } });
		expect(r.importados[0]).toMatchObject({ documento: 'COB4321', ja_existia: true });
	});

	test('dados do pagamento incompletos: 422 com todos os problemas e nada gravado', async () => {
		await expect(servico.importar(req(), arquivo(), { dados: { empresa: 1 } })).rejects.toMatchObject({
			status: 422, detalhes: { erros: expect.arrayContaining(['Escolha a transportadora (fornecedor).', 'Escolha o plano financeiro.', 'Escolha o tipo de pagamento.']) },
		});
		expect(falso.gravados(/INSERT/)).toHaveLength(0);
	});

	test('empresa não liberada: 422', async () => {
		await expect(servico.importar(req(), arquivo(), { dados: { ...DADOS, empresa: 9 } })).rejects.toMatchObject({ status: 422, detalhes: { erros: [expect.stringMatching(/empresa 9/)] } });
	});
});

/* ---------- Controller ---------- */

describe('controller', () => {
	test('sem 491.01: 403 com o caminho da liberação', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const res = resposta();
		await controller.previa(req({ body: corpoArquivo() }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/491 - Arquivo DOCCOB/);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('491.01', 15);
	});

	test('importar: 201, auditoria e log do desktop por título', async () => {
		const res = resposta();
		await controller.importar(req({ body: corpoArquivo({ dados: DADOS }) }), res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo.message).toBe('Arquivo processado: 1 conta a pagar lançada.');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ct_pagar', registroId: 1000, acao: 'I' }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', expect.stringMatching(/^CONTA A PAGAR - Cód\.: 1000, Documento: COB4321, Valor: 150,50, Arquivo DOCCOB_TESTE\.txt/));
	});

	test('teto de gastos estourado: 403 com os bloqueios', async () => {
		teto.exigir.mockImplementation(async () => { throw new teto.ErroTetoGastos([{ plano: 300 }]); });
		const res = resposta();
		await controller.importar(req({ body: corpoArquivo({ dados: DADOS }) }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.erros).toEqual([{ plano: 300 }]);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('arquivo que não é texto ou vazio: 422', async () => {
		const res = resposta();
		await controller.previa(req({ body: { nome: 'doccob.pdf', conteudo: '' } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
	});

	test('opções: listas e padrões', async () => {
		const res = resposta();
		await controller.opcoes(req(), res);
		expect(res.corpo.empresas).toEqual([{ codigo: 1, nome: '01 - MATRIZ' }, { codigo: 2, nome: '02 - FILIAL' }]);
		expect(res.corpo.padroes.competencia).toMatch(/^\d{2}\/\d{4}$/);
	});
});

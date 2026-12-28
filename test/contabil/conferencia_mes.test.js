/* Conferência do mês (services/contabil/conferencia_mes) e arquivo do recibo do SPED (services/contabil/sped_recibo). Sem banco. */
const mockConsultas = [];
const mockRespostas = [];
const mockResponder = (sql, repl) => {
	mockConsultas.push({ sql, repl });
	const r = mockRespostas.find(([regex]) => regex.test(sql));
	if (r && r[1] instanceof Error) throw r[1];
	return r ? r[1] : [];
};
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(async (s, r) => mockResponder(s, r)), executar: jest.fn(async (s, r) => { mockResponder(s, r); return 1; }) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (s) => `teste_${s}` }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async () => ' AND N.FILIAL IN (1)') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (t, c) => c) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ condicao: jest.fn(async () => ' AND N.FILIAL IN (1)') }));
jest.mock('../../services/fiscal/pacote_xml', () => ({ montar: jest.fn() }));
jest.mock('../../services/vendas/anexos_venda', () => ({ tamanhoMaximo: () => 10 * 1024 * 1024, maxPacote: jest.fn(async () => 0) }));
jest.mock('../../services/vendas/serie_inutilizacao', () => ({
	faixasLivres: jest.requireActual('../../services/vendas/serie_inutilizacao').faixasLivres,
	irmasDaNumeracao: jest.fn(async (s) => [s.codigo]), ambienteDaEmpresa: jest.fn(async () => 1), ocupadas: jest.fn(),
}));
jest.mock('../../services/sped_contribuicoes/consulta', () => ({ pessoasJuridicas: jest.fn() }));
jest.mock('../../services/sped_contribuicoes/execucao', () => ({ validar: jest.fn() }));

const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const banco = require('../../services/fiscal/dfe/banco');
const pacote = require('../../services/fiscal/pacote_xml');
const inutilizacao = require('../../services/vendas/serie_inutilizacao');
const contribuicoes = require('../../services/sped_contribuicoes/consulta');
const execucao = require('../../services/sped_contribuicoes/execucao');
const conferencia = require('../../services/contabil/conferencia_mes');
const recibo = require('../../services/contabil/sped_recibo');
const { permissaoDaRota } = require('../../utils/contador_rotas');

const r = conferencia.regras;
const HOJE = '2026-12-25';
const Q = { filial: '1', mes: '2026-11' };
const sim = async () => true;
const conferir = (bloco, q = Q, pode = sim) => conferencia.conferir({ userId: 1 }, bloco, q, pode, HOJE);
const falha = (status) => expect.objectContaining({ status });

beforeEach(() => {
	mockConsultas.length = 0;
	mockRespostas.length = 0;
	mockRespostas.push([/FROM teste_principal\.empresas/, [{ filial: 1, regime: 'N' }]]);
	filiais.liberada.mockResolvedValue(true);
	auditoria.registrar.mockClear();
	contribuicoes.pessoasJuridicas.mockResolvedValue([{ raiz: '11222333', completa: true, empresas: [{ valor: 1 }] }]);
	execucao.validar.mockReset();
});

describe('regras', () => {
	const doc = (x) => ({ origem: 'EMITIDO', situacao: 'AUTORIZADA', tipo: 'NF-e', modelo: '55', serie: 1, numero: 10, falta: '', ...x });
	const por = (itens) => Object.fromEntries(itens.map((i) => [i.chave, i]));
	test('documento sem autorização é grave; XML que falta só avisa', () => {
		const i = por(r.itensDocumentos([doc({ situacao: 'PENDENTE', participante: 'Exemplo' }), doc({ falta: 'sem XML' }), doc({ origem: 'RECEBIDO', falta: 'sem XML' })]));
		expect(i.sem_autorizacao).toMatchObject({ situacao: 'GRAVE', quantidade: 1, exemplos: ['NF-e 10 · Exemplo'] });
		expect(i.xml_emitidos).toMatchObject({ situacao: 'AVISO', quantidade: 1 });
		expect(i.xml_recebidos).toMatchObject({ situacao: 'AVISO', quantidade: 1 });
		expect(i.nfse_fora).toBeUndefined();
	});
	test('NFS-e de série que não autoriza pelo MaestriaTech não impede o fechamento', () => {
		const linhas = [doc({ modelo: '99', serie: 7, situacao: 'PENDENTE' }), doc({ modelo: '99', serie: 8, situacao: 'PENDENTE' })];
		const i = por(r.itensDocumentos(linhas, new Set([8])));
		expect(i.sem_autorizacao.quantidade).toBe(1);
		expect(i.nfse_fora).toMatchObject({ situacao: 'AVISO', quantidade: 1 });
	});
	test('até 30 exemplos, com a quantidade inteira', () => {
		const i = r.contagem('x', 'X', 50, { texto: 't', exemplos: Array.from({ length: 50 }, (_v, k) => String(k)) });
		expect([i.quantidade, i.exemplos.length]).toEqual([50, 30]);
	});
	test('trecho do mês começa depois do último número de antes', () => {
		expect(r.trechoDoMes({ menor: 12, maior: 20, anterior: 9 })).toEqual({ de: 10, ate: 20 });
		expect(r.trechoDoMes({ menor: 5, maior: 20, anterior: 0 })).toEqual({ de: 5, ate: 20 });
		expect(r.trechoDoMes({ menor: 5, maior: 20, anterior: 900 })).toEqual({ de: 5, ate: 20 }); // número fora de ordem antes do mês
		expect(r.trechoDoMes({ menor: 0, maior: 0, anterior: 3 })).toBeNull();
	});
	test('SPED: bloqueio é grave, só aviso avisa', () => {
		const p = { grupo: 'Notas', mensagem: 'Problema.', quantidade: 2 };
		expect(r.itemSped('s', 'S', { bloqueios: [p], avisos: [p] })).toMatchObject({ situacao: 'GRAVE', quantidade: 1, exemplos: ['Notas: Problema. (2)'] });
		expect(r.itemSped('s', 'S', { avisos: [p] }).situacao).toBe('AVISO');
		expect(r.itemSped('s', 'S', {}).situacao).toBe('OK');
	});
	test('bloco K', () => {
		expect(r.itemBlocoK('NAO_GERA', null).situacao).toBe('NEUTRO');
		expect(r.itemBlocoK('SALDOS', null).situacao).toBe('AVISO');
		expect(r.itemBlocoK('SALDOS', { situacao: 'ABERTA' }).situacao).toBe('AVISO');
		expect(r.itemBlocoK('SALDOS', { situacao: 'FECHADA', negativos: 0 }).situacao).toBe('OK');
		expect(r.itemBlocoK('SALDOS', { situacao: 'FECHADA', negativos: 1 }).texto).toContain('1 produto está negativo');
	});
});

describe('conferir', () => {
	test('pedido inválido: mês, empresa e bloco', async () => {
		await expect(conferir('ciap', { filial: 1, mes: '2026-13' })).rejects.toEqual(falha(422));
		await expect(conferir('ciap', { filial: 1, mes: '2027-01' })).rejects.toEqual(falha(422));
		await expect(conferir('ciap', { mes: '2026-11' })).rejects.toEqual(falha(422));
		await expect(conferir('constructor')).rejects.toEqual(falha(404));
	});
	test('empresa não liberada responde 404 sem consultar nada', async () => {
		filiais.liberada.mockResolvedValue(false);
		await expect(conferir('espelho')).rejects.toEqual(falha(404));
		expect(mockConsultas).toHaveLength(0);
	});
	test('sem a permissão da tela de origem volta bloqueado e não consulta', async () => {
		for (const [bloco, def] of Object.entries(conferencia.BLOCOS)) {
			const d = await conferir(bloco, Q, async (c) => c !== def.codigo);
			expect(d.itens.map((i) => [i.situacao, i.codigo])).toEqual(def.itens.map(() => ['BLOQUEADO', def.codigo]));
		}
		expect(pacote.montar).not.toHaveBeenCalled();
	});
	test('numeração: soma os números pulados e desconta os inutilizados', async () => {
		mockRespostas.push([/MIN\(N\.NUMERO_NF\)/, [{ codigo: 5, filial: 1, nome: 'NF', serie: '1', mod_sintegra: '55', menor: 11, maior: 16 }]], [/MAX\(NUMERO_NF\) numero/, [{ numero: 9 }]]);
		inutilizacao.ocupadas.mockResolvedValue({ notas: [11, 12, 16], inutilizadas: [{ inicio: 13, fim: 13 }] });
		const { itens: [i] } = await conferir('numeracao');
		expect(inutilizacao.ocupadas).toHaveBeenCalledWith([5], 1, 10, 16);
		expect(i).toMatchObject({ situacao: 'AVISO', quantidade: 3, exemplos: ['Série 1 (NF-e): número 10', 'Série 1 (NF-e): números 14 a 15'] });
	});
	test('CIAP em banco sem as tabelas não se aplica', async () => {
		mockRespostas.push([/prod_ciap/, new Error("Table 'x.prod_ciap' doesn't exist")]);
		expect((await conferir('ciap')).itens[0].situacao).toBe('NEUTRO');
	});
	test('SPED PIS/COFINS transmitido não é validado de novo', async () => {
		mockRespostas.push([/sped_contrib_geracao/, [{ id: 1, situacao: 'TRANSMITIDA', data: '2026-12-10' }]]);
		expect((await conferir('sped_contribuicoes')).itens[0]).toMatchObject({ situacao: 'OK', texto: 'Arquivo transmitido em 10/12/2026.' });
		expect(execucao.validar).not.toHaveBeenCalled();
	});
	test('SPED PIS/COFINS: mês sem o tributo e CNPJ com filial não liberada não se aplicam', async () => {
		execucao.validar.mockRejectedValue(Object.assign(new Error('x'), { tipo: 'leiaute' }));
		expect((await conferir('sped_contribuicoes')).itens[0].situacao).toBe('NEUTRO');
		contribuicoes.pessoasJuridicas.mockResolvedValue([{ raiz: '1', completa: false, empresas: [{ valor: 1 }] }]);
		expect((await conferir('sped_contribuicoes')).itens[0].situacao).toBe('NEUTRO');
	});
	test('o contador consulta a conferência, só leitura; o recibo grava com a 383.03', () => {
		expect(permissaoDaRota('GET', '/contabil_conferencia_mes/espelho')).toEqual({ permitido: true, codigos: [] });
		expect(permissaoDaRota('POST', '/contabil_conferencia_mes/espelho').permitido).toBe(false);
		expect(permissaoDaRota('PUT', '/contabil_sped_fiscal/5/recibo').codigos).toEqual(['383.03']);
		expect(permissaoDaRota('GET', '/contabil_sped_fiscal/5/recibo').codigos).toEqual(['383.01']);
	});
});

describe('arquivo do recibo', () => {
	const b64 = (t) => Buffer.from(t).toString('base64');
	const alvo = { tipo: 'SPED_FISCAL', geracao: 7, transmitida: true, descricao: 'SPED Fiscal 11/2026' };
	test('tipo, conteúdo e tamanho', () => {
		expect(() => recibo.lerArquivo({ nome: 'x.exe', conteudo: b64('a') })).toThrow(/PDF/);
		expect(() => recibo.lerArquivo({ nome: 'x.constructor', conteudo: b64('a') })).toThrow(/PDF/);
		expect(() => recibo.lerArquivo({ nome: 'x.pdf', conteudo: b64('nada') })).toThrow(/válido/);
		expect(() => recibo.lerArquivo({ nome: 'x.rec', conteudo: '' })).toThrow(/vazio/);
		expect(() => recibo.lerArquivo({ nome: 'x.rec', conteudo: b64('123456') }, 5)).toThrow(/limite/);
		expect(recibo.lerArquivo({ nome: '../a\r\nb.PDF', conteudo: `data:application/pdf;base64,${b64('%PDF-1.4')}` }).nome).toBe('.._a__b.PDF');
	});
	test('só em arquivo transmitido', async () => {
		await expect(recibo.gravar({ userId: 1 }, { ...alvo, transmitida: false }, {})).rejects.toEqual(falha(409));
		expect(banco.executar).not.toHaveBeenCalled();
	});
	test('grava e registra no histórico', async () => {
		await recibo.gravar({ userId: 1 }, alvo, { nome: 'r.rec', conteudo: b64('abc') });
		expect(mockConsultas.find((c) => /INSERT/.test(c.sql)).repl).toMatchObject({ tipo: 'SPED_FISCAL', geracao: 7, nome: 'r.rec', tamanho: 3, usuario: 1 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'sped_geracao', registroId: 7, acao: 'A' }));
	});
	test('banco sem a tabela: não quebra a consulta e avisa ao gravar', async () => {
		mockRespostas.push([/sped_recibo_arquivo/, new Error("Table 'sped_recibo_arquivo' doesn't exist")]);
		await expect(recibo.resumo('SPED_FISCAL', 7)).resolves.toBeNull();
		await expect(recibo.abrir('SPED_FISCAL', 7)).rejects.toEqual(falha(404));
		await expect(recibo.gravar({ userId: 1 }, alvo, { nome: 'r.rec', conteudo: b64('abc') })).rejects.toEqual(falha(409));
	});
});

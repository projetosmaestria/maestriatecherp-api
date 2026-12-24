/*
 * Exportação contábil para o Cordilheira (services/contabil/cordilheira/index.js), sem banco: validação do pedido,
 * prévia que não grava, geração (marca, relê, guarda o envio e o arquivo, registra o log), conflito com outra geração,
 * pendências que barram tudo, empresa não liberada, lote encerrado, exclusão tudo ou nada e base sem o script; e o
 * registro do envio antes de alterar o lançamento exportado. Rodar: npx jest test/contabil/cordilheira
 */
const mockEstado = { executados: [], desfeita: false };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	transaction: jest.fn(async (fn) => { try { return await fn({ id: 'tx' }); } catch (e) { mockEstado.desfeita = true; throw e; } }),
}));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (t, colunas) => colunas) }));

const zlib = require('zlib');
const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/cordilheira');
const envios = require('../../services/contabil/cordilheira/envios');
const { todos } = require('../../utils/parametros_catalogo');
const parametros = require('../../controllers/parametro/parametros_sistema');

const req = { userId: 7 };
const PEDIDO = { empresas: [1], data_inicial: '2026-12-10', data_final: '2026-12-10' };
const mvto = (id, dados = {}) => ({ id, lote_contabil: 50, data: '2026-12-10', debito: 10, credito: 11, historico_id: 3, historico: 'Aluguel', valor: '100.50', ...dados });

/** Banco simulado: `pendentes` e, depois de marcados, `marcados` (por padrão os mesmos). */
function banco({ pendentes = [mvto(1), mvto(2)], marcados, contas, empresas, situacao = 'A', lote = {}, anteriores = [], doPeriodo = [], falha } = {}) {
	mockEstado.executados = [];
	mockEstado.desfeita = false;
	principal.query.mockImplementation(async (sql, { replacements = {}, transaction } = {}) => {
		const t = sql.replace(/\s+/g, ' ').trim();
		mockEstado.executados.push({ sql: t, replacements, transaction });
		if (falha && falha.quando.test(t)) throw Object.assign(new Error('banco'), { original: { code: falha.codigo } });
		if (/^SELECT DISTINCT m.LOTE_EXPORTACAO/.test(t)) return doPeriodo.map((l) => ({ lote: l }));
		if (/^SELECT m.ID_MVTO id/.test(t)) return replacements.lote ? (marcados || pendentes) : pendentes;
		if (/FROM empresas e WHERE/.test(t)) return empresas || replacements.codigos.map((c) => ({ codigo: c, nome: `Empresa ${c}`, cnpj: '11.222.333/0001-81' }));
		if (/FROM empresa_parametros/.test(t)) return [{ codigo: 1, sigla: 'MGA', dia: 'S' }];
		if (/FROM plano_contabil/.test(t)) return contas || [{ id: 10, cod_contabil: '1.10', nome: 'Aluguéis', codigo: '1520' }, { id: 11, cod_contabil: '1.11', nome: 'Banco', codigo: '18' }];
		if (/FROM contabil_historico/.test(t)) return [{ id: 3, nome: 'Aluguel', codigo: '12' }];
		if (/^SELECT v.ID_MVTO chave/.test(t)) return anteriores;
		if (/^SELECT v.ID_LOTE_CONTABIL chave/.test(t)) return [];
		if (/^INSERT INTO contabil_lote_exportacao \(/.test(t)) return [77, 1];
		if (/^SELECT STATUS situacao/.test(t)) return [{ situacao }];
		if (/^SELECT x.ID_LOTE lote/.test(t)) {
			return lote === null ? [] : [{ lote: replacements.lote, empresa: 1, empresa_nome: 'Empresa 1', data_inicial: '2026-12-10', data_final: '2026-12-10', data_geracao: '2026-12-24 10:00:00', arquivo: 'LOTD00077.TXT', situacao, qtd_lancamentos: 2, total: '201.00', alterados_depois: 0, da_web: 'S', ...lote }];
		}
		return [];
	});
}
const gravacoes = () => mockEstado.executados.filter((e) => /^(INSERT|UPDATE|DELETE|REPLACE)/.test(e.sql));
const falhar = (p) => p.then(() => { throw new Error('era para falhar'); }, (e) => e);

beforeEach(() => { jest.clearAllMocks(); banco(); jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => console.error.mockRestore());

describe('pedido', () => {
	test.each([
		[{}, ['Escolha a empresa.', 'Informe a data inicial.', 'Informe a data final.']],
		[{ ...PEDIDO, empresas: '1,x' }, ['Escolha a empresa.']],
		[{ ...PEDIDO, data_final: '2026-12-09' }, ['A data final é anterior à inicial.']],
		[{ ...PEDIDO, data_final: '2028-01-01' }, ['O período vai até 366 dias.']],
		[{ ...PEDIDO, data_inicial: '2026-02-30' }, ['Informe a data inicial.']],
	])('%j', (corpo, erros) => {
		expect(() => servico.lerPedido(corpo)).toThrow(expect.objectContaining({ tipo: 'invalido', detalhes: { erros } }));
	});
	test('empresa não liberada ou inexistente: não encontrada', async () => {
		banco({ empresas: [] });
		expect(await falhar(servico.previa(req, PEDIDO))).toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('prévia', () => {
	test('totais, sem gravar nem abrir transação', async () => {
		const r = await servico.previa(req, PEDIDO);
		expect(r).toMatchObject({ qtd_lancamentos: 2, total: 201, pode_gerar: true, sem_movimento: [] });
		expect(gravacoes()).toEqual([]);
		expect(principal.transaction).not.toHaveBeenCalled();
	});
	test('pendências aparecem sem impedir a prévia; o lote anterior vira aviso', async () => {
		banco({ contas: [{ id: 10, cod_contabil: '1.10', nome: 'Aluguéis', codigo: '' }, { id: 11, codigo: '18' }], anteriores: [{ chave: 2, lote: 40 }] });
		const r = await servico.previa(req, PEDIDO);
		expect(r.pode_gerar).toBe(false);
		expect(r.arquivos[0].erros[0].tipo).toBe('conta_sem_codigo');
		expect(r.arquivos[0].avisos).toEqual([expect.objectContaining({ tipo: 'ja_enviado', lote: 40, lancamentos: [2] })]);
	});
	test('sem movimento: diz em que lote os lançamentos do período estão', async () => {
		banco({ pendentes: [], doPeriodo: [77] });
		const e = await falhar(servico.previa(req, PEDIDO));
		expect(e.message).toMatch('já estão no lote 77');
		expect(e.detalhes).toEqual({ sem_movimento: true, lotes: [77] });
	});
	test('empresa sem CNPJ impede a geração', async () => {
		banco({ empresas: [{ codigo: 1, nome: 'Empresa 1', cnpj: '' }] });
		expect((await servico.previa(req, PEDIDO)).arquivos[0].erros[0].tipo).toBe('empresa_sem_cnpj');
	});
});

describe('gerar', () => {
	test('marca só o pendente, guarda o envio e o arquivo na transação e registra o log', async () => {
		const { lotes } = await servico.gerar(req, PEDIDO);
		expect(lotes).toHaveLength(1);
		const g = gravacoes();
		expect(g.every((x) => x.transaction)).toBe(true);
		expect(g.find((x) => /SET LOTE_EXPORTACAO = :lote/.test(x.sql))).toMatchObject({ sql: expect.stringMatching(/AND LOTE_EXPORTACAO = 0$/), replacements: { lote: 77, ids: [1, 2] } });
		expect(g.some((x) => /^INSERT INTO contabil_lote_exportacao_envio/.test(x.sql))).toBe(true);
		const { conteudo } = g.find((x) => /^REPLACE INTO contabil_lote_exportacao_arquivo/.test(x.sql)).replacements;
		expect(zlib.gunzipSync(conteudo).toString('latin1').split('\r\n').map((l) => l.length)).toEqual([100, 532, 532, 0]);
		expect(g.find((x) => /^UPDATE contabil_lote_exportacao SET/.test(x.sql)).replacements).toMatchObject({ arquivo: 'LOTD00077_11222333000181_MGA1012.TXT', qtd: 2, total: 201 });
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({ tabela: 'contabil_lote_exportacao', registroId: 77, acao: 'I' }));
	});
	test('outra geração levou um dos lançamentos: conflito, tudo desfeito e sem log', async () => {
		banco({ marcados: [mvto(1)] });
		expect(await falhar(servico.gerar(req, PEDIDO))).toMatchObject({ tipo: 'em_uso' });
		expect(mockEstado.desfeita).toBe(true);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('espera ou bloqueio cruzado no banco também é conflito', async () => {
		banco({ falha: { quando: /SET LOTE_EXPORTACAO = :lote/, codigo: 'ER_LOCK_DEADLOCK' } });
		expect(await falhar(servico.gerar(req, PEDIDO))).toMatchObject({ tipo: 'em_uso' });
	});
	test('conta sem código: nada é gravado e a pendência aparece uma vez', async () => {
		banco({ pendentes: [mvto(1), mvto(2, { data: '2026-12-11' })], contas: [{ id: 10, codigo: 'A1', nome: 'Aluguéis' }, { id: 11, codigo: '18' }] });
		const e = await falhar(servico.gerar(req, { ...PEDIDO, data_final: '2026-12-11', um_por_dia: 'S' }));
		expect(e).toMatchObject({ tipo: 'invalido' });
		expect(e.detalhes.pendencias).toHaveLength(1);
		expect(gravacoes()).toEqual([]);
	});
	test('base sem o script: mensagem para o usuário', async () => {
		banco({ falha: { quando: /contabil_lote_exportacao_envio/, codigo: 'ER_NO_SUCH_TABLE' } });
		expect((await falhar(servico.gerar(req, PEDIDO))).message).toMatch('atualizar o banco');
	});
});

describe('lote', () => {
	test('encerrado não é refeito, encerrado de novo nem excluído', async () => {
		banco({ situacao: 'E' });
		expect(await falhar(servico.refazer(req, 77))).toMatchObject({ tipo: 'encerrado' });
		expect(await falhar(servico.encerrar(req, 77))).toMatchObject({ tipo: 'encerrado' });
		expect(await falhar(servico.excluir(req, '77,78'))).toMatchObject({ tipo: 'em_uso' });
		expect(gravacoes()).toEqual([]);
	});
	test('refazer sem movimento desfaz: o lote não fica vazio', async () => {
		banco({ pendentes: [] });
		expect(await falhar(servico.refazer(req, 77))).toMatchObject({ detalhes: { sem_movimento: true } });
		expect(mockEstado.desfeita).toBe(true);
	});
	test('encerrar grava quem e quando e a última exportação da Imobiliária', async () => {
		await servico.encerrar(req, 77);
		expect(gravacoes()[0]).toMatchObject({ sql: expect.stringMatching(/STATUS = 'E'/), replacements: { lote: 77, usuario: 7 } });
		expect(gravacoes()[1].sql).toMatch(/^UPDATE contabil_param_imobiliaria/);
	});
	test('reabrir só o encerrado', async () => {
		expect(await falhar(servico.reabrir(req, 77))).toMatchObject({ tipo: 'invalido' });
		banco({ situacao: 'E' });
		await servico.reabrir(req, 77);
		expect(gravacoes()[0].sql).toMatch(/STATUS = 'A', DATA_ENCERRAMENTO = NULL/);
	});
	test('excluir solta os lançamentos e registra cada lote', async () => {
		await servico.excluir(req, '78,77');
		expect(gravacoes().map((x) => x.sql.split(' WHERE')[0])).toEqual(['UPDATE contabil_lote_mvto SET LOTE_EXPORTACAO = 0', 'DELETE FROM contabil_lote_exportacao_envio', 'DELETE FROM contabil_lote_exportacao_arquivo', 'DELETE FROM contabil_lote_exportacao']);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});
	test('gerado ou refeito no desktop: totais dos lançamentos marcados e sem arquivo', async () => {
		banco({ lote: { da_web: 'N', qtd_lancamentos: 5, total: '9.90' } });
		expect(await servico.ler(req, 77)).toMatchObject({ tem_arquivo: false, qtd_lancamentos: 5, total: 9.9 });
		expect(await falhar(servico.arquivo(req, 77))).toMatchObject({ tipo: 'nao_encontrado' });
	});
	test('ZIP: lotes sem repetir e em ordem; do desktop não têm arquivo e nada é baixado', async () => {
		expect(await servico.arquivos(req, '78,77,77')).toEqual([77, 78]);
		expect(await falhar(servico.arquivos(req, 'x'))).toMatchObject({ tipo: 'invalido' });
		expect(await falhar(servico.arquivos(req, Array.from({ length: 201 }, (_, i) => i + 1).join(',')))).toMatchObject({ tipo: 'invalido' });
		banco({ lote: { da_web: 'N' } });
		expect(await falhar(servico.arquivos(req, '77,78'))).toMatchObject({ tipo: 'em_uso', message: expect.stringContaining('77, 78') });
	});
	test('lote de empresa não liberada: não encontrado', async () => {
		banco({ lote: null });
		expect(await falhar(servico.ler(req, 77))).toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('envio guardado antes de o lançamento voltar para a fila', () => {
	test('pelos lançamentos ou pelo lote contábil; sem nada, não consulta', async () => {
		await envios.registrar({ ids: [5] }, 'tx');
		await envios.registrar({ lote: 9 }, 'tx');
		await envios.registrar({}, 'tx');
		expect(gravacoes().map((x) => x.sql.split('AND ').pop())).toEqual(['ID_MVTO IN (:ids)', 'LIG_ID_LOTE = :lote']);
	});
	test('base sem o script não impede a alteração do lançamento; outro erro sobe', async () => {
		banco({ falha: { quando: /envio/, codigo: 'ER_NO_SUCH_TABLE' } });
		await expect(envios.registrar({ ids: [5] })).resolves.toBeUndefined();
		banco({ falha: { quando: /envio/, codigo: 'ER_LOCK_DEADLOCK' } });
		await expect(envios.registrar({ ids: [5] })).rejects.toThrow('banco');
	});
});

test('parâmetro da sigla: só letras e números, até 10', () => {
	const cat = { cordilheira_sigla: todos('empresa').cordilheira_sigla };
	const validar = (v) => parametros._teste.validar(cat, { cordilheira_sigla: v });
	expect(validar(' MGA ')).toEqual({ valores: { cordilheira_sigla: 'MGA' }, problemas: [] });
	expect(validar('').valores.cordilheira_sigla).toBe('');
	expect(validar('M/A').problemas[0]).toMatch('só letras e números');
	expect(validar('ABCDEFGHIJK').problemas[0]).toMatch('até 10');
});

/*
 * Simulação e vigência das regras que têm empresa (ICMS, IPI e II, IBS/CBS e CT-e): quem não tem a empresa liberada não vê a regra,
 * a alteração programada nem as transações dela, e a gravação no dia mantém o que ele não vê. Sem banco.
 * Rodar: npx jest test/geral/regra_alteracao_empresas
 */
process.env.SECRET = process.env.SECRET || 'segredo-de-teste';
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));
jest.mock('../../utils/parametros_web', () => ({ TABELA: 'parametros_web', ler: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ ...jest.requireActual('../../utils/auditoria'), registrar: jest.fn() }));
jest.mock('../../services/geral/regra_alteracao/avisos', () => ({ supervisores: jest.fn(async () => []), nomeUsuario: jest.fn(async () => 'Fulano'), enviar: jest.fn(), textoDiferencas: () => '' }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; } }
	return {
		ErroBaixa, PUB: () => 'publico', PRI: () => 'principal', r2: (v) => Math.round((Number(v) || 0) * 100) / 100, agora: () => ({ data: '2026-12-24', hora: '10:00:00' }),
		consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn((t, fn) => fn(t || 'tr')),
	};
});

const b = require('../../services/financeiro/baixa/banco');
const parametrosWeb = require('../../utils/parametros_web');
const alteracoes = require('../../services/geral/regra_alteracao');
const regras = require('../../services/geral/regra_alteracao/regras');
const empresas = require('../../services/geral/regra_alteracao/empresas');

const usuario = (filiais, extra = {}) => ({ userId: 7, headers: {}, _filiaisPermitidas: filiais, ...extra });
const supervisor = { userId: 1, headers: {}, supervisor: 'S' };
const COLUNA = { ICMS: 'FILIAL', IPI_II: 'FILIAL', IBS_CBS: 'EMPRESA_ID', CTE_ICMS: 'EMPRESA_ID', CTE_PIS_COFINS: 'EMPRESA_EMITENTE_ID' };
const IMPOSTOS = Object.keys(COLUNA);
const NOME = { codigo: 5, descricao: 'REGRA' };

/** Troca a leitura e a gravação da regra: aqui se testa o fluxo, não o SQL de cada uma. */
let gravar;
function definir(imposto, empresa) {
	const d = alteracoes.definicao(imposto);
	jest.spyOn(d, 'bruta').mockImplementation(async () => ({ colunas: { [COLUNA[imposto]]: empresa } }));
	jest.spyOn(d, 'normalizar').mockImplementation(async (dados) => ({ colunas: { [COLUNA[imposto]]: Number(dados.empresa) || 0 } }));
	jest.spyOn(d, 'paraLog').mockImplementation((r) => (r ? { descricao: r.descricao } : null));
	gravar = jest.spyOn(d, 'gravar').mockResolvedValue({ antes: { ...NOME, empresa }, depois: { ...NOME, descricao: 'NOVA', empresa } });
	return d;
}
let programadas;
beforeEach(() => {
	jest.restoreAllMocks();
	programadas = [];
	b.emTransacao.mockImplementation((t, fn) => fn(t || 'tr'));
	b.executar.mockReset().mockResolvedValue(1);
	b.inserir.mockReset().mockResolvedValue(33);
	parametrosWeb.ler.mockReset().mockResolvedValue({ regra_imposto_aviso: 'NENHUM', regra_imposto_aprovacao: 'NAO_EXIGIR' });
	b.consultar.mockReset().mockImplementation(async (sql) => {
		if (/information_schema/.test(sql)) return [{ nome: 't', motor: 'InnoDB' }];
		if (/COUNT\(\*\) q/.test(sql)) return [{ q: programadas.length }];
		if (/ORDER BY SITUACAO IN/.test(sql)) return programadas;
		return [];
	});
});

describe.each(IMPOSTOS)('%s: empresa não liberada', (imposto) => {
	test('gravar, simular e excluir respondem 404, sem dizer se há alteração pendente', async () => {
		definir(imposto, 2);
		const rotina = jest.fn();
		await expect(alteracoes.gravar(usuario([1]), imposto, 5, { empresa: 2 })).rejects.toMatchObject({ status: 404 });
		await expect(alteracoes.simular(usuario([1]), imposto, 5, { empresa: 2 }, {})).rejects.toMatchObject({ status: 404 });
		await expect(alteracoes.excluir(usuario([1]), imposto, [5], rotina)).rejects.toMatchObject({ status: 404 });
		expect(gravar).not.toHaveBeenCalled();
		expect(rotina).not.toHaveBeenCalled();
		expect(b.consultar.mock.calls.filter((c) => /PENDENTE_CHAVE/.test(c[0]))).toHaveLength(0);
	});

	test('gravar na hora e excluir levam as empresas liberadas; supervisor vai sem restrição', async () => {
		definir(imposto, 1);
		await alteracoes.gravar(usuario([1]), imposto, 5, { empresa: 1 });
		expect(gravar.mock.calls[0][2]).toMatchObject({ filiais: [1] });
		await alteracoes.gravar(supervisor, imposto, 5, { empresa: 1 });
		expect(gravar.mock.calls[1][2]).toMatchObject({ filiais: null });
		const rotina = jest.fn(async () => []);
		await alteracoes.excluir(usuario([1]), imposto, [5], rotina);
		expect(rotina).toHaveBeenCalledWith([5], { filiais: [1] });
	});

	test('programada guarda as empresas de quem pediu, e a gravação do dia as usa', async () => {
		definir(imposto, 1);
		const r = await alteracoes.gravar(usuario([1]), imposto, 5, { empresa: 1, vigencia_inicio: regras.hoje(new Date(Date.now() + 5 * 86400000)) });
		expect(r).toMatchObject({ situacao: 'PROGRAMADA', id: 33 });
		const gravado = b.inserir.mock.calls[0][1];
		expect(JSON.parse(gravado.dados)).toMatchObject({ filiais: [1], empresas: { empresa: 1 } });
		gravar.mockClear();
		b.consultar.mockResolvedValueOnce([{ id: 33, imposto, regra_id: 5, dados: gravado.dados, dados_antes: gravado.antes, inicio: regras.hoje(), usuario_id: 7, data: '2026-12-24' }]);
		expect(await alteracoes.aplicar(33)).toBe('APLICADA');
		expect(gravar).toHaveBeenCalledWith(5, { empresa: 1 }, { transaction: 'tr', filiais: [1] });
	});
});

describe('Alterações programadas: só as das empresas liberadas', () => {
	const linha = (id, situacao, depois, antes) => ({
		id, imposto: 'ICMS', regra_id: id, descricao: `R${id}`, situacao, inicio: '2027-01-01', usuario_id: 9,
		dados: JSON.stringify({ regra: {}, log: { transacoes: 'DEPOIS' }, empresas: depois }), dados_antes: antes ? JSON.stringify({ log: { transacoes: 'ANTES' }, empresas: antes }) : null,
	});
	const de = (empresa, ...tx) => ({ empresa, transacoes: tx.map(([codigo, filial]) => ({ codigo, filial, nome: `T${codigo}` })) });

	test('some a de outra empresa, também quando só o antes ou o depois é dela; a contagem acompanha', async () => {
		programadas = [linha(1, 'PROGRAMADA', de(1)), linha(2, 'PROGRAMADA', de(2)), linha(3, 'PROGRAMADA', de(1), de(2)), linha(4, 'PROGRAMADA', de(2), de(0)), linha(5, 'APLICADA', de(0))];
		const r = await alteracoes.listar(usuario([1]), 'ICMS', { limite: 1 });
		expect(r).toMatchObject({ pendentes: 1, data: [{ id: 1 }] });
		expect((await alteracoes.listar(usuario([1]), 'ICMS')).data.map((x) => x.id)).toEqual([1, 5]);
		expect(await alteracoes.listar(supervisor, 'ICMS')).toMatchObject({ pendentes: 5, data: { length: 5 } });
	});

	test('transações de outra empresa viram quantidade; supervisor lê o texto completo', async () => {
		programadas = [linha(1, 'PROGRAMADA', de(0, [5, 1], [6, 2]), de(0, [6, 2]))];
		const [a] = (await alteracoes.listar(usuario([1]), 'ICMS')).data;
		expect(JSON.stringify(a)).not.toMatch(/T6|DEPOIS|ANTES/);
		expect(a.alteracoes[0]).toMatchObject({ para: 'Específicas: 5 - T5, 1 de empresa não liberada para você' });
		expect((await alteracoes.listar(supervisor, 'ICMS')).data[0].alteracoes[0]).toMatchObject({ de: 'ANTES', para: 'DEPOIS' });
	});

	test('a regra de IPI chama a empresa de `filial`: a alteração dela também guarda de quem é', () => {
		const transacoes = { tipo: 'E', itens: [{ codigo: 6, filial: 2, nome: 'T6' }] };
		expect(empresas.resumo(alteracoes.definicao('IPI_II'), { filial: 2, transacoes })).toEqual({ empresa: 2, transacoes: [{ codigo: 6, filial: 2, nome: 'T6' }] });
		expect(empresas.resumo(alteracoes.definicao('ICMS'), { empresa: 0, filial: 2 })).toMatchObject({ empresa: 0 });
	});

	test('regra sem empresa nem itens de empresas (FCP) não consulta as empresas do usuário', async () => {
		expect(await empresas.doUsuario({ userId: 7 }, alteracoes.definicao('FCP'))).toBeNull();
	});
});

describe('Regras de todas as empresas com itens de empresas (Cofins, CFOP e ISS)', () => {
	const DEPOIS = { codigo: 5, descricao: 'NOVA', aplic_serv: 'E', subaplic_serv: 'F', itens: [{ codigo: 1, nome: 'F1' }, { codigo: 2, nome: 'F2' }] };
	/** `filiais`: as da lista da regra de ISS gravada. */
	function preparar(imposto, filiais = [1, 2]) {
		const d = alteracoes.definicao(imposto);
		jest.spyOn(d, 'bruta').mockImplementation(async () => ({ colunas: { APLIC_SERV: 'E', SUBAPLIC_SERV: 'F' }, itens: filiais.map((codigo) => ({ tipo: 'F', codigo })) }));
		jest.spyOn(d, 'normalizar').mockImplementation(async (dados) => dados);
		jest.spyOn(d, 'paraLog').mockImplementation((r) => (r ? { descricao: r.descricao } : null));
		gravar = jest.spyOn(d, 'gravar').mockResolvedValue({ antes: { ...DEPOIS, descricao: 'REGRA' }, depois: DEPOIS });
		return d;
	}

	test.each(['PIS_COFINS', 'CFOP', 'ISS'])('%s: gravar, programar, aplicar no dia e excluir levam as empresas de quem pediu', async (imposto) => {
		const d = preparar(imposto);
		await alteracoes.gravar(usuario([1]), imposto, 5, { descricao: 'NOVA' });
		expect(d.normalizar).toHaveBeenCalledWith({ descricao: 'NOVA' }, { codigo: 5, filiais: [1] });
		expect(gravar.mock.calls[0][2]).toMatchObject({ filiais: [1] });
		await alteracoes.gravar(supervisor, imposto, 5, { descricao: 'NOVA' });
		expect(gravar.mock.calls[1][2]).toMatchObject({ filiais: null });
		await alteracoes.gravar(usuario([1]), imposto, 5, { descricao: 'NOVA', vigencia_inicio: regras.hoje(new Date(Date.now() + 5 * 86400000)) });
		const gravado = b.inserir.mock.calls[0][1];
		expect(JSON.parse(gravado.dados)).toMatchObject({ filiais: [1], empresas: { empresa: 0 } });
		gravar.mockClear();
		b.consultar.mockResolvedValueOnce([{ id: 33, imposto, regra_id: 5, dados: gravado.dados, dados_antes: gravado.antes, inicio: regras.hoje(), usuario_id: 7, data: '2026-12-24' }]);
		expect(await alteracoes.aplicar(33)).toBe('APLICADA');
		expect(gravar).toHaveBeenCalledWith(5, { descricao: 'NOVA' }, { transaction: 'tr', filiais: [1] });
		const rotina = jest.fn(async () => []);
		await alteracoes.excluir(usuario([1]), imposto, [5], rotina);
		expect(rotina).toHaveBeenCalledWith([5], { filiais: [1] });
	});

	test('ISS só de filial não liberada: 404 ao gravar, simular e excluir; Cofins e CFOP todos veem', async () => {
		preparar('ISS', [2]);
		const rotina = jest.fn(async () => []);
		await expect(alteracoes.gravar(usuario([1]), 'ISS', 5, {})).rejects.toMatchObject({ status: 404 });
		await expect(alteracoes.simular(usuario([1]), 'ISS', 5, {}, {})).rejects.toMatchObject({ status: 404 });
		await expect(alteracoes.excluir(usuario([1]), 'ISS', [5], rotina)).rejects.toMatchObject({ status: 404 });
		expect(gravar).not.toHaveBeenCalled();
		expect(rotina).not.toHaveBeenCalled();
		for (const imposto of ['PIS_COFINS', 'CFOP']) {
			preparar(imposto);
			expect(await alteracoes.gravar(usuario([]), imposto, 5, {})).toMatchObject({ situacao: 'APLICADA' });
		}
	});

	test('programadas do ISS: some a só de filial não liberada; nas outras, a filial não liberada vira quantidade', async () => {
		const de = (...filiais) => ({ empresa: 0, transacoes: [], filiais: filiais.map((codigo) => ({ codigo, nome: `F${codigo}` })) });
		const linha = (id, depois, antes) => ({
			id, imposto: 'ISS', regra_id: id, descricao: `R${id}`, situacao: 'PROGRAMADA', inicio: '2027-01-01', usuario_id: 9,
			dados: JSON.stringify({ regra: {}, log: { itens: 'DEPOIS' }, empresas: depois }), dados_antes: JSON.stringify({ log: { itens: 'ANTES' }, empresas: antes }),
		});
		programadas = [linha(1, de(1, 2), de(1)), linha(2, de(2), de(2)), linha(3, de(), de())];
		const { data } = await alteracoes.listar(usuario([1]), 'ISS');
		expect(data.map((x) => x.descricao)).toEqual(['R1', 'R3']);
		expect(data[0].alteracoes[0]).toMatchObject({ de: 'ANTES', para: '1 - F1; 1 de empresa não liberada para você' });
		expect(JSON.stringify(data)).not.toContain('F2');
		expect((await alteracoes.listar(supervisor, 'ISS')).data).toHaveLength(3);
	});

	test('o que a alteração do ISS guarda: as filiais da lista, só quando a aplicação é por filiais', () => {
		const iss = alteracoes.definicao('ISS');
		expect(empresas.resumo(iss, DEPOIS)).toEqual({ empresa: 0, filiais: [{ codigo: 1, nome: 'F1' }, { codigo: 2, nome: 'F2' }], transacoes: [] });
		expect(empresas.resumo(iss, { ...DEPOIS, subaplic_serv: 'S' })).toMatchObject({ filiais: [] });
	});
});

describe('simulação', () => {
	test.each(['CTE_ICMS', 'CTE_PIS_COFINS'])('%s: o contador precisa simular; recalcula CT-e das empresas liberadas, e não notas', async (imposto) => {
		definir(imposto, 0);
		const contador = usuario([1, 3], { contador: true });
		await expect(alteracoes.gravar(contador, imposto, 5, {})).rejects.toMatchObject({ status: 422, detalhes: { simulacao_necessaria: true } });
		const r = await alteracoes.simular(contador, imposto, 5, {}, {});
		expect(r).toMatchObject({ documento: 'CTE', notas: 0, comprovante: expect.any(String) });
		const sqls = b.consultar.mock.calls.map((c) => c[0]);
		expect(sqls.some((x) => /cad_nf/.test(x))).toBe(false);
		const sql = sqls.find((x) => /cad_cte/.test(x));
		expect(sql).toContain("c.TRIBUTOS = 'S'");
		expect(sql).toMatch(/c\.LIG_ID_FILIAL[^\n]*1\s*,\s*3/);
		expect(await alteracoes.gravar(contador, imposto, 5, { simulacao: r.comprovante })).toMatchObject({ situacao: 'APLICADA' });
	});
	test('ICMS: o contador precisa simular', async () => {
		definir('ICMS', 0);
		await expect(alteracoes.gravar(usuario([1], { contador: true }), 'ICMS', 5, {})).rejects.toMatchObject({ status: 422, detalhes: { simulacao_necessaria: true } });
	});
	test('IPI e II: o contador precisa simular, e só entram notas com produtos', async () => {
		definir('IPI_II', 0);
		await expect(alteracoes.gravar(usuario([1], { contador: true }), 'IPI_II', 5, {})).rejects.toMatchObject({ status: 422, detalhes: { simulacao_necessaria: true } });
		await alteracoes.simular(supervisor, 'IPI_II', 0, {}, {});
		const sql = b.consultar.mock.calls.find((c) => /cad_nf/.test(c[0]))[0];
		expect(sql).toContain('mvto_produtos');
		expect(sql).not.toContain('mvto_servicos');
	});
	test('IBS/CBS de CT-e: recalcula CT-e, e não notas', async () => {
		const d = definir('IBS_CBS', 0);
		d.normalizar.mockResolvedValue({ colunas: { EMPRESA_ID: 0, DOCUMENTO_FISCAL: 'CTE' } });
		const r = await alteracoes.simular(supervisor, 'IBS_CBS', 0, {}, {});
		expect(r).toMatchObject({ documento: 'CTE', notas: 0, aviso: expect.stringContaining('CT-e'), comprovante: expect.any(String) });
		expect(b.consultar.mock.calls.some((c) => /cad_nf/.test(c[0]))).toBe(false);
		expect(b.consultar.mock.calls.some((c) => /cad_cte/.test(c[0]))).toBe(true);
	});
	test.each([['regra da empresa 1', 1, 5, 1, 1], ['regra nova da empresa 1', 0, 0, 1, 1], ['passou de todas para a empresa 1', 0, 5, 1, 0], ['todas as empresas', 0, 5, 0, 0]])('notas recalculadas: %s', async (_, atual, codigo, nova, esperada) => {
		definir('ICMS', atual);
		await alteracoes.simular(supervisor, 'ICMS', codigo, { empresa: nova }, {});
		expect(b.consultar.mock.calls.find((c) => /cad_nf/.test(c[0]))[1].filial).toBe(esperada);
	});
});

/*
 * Testes do Repasse personalizado (services/imobiliaria/repasse_personalizado.js e o controller), sem banco:
 *   - apuração (NovoApuracaoRepasse do desktop corrigido): soma de cada tipo de lançamento (RA, RF, RFF, RRR, RE, REE,
 *     RR, TA, IR, EX), item zerado não gravado, dados do último lançamento, locação dupla no mesmo imóvel, vínculo nulo
 *     e locatário filtrado; referência (título gerador, faturamento, aluguel) e lista de imóveis;
 *   - validação 422 (período, ordem de outra empresa, cadastros), sem resultado (nada gravado), duplicidade 409,
 *     gravação numa transação (novo e reapurar) e rollback quando um INSERT falha;
 *   - listagem: empresas liberadas (relatório de todas as empresas sempre visível), busca, filtro avançado inválido;
 *   - relatório: grupos proprietário/empresa, tributos das NFS-e por proprietário e por empresa, extras e totais;
 *   - controller: 403 sem a 457.01, 404 de empresa não liberada, auditoria I/A/E, exclusão tudo ou nada.
 * Rodar: npx jest test/imobiliaria/repasse_personalizado
 */
const mockEstado = { regras: [], executados: [], transacoes: [], proximoId: 50 };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0' }));

const mockPermissoes = new Set(['457.01']);
const mockFiliais = { lista: null };
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockFiliais.lista),
	condicao: jest.fn(async (req, coluna) => {
		const lista = mockFiliais.lista;
		if (lista === null) return '';
		return lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0';
	}),
	liberada: jest.fn(async (req, f) => mockFiliais.lista === null || mockFiliais.lista.includes(Number(f))),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const repasse = require('../../services/imobiliaria/repasse_personalizado');
const controller = require('../../controllers/imobiliaria/repasse_personalizado');

const { somarPar, condicao, dataReferencia, listaImoveis } = repasse._interno;

/** Respostas do banco: a primeira regra (mais recente) cujo padrão casa com o SQL. */
const quando = (padrao, resposta) => mockEstado.regras.unshift([padrao, resposta]);
beforeEach(() => {
	mockEstado.regras = [];
	mockEstado.executados = [];
	mockEstado.transacoes = [];
	mockEstado.proximoId = 50;
	mockPermissoes.clear();
	mockPermissoes.add('457.01');
	mockFiliais.lista = null;
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const repl = opcoes.replacements || {};
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
			const regra = mockEstado.regras.find(([padrao]) => padrao.test(sql));
			if (regra && typeof regra[1] === 'function') await regra[1](repl, sql);
			mockEstado.executados.push({ sql: sql.replace(/\s+/g, ' ').trim(), repl, transacao: !!opcoes.transaction });
			return opcoes.type === 'INSERT' ? [mockEstado.proximoId, 1] : [[], 1];
		}
		if (/GET_LOCK|RELEASE_LOCK/.test(sql)) return [{ ok: 1 }];
		const regra = mockEstado.regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		return typeof regra[1] === 'function' ? regra[1](repl, sql) : regra[1];
	});
	principal.transaction.mockImplementation(async (cb) => {
		const tx = { situacao: 'aberta' };
		mockEstado.transacoes.push(tx);
		try {
			const r = await cb(tx);
			tx.situacao = 'commit';
			return r;
		} catch (erro) {
			tx.situacao = 'rollback';
			throw erro;
		}
	});
});

const M = (id, tipo, extras = {}) => ({
	id, tipo, valor: 0, deb_cre: 'C', imovel: 10, locacao: 100, ordem_locacao: 7, ct_receb: 0, decimo: 'N', valor_desconto: 0, valor_aluguel: 0,
	vencimento: '2026-10-15', locatario: 300, ...extras,
});
const caches = () => ({ referencia: new Map(), imoveis: new Map() });
const GRUPO = { filial: 1, proprietario: 20, ordem: 4000 };

describe('apuração: soma de cada tipo de lançamento', () => {
	beforeEach(() => {
		quando(/FROM locacao_imoveis A/, [{ nome: 'Sala 1' }, { nome: 'Sala 2' }]);
		quando(/FROM locacao_parcelas WHERE LIG_ID_ORDEM/, [{ d: '2026-09-01' }]);
	});

	test('RA soma VALOR_ALUGUEL; desconto de todo lançamento de repasse; TA taxa; IR imposto; repasse = aluguel - desconto', async () => {
		const item = await somarPar(GRUPO, { locacao: 100, imovel: 10 }, [
			M(1, 'RA', { valor: 900, valor_aluguel: 1000, valor_desconto: 50 }),
			M(2, 'TA', { valor: 100, deb_cre: 'D' }),
			M(3, 'IR', { valor: 27.5, deb_cre: 'D' }),
		], caches());
		expect(item).toMatchObject({ aluguel: 1000, desconto: 50, taxa: 100, ir: 27.5, outros: 0, repasse: 950, tipo: 'RA', lista_imoveis: 'Sala 1, Sala 2', data_refer: '09/2026' });
	});

	test('RF, RFF e RRR somam o VALOR (RRR tem VALOR_ALUGUEL zero); RR soma VALOR_ALUGUEL', async () => {
		quando(/FROM locacao_faturloja/, [{ m: 9, a: 2026 }]);
		quando(/FROM mvto_locacoes WHERE LIG_ID_ORDEM/, [{ r: '', e: 2026, c: 8 }]);
		const item = await somarPar(GRUPO, { locacao: 100, imovel: 10 }, [
			M(1, 'RF', { valor: 300, valor_aluguel: 999 }),
			M(2, 'RFF', { valor: 200 }),
			M(3, 'RR', { valor: 1, valor_aluguel: 400 }),
			M(4, 'RRR', { valor: 150, valor_aluguel: 0, valor_desconto: 10 }),
		], caches());
		expect(item.aluguel).toBe(1050);
		expect(item.desconto).toBe(10);
		expect(item.repasse).toBe(1040);
		// Referência pelo último lançamento de repasse (RRR): mvto_locacoes da ordem de aluguel, competência/exercício
		expect(item.tipo).toBe('RRR');
		expect(item.data_refer).toBe('08/2026');
	});

	test('RE/REE e EX vão para outros: crédito soma, débito subtrai; EX vira o tipo do item', async () => {
		quando(/FROM mvto_locacoes WHERE LIG_ID_ORDEM/, [{ r: '07/2026', e: 2026, c: 7 }]);
		const item = await somarPar(GRUPO, { locacao: 100, imovel: 10 }, [
			M(1, 'RE', { valor: 80, deb_cre: 'C' }),
			M(2, 'REE', { valor: 30, deb_cre: 'D' }),
			M(3, 'EX', { valor: 25, deb_cre: 'D' }),
		], caches());
		expect(item).toMatchObject({ outros: 25, aluguel: 0, repasse: 0, tipo: 'EX', data_refer: '07/2026' });
	});

	test('soma zero não gera item; sem lançamento também não', async () => {
		expect(await somarPar(GRUPO, { locacao: 100, imovel: 10 }, [M(1, 'EX', { valor: 10, deb_cre: 'C' }), M(2, 'EX', { valor: 10, deb_cre: 'D' })], caches())).toBeNull();
		expect(await somarPar(GRUPO, { locacao: 100, imovel: 10 }, [], caches())).toBeNull();
		// OU não entra em nenhuma soma
		expect(await somarPar(GRUPO, { locacao: 100, imovel: 10 }, [M(1, 'OU', { valor: 10 })], caches())).toBeNull();
	});

	test('vencimento, título gerador, ordem de aluguel, 13º e locatário são os do último lançamento do par', async () => {
		const item = await somarPar(GRUPO, { locacao: 100, imovel: 10 }, [
			M(1, 'RA', { valor_aluguel: 500, vencimento: '2026-10-05' }),
			M(2, 'TA', { valor: 50, vencimento: '2026-10-20', ct_receb: 0, ordem_locacao: 9, decimo: 'S', locatario: 301 }),
		], caches());
		expect(item).toMatchObject({ vencimento: '2026-10-20', ordem_locacao: 9, decimo: 'S', locatario: 301, filial: 1, proprietario: 20, ordem_repasse: 4000 });
	});
});

describe('apuração: referência e imóveis', () => {
	test('título gerador > 0 usa mvto_locacoes pelo título; sem ele, faturamento pela locacao_faturloja', async () => {
		quando(/WHERE LIG_CODIGO_CT_RECEB = :c/, [{ r: '05/2026' }]);
		quando(/FROM locacao_faturloja/, [{ m: 3, a: 2026 }]);
		expect(await dataReferencia(79923, 7720, 'RA', 'N', new Map())).toBe('05/2026');
		// Sem título gerador (0) não procura pelo título (o desktop antigo trazia a referência de outro lançamento sem título)
		expect(await dataReferencia(0, 7720, 'RFF', 'N', new Map())).toBe('03/2026');
		expect(principal.query.mock.calls.filter(([sql]) => /LIG_CODIGO_CT_RECEB = :c/.test(sql))).toHaveLength(1);
	});

	test('aluguel do 13º pela locacao_decimo; sem a tabela de origem fica em branco', async () => {
		quando(/FROM locacao_decimo/, [{ d: '2026-12-01' }]);
		expect(await dataReferencia(0, 5, 'RA', 'S', new Map())).toBe('12/2026');
		expect(await dataReferencia(0, 5, 'RA', 'N', new Map())).toBe('');
		expect(await dataReferencia(0, 5, 'RF', 'N', new Map())).toBe('');
	});

	test('imóvel sem locação: nome do imóvel; sem os dois: vazio; lista limitada a 255', async () => {
		quando(/FROM boxes BO WHERE BO.ID_BOX = :i/, [{ nome: 'Loja 9' }]);
		expect(await listaImoveis(0, 9, new Map())).toBe('Loja 9');
		expect(await listaImoveis(0, 0, new Map())).toBe('');
		quando(/FROM locacao_imoveis A/, Array.from({ length: 60 }, (_, i) => ({ nome: `Sala ${i}` })));
		expect((await listaImoveis(1, 0, new Map())).length).toBeLessThanOrEqual(255);
	});
});

describe('apuração: títulos e pares imóvel + locação', () => {
	const P = { filial: 1, proprietario: 0, locatario: 0, ordem_repasse: 0, data_pag_inicial: '2026-10-01', data_pag_final: '2026-10-31' };

	test('título de repasse: só com ordem de repasse, empresa, período e um por empresa + ordem + proprietário', async () => {
		quando(/FROM dp_financeiro\.ct_pagar p/, []);
		await repasse.calcular({ ...P, proprietario: 20 }, { filiais: [1, 2] });
		const [sql, op] = principal.query.mock.calls.find(([s]) => /ct_pagar p/.test(s));
		expect(sql).toContain('b.LIG_ID_ORDEM_ADM > 0');
		expect(sql).toContain('p.FILIAL = :filial');
		expect(sql).toContain('p.FILIAL IN (1,2)');
		expect(sql).toContain('p.FORNECEDOR = :prop');
		expect(sql).toContain('p.DATA_PGTO >= :ini AND p.DATA_PGTO <= :fim');
		expect(sql).toMatch(/GROUP BY p\.FILIAL, b\.LIG_ID_ORDEM_ADM, p\.FORNECEDOR/);
		expect(op.replacements).toMatchObject({ filial: 1, prop: 20, ini: '2026-10-01', fim: '2026-10-31' });
		// Com a ordem de repasse, o período não é usado
		await repasse.calcular({ ...P, ordem_repasse: 4000 }, {});
		const [sql2] = principal.query.mock.calls.filter(([s]) => /ct_pagar p/.test(s)).pop();
		expect(sql2).toContain('b.LIG_ID_ORDEM_ADM = :ordem');
		expect(sql2).not.toContain('DATA_PGTO');
	});

	test('imóvel com duas locações na mesma ordem: um item por locação, sem somar o movimento da outra', async () => {
		quando(/FROM dp_financeiro\.ct_pagar p/, [{ filial: 1, codigo: 900, proprietario: 20, ordem: 4000 }]);
		quando(/FROM mvto_contrato_adm m LEFT JOIN locacoes/, [
			M(1, 'RA', { locacao: 100, imovel: 10, valor_aluguel: 1000, locatario: 300 }),
			M(2, 'TA', { locacao: 100, imovel: 10, valor: 100 }),
			M(3, 'RA', { locacao: 101, imovel: 10, valor_aluguel: 4000, locatario: 301 }),
			M(4, 'TA', { locacao: 101, imovel: 10, valor: 400 }),
			// Vínculo nulo não casa com nenhum par (o desktop comparava com 0)
			M(5, 'RA', { locacao: null, imovel: 10, valor_aluguel: 777 }),
		]);
		const itens = await repasse.calcular(P, {});
		expect(itens.map((i) => [i.locacao, i.aluguel, i.taxa])).toEqual([[100, 1000, 100], [101, 4000, 400]]);
	});

	test('locatário filtrado: só o movimento das locações dele', async () => {
		quando(/FROM dp_financeiro\.ct_pagar p/, [{ filial: 1, codigo: 900, proprietario: 20, ordem: 4000 }]);
		quando(/FROM mvto_contrato_adm m LEFT JOIN locacoes/, [
			M(1, 'RA', { locacao: 100, valor_aluguel: 1000, locatario: 300 }),
			M(2, 'RA', { locacao: 101, valor_aluguel: 4000, locatario: 301 }),
			M(3, 'EX', { locacao: 0, imovel: 0, valor: 50, locatario: null }),
		]);
		const itens = await repasse.calcular({ ...P, locatario: 301 }, {});
		expect(itens.map((i) => i.locacao)).toEqual([101]);
	});
});

describe('validação da apuração', () => {
	test('sem ordem de repasse exige o período, e a data inicial não pode passar da final', async () => {
		await expect(repasse.validar({}, {})).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('período de pagamento') });
		await expect(repasse.validar({ data_pag_inicial: '2026-11-30', data_pag_final: '2026-11-01' }, {}))
			.rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('maior que a final') });
	});

	test('com a ordem de repasse, a empresa e o período vêm da ordem; ordem de empresa não liberada é recusada', async () => {
		quando(/FROM ordens_contrato_adm WHERE ID_ORDEM = :o/, [{ id: 4000, filial: 2, inicio: '2026-10-01', fim: '2026-10-31' }]);
		quando(/FROM empresas WHERE FILIAL = :f/, [{ f: 2 }]);
		const p = await repasse.validar({ ordem_repasse: 4000, filial: 1, data_pag_inicial: '2020-01-01' }, {});
		expect(p).toMatchObject({ filial: 2, ordem_repasse: 4000, data_pag_inicial: '2026-10-01', data_pag_final: '2026-10-31' });
		await expect(repasse.validar({ ordem_repasse: 4000 }, { filiais: [1] })).rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('empresa não liberada, proprietário e locatário inexistentes: lista todos os problemas', async () => {
		quando(/FROM empresas WHERE FILIAL = :f/, [{ f: 3 }]);
		const erro = await repasse.validar({ filial: 3, proprietario: 77, locatario: 88, data_pag_inicial: '2026-10-01', data_pag_final: '2026-10-31' }, { filiais: [1] })
			.catch((e) => e);
		expect(erro.tipo).toBe('invalido');
		expect(erro.detalhes.erros).toHaveLength(3);
	});
});

/** Prepara um relatório gravado e o cálculo de uma apuração com um item. */
function cenarioApuracao({ relatorios = [], itensFora = [], movimento = true } = {}) {
	quando(/FROM ordem_repasse_personalizado R\s+LEFT JOIN/, (r, sql) => {
		const m = /R\.ID_ORDEM IN \(([\d,]+)\)/.exec(sql);
		const ids = m ? m[1].split(',').map(Number) : relatorios.map((x) => x.id);
		const vis = /R\.FILIAL IN \(([\d,]+)\)/.exec(sql);
		return relatorios.filter((x) => ids.includes(x.id) && (!vis || x.filial === 0 || vis[1].split(',').map(Number).includes(x.filial)));
	});
	quando(/SELECT DISTINCT RI\.FILIAL f/, itensFora.map((f) => ({ f })));
	quando(/GROUP BY RI\.TIPO_LANCAMENTO, RI\.FILIAL/, [{ tipo: 'RA', filial: 1, qtd: 1, aluguel_bruto: 1000, desconto: 0, aluguel: 1000, ir: 0, taxa: 100, outros: 0 }]);
	quando(/FROM empresas WHERE FILIAL = :f/, [{ f: 1 }]);
	quando(/FROM dp_financeiro\.ct_pagar p/, movimento ? [{ filial: 1, codigo: 900, proprietario: 20, ordem: 4000 }] : []);
	quando(/FROM mvto_contrato_adm m LEFT JOIN locacoes/, [M(1, 'RA', { valor_aluguel: 1000 }), M(2, 'TA', { valor: 100 })]);
}
const REL = (id, extras = {}) => ({
	id, filial: 1, empresa_nome: 'Matriz', proprietario: 0, locatario: 0, ordem_repasse: 0, data_pag_inicial: '2026-10-01', data_pag_final: '2026-10-31',
	data_cadastro: '2026-11-01', exibir_extras: 'S', usuario: 1, usuario_nome: 'Demonstração', qtd_itens: 1, total_repasse: 900, ...extras,
});
const DADOS = { filial: 1, data_pag_inicial: '2026-10-01', data_pag_final: '2026-10-31' };

describe('apuração: gravação', () => {
	test('sem nenhum repasse: 422 e nada é gravado', async () => {
		cenarioApuracao({ movimento: false });
		await expect(repasse.apurar(DADOS, { usuario: 1 })).rejects.toMatchObject({
			tipo: 'sem_resultado', message: 'Nenhum repasse encontrado para os filtros informados. A apuração não foi gravada.',
		});
		expect(mockEstado.executados).toHaveLength(0);
		expect(principal.transaction).not.toHaveBeenCalled();
	});

	test('mesmos filtros e mesmo período de outro relatório: 409 com o número', async () => {
		cenarioApuracao();
		quando(/FROM ordem_repasse_personalizado R WHERE R\.FILIAL = :filial/, [{ id: 7 }]);
		await expect(repasse.apurar(DADOS, { usuario: 1 })).rejects.toMatchObject({ tipo: 'duplicado', message: 'Este período já foi apurado no relatório 7.' });
		expect(mockEstado.executados).toHaveLength(0);
		const [sql] = principal.query.mock.calls.find(([s]) => /R\.FILIAL = :filial/.test(s));
		expect(sql).toContain('R.ID_ORDEM_ADM = 0 AND R.DATA_PAG_INICIAL = :ini');
	});

	test('novo: relatório e itens gravados na mesma transação, com o usuário e a data de hoje', async () => {
		cenarioApuracao({ relatorios: [REL(50)] });
		const r = await repasse.apurar({ ...DADOS, exibir_extras: 'N' }, { usuario: 9 });
		expect(r).toMatchObject({ id: 50, novo: true, itens: 1, totais: { aluguel: 1000, taxa: 100, repasse: 900 } });
		expect(mockEstado.executados.map((e) => e.sql.slice(0, 40))).toEqual([
			expect.stringContaining('INSERT INTO ordem_repasse_personalizado'), expect.stringContaining('INSERT INTO repasse_personalizado'),
		]);
		expect(mockEstado.executados.every((e) => e.transacao)).toBe(true);
		expect(mockEstado.executados[0].repl).toMatchObject({ usuario: 9, extras: 'N', filial: 1 });
		expect(mockEstado.executados[1].repl).toMatchObject({ i0o: 50, i0va: 1000, i0vt: 100, i0vr: 1000, i0u: 9 });
		expect(mockEstado.transacoes[0].situacao).toBe('commit');
	});

	test('reapurar: apaga os itens antigos, atualiza o relatório e grava os novos; erro no INSERT desfaz tudo', async () => {
		cenarioApuracao({ relatorios: [REL(5)] });
		const r = await repasse.apurar(DADOS, { usuario: 1, id: 5 });
		expect(r).toMatchObject({ id: 5, novo: false });
		expect(mockEstado.executados.map((e) => e.sql.split(' ').slice(0, 3).join(' '))).toEqual([
			'DELETE FROM repasse_personalizado', 'UPDATE ordem_repasse_personalizado SET', 'INSERT INTO repasse_personalizado',
		]);

		mockEstado.executados = [];
		quando(/INSERT INTO repasse_personalizado/, () => { throw new Error('falha no banco'); });
		await expect(repasse.apurar(DADOS, { usuario: 1, id: 5 })).rejects.toThrow('falha no banco');
		expect(mockEstado.transacoes.pop().situacao).toBe('rollback');
	});

	test('relatório de todas as empresas com itens de empresa não liberada não pode ser reapurado (409)', async () => {
		mockFiliais.lista = [1];
		cenarioApuracao({ relatorios: [REL(6, { filial: 0 })], itensFora: [2] });
		await expect(repasse.apurar({ ...DADOS, filial: 0 }, { usuario: 1, id: 6, acesso: { filiais: [1] } })).rejects.toMatchObject({ tipo: 'bloqueado' });
		expect(mockEstado.executados).toHaveLength(0);
	});
});

describe('listagem', () => {
	test('empresas liberadas: os relatórios delas e os de todas as empresas; sem nenhuma, só os de todas', () => {
		expect(condicao({}, { acesso: { filiais: [1, 2] } }).sql).toContain('(R.FILIAL = 0 OR R.FILIAL IN (1,2))');
		expect(condicao({}, { acesso: { filiais: [] } }).sql).toContain('R.FILIAL = 0');
		expect(condicao({}, { acesso: { filiais: null } }).sql).not.toContain('R.FILIAL');
	});

	test('busca: número procura o relatório e a ordem de repasse; nomes por LIKE', () => {
		const { sql, repl } = condicao({ texto: '290' });
		expect(sql).toContain('R.ID_ORDEM = :numero');
		expect(sql).toContain('R.ID_ORDEM_ADM = :numero');
		expect(repl.numero).toBe(290);
		expect(condicao({ texto: 'Cimentex' }).sql).toContain('C.APELIDO LIKE :texto');
	});

	test('filtros da barra e filtro avançado inválido (422)', () => {
		const { sql, repl } = condicao({ filial: '0', proprietario: '20', locatario: '30', cadastro_inicio: '2026-11-01', cadastro_fim: '2026-11-30' });
		expect(sql).toContain('R.FILIAL = :filial');
		expect(repl).toMatchObject({ filial: 0, proprietario: 20, locatario: 30, cadInicio: '2026-11-01', cadFim: '2026-11-30' });
		expect(() => condicao({ avancado: '{"op":"E","itens":[{"campo":"nao_existe","operador":"igual","valor":"1"}]}' }))
			.toThrow(repasse.ErroRepasse);
	});

	test('totais da listagem só com os itens das empresas liberadas', async () => {
		quando(/SELECT COUNT\(\*\) total, SUM/, [{ total: 1, repasse: 10 }]);
		await repasse.listar({ somente_total: '1' }, { acesso: { filiais: [1] } });
		const [sql] = principal.query.mock.calls[0];
		expect(sql).toContain('RI.ID_ORDEM = R.ID_ORDEM AND RI.FILIAL IN (1)');
	});
});

describe('relatório (relatorioRepassePersonalizado.fr3)', () => {
	const ITEM = (id, prop, filial, ordem, extras = {}) => ({
		id, filial, proprietario: prop, proprietario_razao: `Prop ${prop}`, proprietario_fantasia: '', ordem_repasse: ordem, locacao: 1, locatario: 3,
		locatario_razao: 'Locatário', locatario_apelido: 'Loc', imovel: 10 + id, lista_imoveis: `Sala ${id}`, data_refer: '10/2026', tipo: 'RA', decimo: 'N',
		vencimento: '2026-10-15', aluguel_bruto: 1000, desconto: 100, aluguel: 900, ir: 10, taxa: 50, outros: 0, repasse_extras: 0, ct_receb: 0, ordem_locacao: 0, ...extras,
	});

	test('grupos proprietário e empresa, tributos das NFS-e por proprietário e por empresa, extras e totais', async () => {
		quando(/FROM ordem_repasse_personalizado R\s+LEFT JOIN/, [REL(5, { filial: 0, exibir_extras: 'N' })]);
		quando(/FROM repasse_personalizado RI\s+LEFT JOIN/, [
			ITEM(1, 20, 1, 4000, { outros: -30 }),
			ITEM(2, 20, 2, 4001),
			ITEM(3, 21, 1, 4000),
		]);
		quando(/FROM prenota_servico ps/, [
			{ proprietario: 20, ordem: 4000, tributos: 15 },
			{ proprietario: 20, ordem: 4000, tributos: 5 }, // duas notas da mesma ordem com valores: as duas contam
			{ proprietario: 20, ordem: 4001, tributos: 7 },
			{ proprietario: 21, ordem: 4001, tributos: 99 }, // ordem em que o proprietário 21 não tem item
		]);
		quando(/FROM mvto_contrato_adm m\s+LEFT JOIN boxes/, [
			{ ordem: 4000, proprietario: 20, imovel: 11, imovel_nome: 'Sala 1', servico: 5, servico_nome: 'Condomínio', deb_cre: 'D', valor: 40 },
			{ ordem: 4000, proprietario: 20, imovel: 11, imovel_nome: 'Sala 1', servico: 6, servico_nome: 'Crédito', deb_cre: 'C', valor: 10 },
		]);
		const d = await repasse.relatorio(5, {}, { ordem: 'referencia', extras: true });
		expect(d.opcoes).toEqual({ ordem: 'referencia', extras: true });
		expect(d.proprietarios.map((p) => [p.codigo, p.filiais.map((f) => f.filial)])).toEqual([[20, [1, 2]], [21, [1]]]);
		const p20 = d.proprietarios[0];
		// Valor repasse = aluguel - desconto - I.R. - taxa
		expect(p20.filiais[0].itens[0].repasse).toBe(840);
		expect(p20.filiais[0].itens[0].extras).toHaveLength(2);
		expect(p20.filiais[0].itens[0].total_extras).toBe(-30);
		expect(p20.filiais[0].totais.tributos).toBe(20);
		expect(p20.filiais[1].totais.tributos).toBe(7);
		expect(p20.totais).toMatchObject({ qtd: 2, repasse: 1680, outros: -30, tributos: 27, total_final: 1677 });
		expect(d.proprietarios[1].totais.tributos).toBe(0);
		expect(d.total_geral).toMatchObject({ qtd: 3, repasse: 2520, tributos: 27, total_final: 2517 });
		const [sql] = principal.query.mock.calls.find(([s]) => /FROM repasse_personalizado RI\s+LEFT JOIN/.test(s));
		expect(sql).toContain('RI.FILIAL <> 0');
		expect(sql).toMatch(/CONCAT\(SUBSTRING\(RI\.DATA_REFER, 4, 4\), SUBSTRING\(RI\.DATA_REFER, 1, 2\)\) DESC/);
	});
});

/* --------------------------------------- controller --------------------------------------- */
const req = (extra = {}) => ({ userId: 5, supervisor: 'N', query: {}, params: {}, body: {}, headers: {}, ...extra });
const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};

describe('controller', () => {
	test('sem a 457.01: 403 com o caminho da permissão em todas as ações', async () => {
		mockPermissoes.clear();
		for (const [acao, extra] of [['index', {}], ['apurar', { body: DADOS }], ['excluir', { params: { id: '5' } }], ['relatorio', { params: { id: '5' } }], ['ordensRepasse', {}]]) {
			const res = resposta();
			await controller[acao](req(extra), res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.message).toContain('Aba Imobiliária &gt; Relatórios &gt; 457 - Gerenciais');
		}
		expect(mockEstado.executados).toHaveLength(0);
	});

	test('relatório de empresa não liberada: 404', async () => {
		mockFiliais.lista = [1];
		cenarioApuracao({ relatorios: [REL(8, { filial: 2 })] });
		const res = resposta();
		await controller.resumo(req({ params: { id: '8' } }), res);
		expect(res.statusCode).toBe(404);
	});

	test('validação: 422 com a lista dos problemas', async () => {
		const res = resposta();
		await controller.apurar(req({ body: { filial: 1 } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros.length).toBeGreaterThan(0);
	});

	test('apurar novo: 201, auditoria de inclusão e log do desktop', async () => {
		cenarioApuracao({ relatorios: [REL(50)] });
		const res = resposta();
		await controller.apurar(req({ body: DADOS }), res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ id: 50, novo: true, itens: 1 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ordem_repasse_personalizado', acao: 'I', registroId: 50 }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', 'RELATÓRIO REPASSE PERSONALIZADO Cód: 50');
	});

	test('reapurar: auditoria de alteração com o antes e a reapuração', async () => {
		cenarioApuracao({ relatorios: [REL(5)] });
		const res = resposta();
		await controller.apurar(req({ body: { ...DADOS, id: 5 } }), res);
		expect(res.statusCode).toBe(200);
		const [, log] = auditoria.registrar.mock.calls[0];
		expect(log).toMatchObject({ acao: 'A', registroId: 5 });
		expect(log.antes).toBeTruthy();
		expect(log.depois.apuracao).toMatch(/^Reapurado em /);
	});

	test('excluir: tudo ou nada — um não encontrado e nenhum é excluído; todos encontrados, itens e relatório na transação e auditoria E', async () => {
		cenarioApuracao({ relatorios: [REL(5), REL(6)] });
		let res = resposta();
		await controller.excluir(req({ params: { id: '5,99' } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('Nenhum relatório foi excluído');
		expect(mockEstado.executados).toHaveLength(0);

		res = resposta();
		await controller.excluir(req({ params: { id: '5,6' } }), res);
		expect(res.statusCode).toBe(200);
		expect(mockEstado.executados.map((e) => e.sql)).toEqual([
			'DELETE FROM repasse_personalizado WHERE ID_ORDEM IN (5,6)', 'DELETE FROM ordem_repasse_personalizado WHERE ID_ORDEM IN (5,6)',
		]);
		expect(mockEstado.executados.every((e) => e.transacao)).toBe(true);
		expect(auditoria.registrar.mock.calls.map(([, l]) => [l.acao, l.registroId])).toEqual([['E', 5], ['E', 6]]);
	});

	test('excluir relatório de todas as empresas com itens de empresa não liberada: 409', async () => {
		mockFiliais.lista = [1];
		cenarioApuracao({ relatorios: [REL(6, { filial: 0 })], itensFora: [2] });
		const res = resposta();
		await controller.excluir(req({ params: { id: '6' } }), res);
		expect(res.statusCode).toBe(409);
		expect(mockEstado.executados).toHaveLength(0);
	});
});

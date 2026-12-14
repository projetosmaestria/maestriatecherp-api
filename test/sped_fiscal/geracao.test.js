/*
 * Testes da geração do SPED Fiscal (parte 2c: services/sped_fiscal/geracao.js, execucao.js e
 * controllers/contabil/sped_fiscal.js), com a tabela sped_geracao em memória (consultas por mock) e o motor por mock:
 *   - gerar: 202 com o id, P -> C com o arquivo em disco (Latin-1, SHA-256, totais e saldos), aviso no sino, auditoria;
 *   - bloqueios da validação -> E com a lista; uma geração por período (409); P travada há mais de 2 horas vira E;
 *   - substituto só com original concluída; nova original recusada depois de transmitida; marcar transmitida (só C);
 *   - download (Latin-1, X-Sha256); 403 sem a 383.01; empresa não liberada (404) e listagem só das liberadas;
 *   - saldo credor anterior vindo da geração do mês anterior.
 * Rodar: npx jest test/sped_fiscal/geracao
 */
process.env.MULTI_EMPRESA = 'N';
const os = require('os');
const fs = require('fs');
const path = require('path');

const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'sped-teste-'));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: (n) => (n === 'SPED_ARQUIVOS_PASTA' ? process.env.SPED_TESTE_PASTA : undefined),
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), registrarLote: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(), liberada: jest.fn(), condicao: jest.fn(async () => '') }));
process.env.SPED_TESTE_PASTA = PASTA;

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const filiais = require('../../utils/filiais_usuario');
const validacao = require('../../services/sped_fiscal/validacao');
const geracao = require('../../services/sped_fiscal/geracao');
const sped = require('../../controllers/contabil/sped_fiscal');

/* ---------------- sped_geracao em memória */
let tabela;
let proximo;
const agoraMenos = (horas) => {
	const d = new Date(Date.now() - horas * 3600 * 1000);
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
async function consulta(sql, { replacements: r = {} } = {}) {
	if (/INSERT INTO .*sped_geracao/.test(sql)) {
		const id = proximo++;
		tabela.push({ ID: id, FILIAL: r.filial, ANO: r.ano, MES: r.mes, DT_INI: r.dtIni, DT_FIN: r.dtFin, FINALIDADE: r.finalidade, PERFIL: r.perfil, COD_VER: r.codVer,
			OPCOES: r.opcoes, LIG_ID_USUARIO: r.usuario, DATA_INICIO: r.agora, SITUACAO: 'P', ID_GERACAO_ORIGINAL: r.idOriginal });
		return [id, 1];
	}
	if (/FOR UPDATE/.test(sql)) return tabela.filter((l) => l.FILIAL === r.filial && l.ANO === r.ano && l.MES === r.mes).sort((a, b) => b.ID - a.ID);
	if (/UPDATE .*SET SITUACAO = 'C'/.test(sql)) { const l = tabela.find((x) => x.ID === r.id && x.SITUACAO === 'P'); if (l) Object.assign(l, { SITUACAO: 'C', DATA_FIM: r.agora, ARQUIVO: r.arquivo, NOME_ARQUIVO: r.nome, TAMANHO_ARQUIVO: r.tamanho, SHA256: r.hash, QTD_LINHAS: r.qtdLinhas, TOTAIS: r.totais, MENSAGEM_ERRO: r.mensagem }); return [0, l ? 1 : 0]; }
	if (/UPDATE .*SET SITUACAO = 'E'/.test(sql)) { const l = tabela.find((x) => x.ID === r.id && x.SITUACAO === 'P'); if (l) Object.assign(l, { SITUACAO: 'E', DATA_FIM: r.agora, MENSAGEM_ERRO: r.mensagem }); return [0, l ? 1 : 0]; }
	if (/UPDATE .*SET SITUACAO = 'T'/.test(sql)) { const l = tabela.find((x) => x.ID === r.id && x.SITUACAO === 'C'); if (l) Object.assign(l, { SITUACAO: 'T', DATA_TRANSMISSAO: r.data, RECIBO: r.recibo }); return [0, l ? 1 : 0]; }
	if (/SELECT \* FROM .*sped_geracao WHERE ID = :id/.test(sql)) return tabela.filter((l) => l.ID === r.id).map((l) => ({ ...l }));
	if (/SELECT ID, TOTAIS FROM/.test(sql)) return tabela.filter((l) => l.FILIAL === r.filial && l.ANO === r.a && l.MES === r.m && ['C', 'T'].includes(l.SITUACAO)).sort((a, b) => b.ID - a.ID);
	const liberadas = (/G\.FILIAL IN \(([\d, ]+)\)/.exec(sql) || [])[1];
	const filtrar = () => tabela.filter((l) => (!liberadas || liberadas.split(',').map(Number).includes(l.FILIAL)) && (!r.filial || l.FILIAL === r.filial)
		&& (!r.ano || l.ANO === r.ano) && (!r.mes || l.MES === r.mes) && (!r.situacoes || r.situacoes.includes(l.SITUACAO)));
	if (/SELECT COUNT\(\*\) n FROM .*sped_geracao/.test(sql)) return [{ n: filtrar().length }];
	if (/FROM .*sped_geracao G (WHERE|LEFT JOIN)/.test(sql)) return filtrar().sort((a, b) => b.ID - a.ID).map((l) => ({ ...l }));
	if (/SELECT FILIAL FROM .*empresas WHERE FILIAL = :filial/.test(sql)) return [1, 2].includes(r.filial) ? [{ FILIAL: r.filial }] : [];
	if (/SELECT FILIAL FROM .*empresas WHERE FILIAL > 0/.test(sql)) return [{ FILIAL: 1 }, { FILIAL: 2 }];
	return [];
}

function resposta() {
	const res = { statusCode: 200, headers: {} };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (b) => { res.body = b; return res; };
	res.send = (b) => { res.body = b; return res; };
	res.setHeader = (k, v) => { res.headers[k] = v; };
	return res;
}
const req = (x = {}) => ({ userId: 7, headers: {}, query: {}, params: {}, body: {}, ...x });
const esperarFila = () => new Promise((ok) => setTimeout(ok, 30));

const resultadoOk = (extra = {}) => ({
	bloqueios: [], avisos: [{ registro: 'C170', grupo: 'Itens das notas', mensagem: 'Produto sem NCM no cadastro.', quantidade: 1, exemplos: [] }],
	resultado: {
		texto: '|0000|020|0|01092026|30092026|Empresa Ação|11222333000181||PR|||||A|1|\r\n|9999|2|\r\n', qtdLinhas: 2, totais: { '0000': 1, 9999: 1 },
		registros: [{ REG: '0000', CNPJ: '11222333000181' }], resumo: { C100: 0 },
		apuracao: { icms: { transportar: 42.5 }, st: { SP: { transportar: 3 } }, difal: {}, ipi: null }, ...extra,
	},
});

beforeEach(() => {
	tabela = [];
	proximo = 1;
	principal.query.mockReset();
	principal.query.mockImplementation(consulta);
	principal.transaction.mockReset();
	principal.transaction.mockImplementation(async (f) => f({}));
	helper.verificarPermissao.mockReset();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.permitidas.mockReset();
	filiais.permitidas.mockResolvedValue(null);
	filiais.liberada.mockReset();
	filiais.liberada.mockResolvedValue(true);
	filiais.condicao.mockReset();
	filiais.condicao.mockResolvedValue('');
	auditoria.registrar.mockClear();
	notificacao.criar.mockClear();
	jest.restoreAllMocks();
});
afterAll(() => fs.rmSync(PASTA, { recursive: true, force: true }));

describe('gerar', () => {
	test('202 com o id; P -> C com o arquivo em disco (Latin-1), SHA-256, totais e saldos; sino e auditoria', async () => {
		const spy = jest.spyOn(validacao, 'validar').mockResolvedValue(resultadoOk());
		const res = resposta();
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 9, opcoes: { perfil: 'A', inventario: '3', lixo: 'x', apuracaoIpi: 'S' } } }), res);
		expect(res.statusCode).toBe(202);
		expect(res.body.id).toBe(1);
		expect(tabela[0].SITUACAO).toBe('P');
		expect(JSON.parse(tabela[0].OPCOES)).toEqual({ perfil: 'A', inventario: 3, apuracaoIpi: true });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'sped_geracao', acao: 'I', registroId: 1 }));
		await esperarFila();
		expect(spy).toHaveBeenCalledWith(expect.objectContaining({ filial: 1, ano: 2026, mes: 9, opcoes: expect.objectContaining({ finalidade: '0', inventario: 3 }) }));
		const g = tabela[0];
		expect(g.SITUACAO).toBe('C');
		expect(g.ARQUIVO).toBe(path.join('demo', '1', 'SPED_FISCAL_11222333000181_202609_ORIGINAL_1.txt'));
		const conteudo = fs.readFileSync(path.join(PASTA, g.ARQUIVO));
		expect(conteudo.includes(Buffer.from('Ação', 'latin1'))).toBe(true);
		expect(g.SHA256).toBe(geracao.sha256(conteudo));
		expect(g.TAMANHO_ARQUIVO).toBe(conteudo.length);
		expect(JSON.parse(g.TOTAIS).saldos).toEqual({ icms: 42.5, st: { SP: 3 }, difal: {}, fcp: {}, ipi: 0 });
		expect(notificacao.criar).toHaveBeenCalledWith(7, expect.objectContaining({ situacao: 'C', link: 'accounting/sped_fiscal', registroId: 1 }));

		// download
		const d = resposta();
		await sped.arquivo(req({ params: { id: '1' } }), d);
		expect(d.headers['Content-Type']).toMatch(/ISO-8859-1/);
		expect(d.headers['X-Sha256']).toBe(g.SHA256);
		expect(Buffer.compare(d.body, conteudo)).toBe(0);
	});

	test('com bloqueios a geração termina em E com a lista e avisa no sino', async () => {
		jest.spyOn(validacao, 'validar').mockResolvedValue({ bloqueios: [{ grupo: 'Espelho fiscal', mensagem: 'Período não sincronizado.', quantidade: 1, exemplos: [] }], avisos: [], resultado: {} });
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 9 } }), resposta());
		await esperarFila();
		expect(tabela[0].SITUACAO).toBe('E');
		expect(JSON.parse(tabela[0].MENSAGEM_ERRO).bloqueios).toHaveLength(1);
		expect(notificacao.criar).toHaveBeenCalledWith(7, expect.objectContaining({ situacao: 'E' }));
		const s = resposta();
		await sped.show(req({ params: { id: '1' } }), s);
		expect(s.body.erro.bloqueios[0].mensagem).toBe('Período não sincronizado.');
		const d = resposta();
		await sped.arquivo(req({ params: { id: '1' } }), d);
		expect(d.statusCode).toBe(409);
	});

	test('uma geração por período (409); P parada há mais de 2 horas vira E', async () => {
		tabela.push({ ID: 50, FILIAL: 1, ANO: 2026, MES: 9, FINALIDADE: '0', SITUACAO: 'P', DATA_INICIO: agoraMenos(0.1) });
		jest.spyOn(validacao, 'validar').mockResolvedValue(resultadoOk());
		const r1 = resposta();
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 9 } }), r1);
		expect(r1.statusCode).toBe(409);
		expect(r1.body.message).toMatch(/em andamento/);
		tabela[0].DATA_INICIO = agoraMenos(3);
		const r2 = resposta();
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 9 } }), r2);
		expect(r2.statusCode).toBe(202);
		expect(tabela.find((l) => l.ID === 50).SITUACAO).toBe('E');
		await esperarFila();
	});

	test('substituto só com original concluída; transmitida bloqueia nova original; marcar transmitida só da concluída', async () => {
		jest.spyOn(validacao, 'validar').mockResolvedValue(resultadoOk());
		const s1 = resposta();
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 9, finalidade: '1' } }), s1);
		expect(s1.statusCode).toBe(409);
		expect(s1.body.message).toMatch(/original concluída/);
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 9 } }), resposta());
		await esperarFila();
		const t0 = resposta();
		await sped.transmitida(req({ params: { id: '1' }, body: { data: '2026-10-20', recibo: 'ABC123' } }), t0);
		expect(t0.statusCode).toBe(200);
		expect(tabela[0]).toMatchObject({ SITUACAO: 'T', DATA_TRANSMISSAO: '2026-10-20 00:00:00', RECIBO: 'ABC123' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', registroId: 1 }));
		const t1 = resposta();
		await sped.transmitida(req({ params: { id: '1' }, body: {} }), t1);
		expect(t1.statusCode).toBe(409);
		const o2 = resposta();
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 9 } }), o2);
		expect(o2.statusCode).toBe(409);
		expect(o2.body.message).toMatch(/já foi transmitido/);
		const s2 = resposta();
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 9, finalidade: '1' } }), s2);
		expect(s2.statusCode).toBe(202);
		expect(s2.body.id_original).toBe(1);
		await esperarFila();
		expect(tabela[1]).toMatchObject({ FINALIDADE: '1', ID_GERACAO_ORIGINAL: 1, SITUACAO: 'C' });
		expect(tabela[1].NOME_ARQUIVO).toMatch(/_SUBSTITUTO_2\.txt$/);
		expect(tabela).toHaveLength(2); // nada apagado
	});

	test('saldo credor anterior vem da geração do mês anterior quando a opção não traz', async () => {
		tabela.push({ ID: 9, FILIAL: 1, ANO: 2026, MES: 8, FINALIDADE: '0', SITUACAO: 'C', TOTAIS: JSON.stringify({ saldos: { icms: 42.5, st: { SP: 3 }, difal: {}, fcp: {}, ipi: 0 } }) });
		proximo = 10;
		const spy = jest.spyOn(validacao, 'validar').mockResolvedValue(resultadoOk());
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 9 } }), resposta());
		await esperarFila();
		expect(spy.mock.calls[0][0].opcoes).toMatchObject({ saldoCredorAnterior: 42.5, saldosAnteriores: { st: { SP: 3 } } });
		expect(JSON.parse(tabela[1].TOTAIS).saldosDaGeracao).toBe(9);
	});
});

describe('permissão e empresas liberadas', () => {
	test('403 sem a 383.01 com o caminho', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		for (const f of ['gerar', 'validar', 'index', 'opcoes']) {
			const r = resposta();
			await sped[f](req({ body: { filial: 1, ano: 2026, mes: 9 } }), r);
			expect(r.statusCode).toBe(403);
			expect(r.body.permissao).toBe('383.01');
			expect(r.body.message).toMatch(/383 - Sped Fiscal e Sped Pis\/Cofins/);
		}
		expect(tabela).toHaveLength(0);
	});

	test('empresa não liberada: 404 ao gerar e ao abrir; listagem só das liberadas', async () => {
		tabela.push({ ID: 1, FILIAL: 1, ANO: 2026, MES: 9, FINALIDADE: '0', SITUACAO: 'C' }, { ID: 2, FILIAL: 2, ANO: 2026, MES: 9, FINALIDADE: '0', SITUACAO: 'C' });
		proximo = 3;
		filiais.permitidas.mockResolvedValue([1]);
		filiais.liberada.mockImplementation(async (r, f) => Number(f) === 1);
		filiais.condicao.mockResolvedValue(' AND G.FILIAL IN (1)');
		const g = resposta();
		await sped.gerar(req({ body: { filial: 2, ano: 2026, mes: 9 } }), g);
		expect(g.statusCode).toBe(404);
		const s = resposta();
		await sped.show(req({ params: { id: '2' } }), s);
		expect(s.statusCode).toBe(404);
		const l = resposta();
		await sped.index(req({ query: {} }), l);
		expect(l.body.data.map((x) => x.id)).toEqual([1]);
		expect(l.body.total).toBe(1);
		const l2 = resposta();
		await sped.index(req({ query: { filial: '2' } }), l2);
		expect(l2.body).toEqual({ total: 0, data: [] });
	});

	test('marcar como transmitida exige a 383.03 (além da 383.01)', async () => {
		tabela.push({ ID: 1, FILIAL: 1, ANO: 2026, MES: 9, FINALIDADE: '0', SITUACAO: 'C' });
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '383.03');
		const r = resposta();
		await sped.transmitida(req({ params: { id: '1' }, body: { data: '2026-10-20' } }), r);
		expect(r.statusCode).toBe(403);
		expect(r.body.permissao).toBe('383.03');
		expect(r.body.message).toMatch(/Marcar "Marcar como transmitida" \(383\.03\)/);
		expect(tabela[0].SITUACAO).toBe('C');
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('listagem: somente_total, filtro avançado inválido 422 e filtros catalogados', async () => {
		tabela.push({ ID: 1, FILIAL: 1, ANO: 2026, MES: 9, FINALIDADE: '0', SITUACAO: 'C' }, { ID: 2, FILIAL: 1, ANO: 2026, MES: 10, FINALIDADE: '0', SITUACAO: 'T' });
		const t = resposta();
		await sped.index(req({ query: { somente_total: '1', situacao: 'T' } }), t);
		expect(t.body).toEqual({ total: 1 });
		const a = resposta();
		await sped.index(req({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 'x' }] }) } }), a);
		expect(a.statusCode).toBe(422);
		const f = resposta();
		await sped.filtros(req(), f);
		expect(f.body.campos.map((c) => c.campo)).toEqual(expect.arrayContaining(['situacao', 'finalidade', 'ano', 'mes']));
	});

	test('período inválido responde 422', async () => {
		const r = resposta();
		await sped.gerar(req({ body: { filial: 1, ano: 2026, mes: 13 } }), r);
		expect(r.statusCode).toBe(422);
	});
});

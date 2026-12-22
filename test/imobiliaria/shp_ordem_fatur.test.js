/*
 * Shopping > Ordens de faturamento, sem banco: obrigatórios, repetida com confirmação, alteração que apaga a prévia, exclusão
 * tudo ou nada, prévia obrigatória e atual para faturar, estorno barrado, extra individual, empresa não liberada e permissões.
 * Rodar: npx jest test/imobiliaria/shp_ordem_fatur
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn(async (fn) => fn({ id: 'tx' })) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', chave: () => 'dp', config: () => '0' }));
const mockPermissoes = new Set();
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => (/^h\d+$/.test(String(v)) ? Number(String(v).slice(1)) : v),
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));
jest.mock('../../services/financeiro/nota_nucleo', () => ({ numeroDaSerie: jest.fn(async () => ({ numero: 501 })), ErroNumeracao: class extends Error {} }));
jest.mock('../../services/financeiro/cobranca_bancaria/exclusao', () => ({ registrados: jest.fn(async () => []) }));
jest.mock('../../services/imobiliaria/ordem_repasse_prenota', () => ({ cabecalhoPreNota: () => ({}) }));
jest.mock('../../services/fiscal/tributacao/regras/cfop', () => ({ buscar: jest.fn(async () => ({ cfopFormatado: '5.933' })) }));
jest.mock('../../services/imobiliaria/ordem_repasse_acoes', () => ({
	seriesDaTransacao: jest.fn(async () => [{ codigo: 3, nome: 'SH', num_auto: '0' }]), caixaAberto: jest.fn(async () => 0), apagarNotas: jest.fn(async () => {}),
}));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { registrados } = require('../../services/financeiro/cobranca_bancaria/exclusao');
const controller = require('../../controllers/imobiliaria/shp_ordem_fatur');
const filtros = require('../../controllers/imobiliaria/shp_ordem_fatur_filtros');
const { compilar } = require('../../utils/filtro_avancado');

let regras;
let gravados;
let consultas;
let ordem;
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const grav = (padrao) => gravados.filter((g) => padrao.test(g.sql));

beforeEach(() => {
	gravados = [];
	consultas = [];
	mockPermissoes.clear();
	['02', '03', '04', '05', '06', '07', '08'].forEach((p) => mockPermissoes.add(`707.${p}`));
	jest.clearAllMocks();
	ordem = {
		codigo: 9, descricao: 'Condomínio 01/2027', data_fatur: '2026-12-22', vencimento: '2027-01-10', servico: 'C', valor: '1000.00', total_calculado: '1000.00', total_extras: '0.00', filial: 1, empresa_nome: 'Demo',
		transacao: 95, transacao_nome: 'Cobrança', serie: 3, serie_nome: 'SH', plano_financeiro: 4, plano_nome: 'Condomínio', definitivo: 'N', situacao: 'P',
	};
	const linha = { id: 1, box: 25, box_nome: 'A-01', locacao: 2, locatario: 60, socio: 0, cliente: 60, quota: '100', calculado: '1000.00', extra: '0.00', cfop: '5.933', agrupar: 'N', cliente_nome: 'Loja' };
	regras = [
		[/^SELECT O\.CODIGO codigo/, () => [{ ...ordem }]],
		[/FROM empresas WHERE FILIAL = :f$/, [{ ativo: 'S' }]],
		[/REC_PADRAO/, [{ FILIAL: 1, REC_PADRAO: 7, REGIME_TRIBUT: 'S', ISSQN: 0 }]],
		[/^SELECT CODIGO, TRIM\(NOME\) NOME, COALESCE\(CENTRO_CUSTO/, [{ CODIGO: 95, NOME: 'Cobrança', CENTRO_CUSTO: 4, GERA_FINANCEIRO: 'S' }]],
		[/^SELECT GERA_FINANCEIRO/, [{ GERA_FINANCEIRO: 'S', TRIBUT: 'N', DEPART: 0 }]],
		[/tip_rece/, [{ ACRESCIMO: 0 }]],
		[/FROM series WHERE/, [{ NOME: 'SH' }]],
		[/FROM plano_financeiro WHERE CODIGO IN/, (r) => r.lista.filter((c) => c === 4).map((codigo) => ({ codigo, nome: 'Condomínio' }))],
		[/COALESCE\(INSS/, [{ INSS: 0, IRRF: 0 }]],
		[/SERV_CONDOMINIO/, [{ C: 30, P: 0 }]],
		[/cad_serv WHERE CODIGO IN/, [{ codigo: 30, nome: 'Condomínio', CODIGO: 30, APLICACAO: 'Condomínio' }]],
		[/^SELECT ID_BOX box/, [{ box: 25, nome: 'A-01', coeficiente: '1' }]],
		[/^SELECT a\.box/, [{ box: 25, codigo: 2, locatario: 60, agrupar: 'N', cliente: 60 }]],
		[/^SELECT P\.ID_PREVIA/, [linha]],
		[/^SELECT M\.ID_CODIGO_IMOVEL/, [{ box: 25, cliente: 60, servico: 30, servico_nome: 'Condomínio', valor: '1000.00', cfop: '5.933' }]],
		[/cad_clie WHERE CODIGO IN/, [{ CODIGO: 60, NOME: 'Loja', FIS_JUR: 'J' }]],
	];
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.replace(/`/g, '').replace(/\s+/g, ' ').trim();
		const repl = opcoes.replacements || {};
		if (/^(INSERT|UPDATE|DELETE)/.test(s)) { gravados.push({ sql: s, repl }); return [/^INSERT/.test(s) ? 100 + gravados.length : { affectedRows: 1 }, 1]; }
		consultas.push({ sql: s, repl });
		const regra = regras.find(([p]) => p.test(s));
		return regra ? (typeof regra[1] === 'function' ? regra[1](repl) : regra[1]) : [];
	});
});

async function chamar(acao, { id = '9', body = {}, query = {} } = {}) {
	const res = { statusCode: 200 };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	await controller[acao]({ userId: 5, params: { id }, body, query }, res);
	return res;
}
const corpo = (extra = {}) => ({ descricao: 'Condomínio 01/2027', filial: 1, servico: 'C', data_fatur: '2026-12-22', vencimento: '2027-01-10', valor: 1000, transacao: 95, serie: 3, plano_financeiro: 4, ...extra });

describe('cadastro', () => {
	test('lista todos os obrigatórios de uma vez e não grava', async () => {
		const r = await chamar('create');
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['Informe a empresa.', 'Escolha o tipo: condomínio ou publicidade.', 'Informe a data do faturamento.', 'Informe o vencimento.', 'Informe o valor da ordem (maior que zero).',
			'Informe a transação.', 'Informe a série.', 'Informe o plano financeiro.']);
		expect(gravados).toHaveLength(0);
	});

	test('transação, série e plano que não servem, serviço sem parâmetro e vencimento antes da data', async () => {
		const r = await chamar('create', { body: corpo({ servico: 'P', vencimento: '2026-12-01', serie: 8, plano_financeiro: 5 }) });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toHaveLength(4);
		expect(r.corpo.erros.join(' ')).toMatch(/da publicidade em Parâmetros.*antes da data.*série 8.*plano financeiro 5/);
	});

	test('empresa não liberada é recusada', async () => {
		filiais.permitidas.mockResolvedValueOnce([2]);
		const r = await chamar('create', { body: corpo() });
		expect(r.corpo.erros).toEqual(['A empresa 1 não está liberada para você.']);
	});

	test('mesma empresa, tipo e vencimento: pede confirmação; confirmada, grava com auditoria', async () => {
		quando(/^SELECT CODIGO codigo, TRIM\(DESCRICAO\)/, [{ codigo: 7, descricao: 'Outra' }]);
		const r = await chamar('create', { body: corpo() });
		expect([r.statusCode, r.corpo.confirmar]).toEqual([409, true]);
		expect(r.corpo.message).toMatch(/10\/01\/2027: Ordem 7 - Outra/);
		expect(gravados).toHaveLength(0);
		expect((await chamar('create', { body: corpo({ confirmar: 'S' }) })).statusCode).toBe(201);
		expect(grav(/^INSERT INTO shp_ordens_fatur/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'shp_ordens_fatur', acao: 'I' }));
	});

	test('alterar apaga a prévia e solta os extras; sem mudança, a prévia fica', async () => {
		let r = await chamar('update', { body: corpo() });
		expect([r.statusCode, r.corpo.previa_apagada, gravados.length]).toEqual([200, 'N', 0]);
		r = await chamar('update', { body: corpo({ valor: 1200 }) });
		expect(r.corpo.previa_apagada).toBe('S');
		expect(grav(/^UPDATE shp_extras SET ID_ORDEMFATUR = 0/)).toHaveLength(1);
		expect(grav(/^DELETE FROM shp_previa_/)).toHaveLength(3);
	});

	test('faturada não é alterada, nem tem a prévia refeita', async () => {
		ordem.definitivo = 'S';
		expect((await chamar('update', { body: corpo() })).statusCode).toBe(409);
		expect((await chamar('gerarPrevia')).statusCode).toBe(409);
		expect(gravados).toHaveLength(0);
	});

	test('exclusão é tudo ou nada', async () => {
		quando(/^SELECT O\.CODIGO codigo/, (r) => [{ ...ordem, codigo: r.codigo, definitivo: r.codigo === 10 ? 'S' : 'N' }]);
		const r = await chamar('delete', { id: '9,10' });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.bloqueados.map((b) => b.codigo)).toEqual([10]);
		expect(gravados).toHaveLength(0);
		expect((await chamar('delete', { id: '9' })).statusCode).toBe(200);
		expect(grav(/^DELETE FROM shp_ordens_fatur/)).toHaveLength(1);
	});

	test('ordem de empresa não liberada não existe para o usuário', async () => {
		filiais.condicao.mockResolvedValueOnce(' AND O.FILIAL IN (2)');
		quando(/^SELECT O\.CODIGO codigo.*FILIAL IN \(2\)/, []);
		expect((await chamar('read')).statusCode).toBe(404);
	});
});

describe('prévia e definitivo', () => {
	test('gera a prévia por box, com os serviços', async () => {
		const r = await chamar('gerarPrevia');
		expect(r.statusCode).toBe(200);
		expect(r.corpo).toMatchObject({ gerada: 'S', desatualizada: 'N', pendencias: [], totais: { total: 1000, notas: 1, boxes: 1 } });
		expect(grav(/^INSERT INTO shp_previa_fatur/)[0].repl[0]).toHaveLength(1);
		expect(grav(/^INSERT INTO shp_previa_mvto_servicos/)).toHaveLength(1);
	});

	test('sem prévia não fatura', async () => {
		quando(/^SELECT P\.ID_PREVIA/, []);
		const r = await chamar('faturar');
		expect([r.statusCode, gravados.length]).toEqual([422, 0]);
		expect(r.corpo.message).toMatch(/Gere a prévia/);
	});

	test('coeficiente mudou depois da prévia: a tela avisa e o definitivo é barrado', async () => {
		quando(/^SELECT ID_BOX box/, [{ box: 25, nome: 'A-01', coeficiente: '0.9' }]);
		expect((await chamar('previa')).corpo.desatualizada).toBe('S');
		const r = await chamar('faturar');
		expect([r.statusCode, r.corpo.desatualizada, gravados.length]).toEqual([409, true, 0]);
	});

	test('empresa sem tipo de recebimento padrão: nada é gravado e a mensagem diz onde informar', async () => {
		quando(/tip_rece/, []);
		const r = await chamar('faturar');
		expect([r.statusCode, gravados.length]).toEqual([422, 0]);
		expect(r.corpo.message).toMatch(/Parâmetros da empresa/);
	});

	test('fatura: nota, item, título, vínculos e situação', async () => {
		const r = await chamar('faturar');
		expect(r.statusCode).toBe(200);
		expect(r.corpo.message).toBe('Ordem 9 faturada: 1 nota (501) e 1 título.');
		['cad_nf', 'mvto_servicos', 'dp_financeiro.ct_receb', 'vend_nf', 'shp_fatur_ordem', 'shp_fatur_box', 'shp_box_ct_receb', 'shp_previa_finalizado'].forEach((t) => {
			expect(gravados.filter((g) => g.sql.startsWith(`INSERT INTO ${t} `))).toHaveLength(1);
		});
		expect(grav(/ct_receb \(FILIAL/)[0].repl).toMatchObject({ documento: 'SH-000000501/01-01', valor: 1000, vencimento: '2027-01-10', recebimento: 7 });
		expect(grav(/DEFINITIVO = 'S'/)).toHaveLength(1);
	});
});

describe('estorno', () => {
	beforeEach(() => {
		ordem.definitivo = 'S';
		quando(/^SELECT DISTINCT n\.CODIGO codigo/, [{ codigo: 800, numero: 501 }]);
		quando(/^SELECT CODIGO codigo FROM dp_financeiro\.ct_receb/, [{ codigo: 900 }]);
	});
	const titulo = (extra = {}) => quando(/^SELECT CODIGO codigo, TRIM\(DOCUMENTO\)/, [{ codigo: 900, documento: 'SH-501', pago: '0', baixado: 'N', destino: 0, remessa: 'N', desconto: 0, ...extra }]);

	test.each([
		['recebido', { pago: '10' }, /já recebido/], ['agrupado', { destino: 5 }, /agrupado/], ['descontado', { desconto: 2 }, /descontado/], ['em remessa', { remessa: 'S' }, /em remessa/],
	])('título %s barra e nada é apagado', async (nome, extra, mensagem) => {
		titulo(extra);
		const r = await chamar('estornar');
		expect([r.statusCode, gravados.length]).toEqual([409, 0]);
		expect(r.corpo.message).toMatch(mensagem);
	});

	test('boleto registrado e nota transmitida aparecem juntos na mensagem', async () => {
		titulo();
		registrados.mockResolvedValueOnce([{ codigo: 900 }]);
		quando(/CHAVE_NFE/, [{ numero: 501 }]);
		const r = await chamar('estornar');
		expect(r.corpo.erros).toEqual(['Nota 501: já transmitida.', 'Título SH-501: com boleto registrado no banco.']);
	});

	test('livre: apaga títulos, vínculos e prévia e solta os extras', async () => {
		titulo();
		const r = await chamar('estornar');
		expect(r.corpo.message).toMatch(/1 nota apagada e 1 título apagado/);
		expect(grav(/^DELETE FROM dp_financeiro\.ct_receb/)).toHaveLength(1);
		expect(grav(/^UPDATE shp_extras SET ID_FATUR = 0, ID_ORDEMFATUR = 0/)).toHaveLength(1);
		expect(grav(/DEFINITIVO = 'N'/)).toHaveLength(1);
	});
});

describe('extra individual', () => {
	const extra = (id, dados = {}) => ({ id, box: 25, filial: 1, servico: 30, valor: '100.00', deb_cre: 'D', parcela: 1, tipo: 'M', tipo_imovel: 'B', vencimento: '2027-01-10', observacao: '', nota: 0, ordem: 0, ...dados });
	const nota = { transacao: 95, serie: 3, plano_financeiro: 4, vencimento: '2099-01-10' };
	const comExtras = (...lista) => quando(/FROM shp_extras X WHERE X\.ID IN/, lista);

	test('débito menos crédito numa nota só, com auditoria de cada extra', async () => {
		comExtras(extra(1), extra(2, { valor: '30.00', deb_cre: 'C' }));
		const r = await chamar('faturarExtras', { body: { ...nota, extras: [1, 2] } });
		expect(r.statusCode).toBe(201);
		expect(r.corpo.total).toBe(70);
		expect(auditoria.registrarLote.mock.calls[0][1]).toHaveLength(2);
	});

	test('recusa crédito que cobre tudo, boxes diferentes, extra de ordem e extra já faturado', async () => {
		comExtras(extra(1, { deb_cre: 'C' }));
		expect((await chamar('faturarExtras', { body: { ...nota, extras: [1] } })).corpo.message).toMatch(/cobrem a cobrança inteira/);
		comExtras(extra(1), extra(2, { box: 26 }));
		expect((await chamar('faturarExtras', { body: { ...nota, extras: [1, 2] } })).corpo.message).toMatch(/mesmo box/);
		comExtras(extra(1, { tipo: 'C' }));
		expect((await chamar('faturarExtras', { body: { ...nota, extras: [1] } })).corpo.message).toMatch(/não é individual/);
		comExtras(extra(1, { nota: 5 }));
		expect((await chamar('faturarExtras', { body: { ...nota, extras: [1] } })).statusCode).toBe(409);
		expect(gravados).toHaveLength(0);
	});
});

describe('permissões e filtros', () => {
	test.each([['create', '707.02'], ['update', '707.03'], ['delete', '707.04'], ['relatorio', '707.05'], ['gerarPrevia', '707.06'], ['faturar', '707.07'], ['estornar', '707.08'], ['faturarExtras', '707.07'], ['estornarExtra', '707.08']])('%s exige a %s', async (acao, codigo) => {
		mockPermissoes.delete(codigo);
		const r = await chamar(acao, { body: corpo() });
		expect([r.statusCode, r.corpo.permissao]).toEqual([403, codigo]);
		expect(r.corpo.message).toMatch(/707 - Ordem de Faturamento/);
		expect(gravados).toHaveLength(0);
	});

	test('a busca fica entre parênteses e não fura as empresas liberadas; totais do filtro inteiro', async () => {
		filiais.condicao.mockResolvedValueOnce(' AND O.FILIAL IN (2)');
		quando(/^SELECT COUNT\(\*\) total/, [{ total: 3, valor: '10.10', extras: '1', cobrado: '11.10' }]);
		const r = await chamar('index', { query: { texto: '9', somente_total: '1' } });
		expect(r.corpo).toEqual({ total: 3, totais: { valor: 10.1, extras: 1, cobrado: 11.1 } });
		expect(consultas[0].sql).toMatch(/FILIAL IN \(2\) AND \(O\.DESCRICAO LIKE :texto.*O\.CODIGO = :numeroBusca\)/);
	});

	test('filtros prontos são válidos', async () => {
		const res = { json(c) { this.corpo = c; } };
		quando(/FROM empresas/, []);
		await filtros.catalogo({ userId: 5 }, res);
		expect(res.corpo.atalhos.length).toBeGreaterThan(0);
		res.corpo.atalhos.forEach((a) => expect(compilar(a.definicao, filtros.campos(), { permitido: () => true }).sql).toBeTruthy());
	});
});

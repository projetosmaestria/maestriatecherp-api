/*
 * Testes da Consulta recibos do proprietário (services/imobiliaria/recibo_proprietario.js), sem banco: condição base
 * (ligação com pré-nota e movimento definitivo da mesma ordem), situação emitidos/não emitidos com a data nula e a
 * 0000-00-00, e-mail enviado, busca, empresas liberadas, filtro avançado inválido, recibos em lote por pares
 * ordem + proprietário, emissão só de ordem faturada e só dos títulos escolhidos, e o e-mail pelo título do registro.
 * Rodar: npx jest test/imobiliaria/recibo_proprietario
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0' }));
jest.mock('../../services/imobiliaria/ordem_repasse_relatorios', () => ({
	recibo: jest.fn(),
	emailRecibo: jest.fn(),
	referenciaPadrao: (o) => `Ref.Crédito de Aluguel - Repasse Mes ${o.descricao}`,
}));

const principal = require('../../databases/sq_principal');
const relatorios = require('../../services/imobiliaria/ordem_repasse_relatorios');
const recibos = require('../../services/imobiliaria/recibo_proprietario');

const { condicao } = recibos._interno;

/** Respostas do banco: a primeira regra cujo padrão casa com o SQL. */
let regras = [];
let executados = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	executados = [];
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		if (/^\s*UPDATE/i.test(sql)) { executados.push({ sql, repl: opcoes.replacements || {} }); return [[], 1]; }
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = regra[1];
		return typeof resposta === 'function' ? resposta(opcoes.replacements || {}, sql) : resposta;
	});
});

const LINHA = (id, ordem, proprietario, extras = {}) => ({
	id, ordem, prenota: id * 10, titulo: id * 100, documento: `REP${id}`, valor: 100, valor_pago: 0, vencimento: '2026-11-10', data_pagamento: null,
	filial: 1, empresa_nome: 'Matriz', proprietario, proprietario_razao: `Proprietário ${proprietario}`, proprietario_fantasia: '', proprietario_documento: '',
	fis_jur: 'J', proprietario_email: 'p@exemplo.com.br', ordem_descricao: 'NOVEMBRO/2026', ordem_situacao: 'F', data_refer_fatur: '2026-11-30',
	mes_referencia: '11/2026', data_emissao_recibo: null, usuario_emissor: 0, usuario_emissor_nome: '', data_envio_email: null, ...extras,
});
/** Linhas devolvidas pela leitura por ids (lerVarios), filtradas pelos ids do SQL. */
const prepararLinhas = (linhas) => quando(/FROM contrato_adm_ct_pagar A\s+JOIN/, (r, sql) => {
	const m = /A\.ID_LIGACAO IN \(([\d,]+)\)/.exec(sql);
	const ids = m ? m[1].split(',').map(Number) : linhas.map((l) => l.id);
	return linhas.filter((l) => ids.includes(l.id));
});

describe('condição da listagem', () => {
	test('base: pré-nota > 0 e movimento definitivo RA/RE/RF/RR da mesma ordem e da mesma pré-nota', () => {
		const { sql } = condicao({});
		expect(sql).toMatch(/A\.LIG_ID_PRENOTA > 0/);
		expect(sql).toMatch(/M\.LIG_ID_PRENOTA = A\.LIG_ID_PRENOTA\s+AND M\.LIG_ID_ORDEM_ADM = A\.LIG_ID_ORDEM_ADM AND M\.DEFINITIVO = 'S' AND M\.TIPO_LANCAMENTO IN \('RA', 'RE', 'RF', 'RR'\)/);
		// Um título aparece uma vez por ordem
		expect(sql).toMatch(/A2\.ID_LIGACAO < A\.ID_LIGACAO/);
	});

	test('não emitidos inclui a data nula e a 0000-00-00; emitidos só datas depois de 1900', () => {
		expect(condicao({ situacao: 'nao_emitidos' }).sql).toContain("(A.DATA_EMISSAO_RECIBO IS NULL OR A.DATA_EMISSAO_RECIBO <= '1900-01-01')");
		expect(condicao({ situacao: 'emitidos' }).sql).toContain("(A.DATA_EMISSAO_RECIBO IS NOT NULL AND A.DATA_EMISSAO_RECIBO > '1900-01-01')");
		expect(condicao({ situacao: 'qualquer' }).sql).not.toContain('DATA_EMISSAO_RECIBO');
	});

	test('e-mail enviado ou não', () => {
		expect(condicao({ email: 'S' }).sql).toContain("(A.DATA_ENVIO_EMAIL IS NOT NULL AND A.DATA_ENVIO_EMAIL > '1900-01-01')");
		expect(condicao({ email: 'N' }).sql).toContain("(A.DATA_ENVIO_EMAIL IS NULL OR A.DATA_ENVIO_EMAIL <= '1900-01-01')");
	});

	test('empresas liberadas pela empresa do título, proprietário, empresa e mês de referência', () => {
		const { sql, repl } = condicao({ proprietario: '7', filial: '2', referencia_inicio: '2026-10-01', referencia_fim: '2026-11-30' }, { filtroFilial: ' AND P.FILIAL IN (1,2)' });
		expect(sql).toContain('P.FILIAL IN (1,2)');
		expect(sql).not.toMatch(/AND\s+AND/);
		expect(sql).toContain('PN.LIG_ID_PROPRIETARIO = :proprietario');
		expect(repl).toMatchObject({ proprietario: 7, filial: 2, refInicio: '2026-10-01', refFim: '2026-11-30' });
	});

	test('busca: número procura a ordem e o título; CPF/CNPJ com ou sem pontuação; aspas não quebram', () => {
		const numero = condicao({ texto: '4015' });
		expect(numero.sql).toContain('A.LIG_ID_ORDEM_ADM = :numero');
		expect(numero.repl.numero).toBe(4015);
		const doc = condicao({ texto: '81.241.937/0001-50' });
		expect(doc.repl.digitos).toBe('%81241937000150%');
		const aspas = condicao({ texto: 'D"Avila' });
		expect(aspas.repl.texto).toBe('%D"Avila%');
		expect(aspas.sql).not.toContain('Avila');
	});

	test('filtro avançado inválido responde "invalido"', () => {
		expect(() => condicao({ avancado: '{"op":"E","itens":[{"campo":"nao_existe","operador":"igual","valor":"1"}]}' }))
			.toThrow(expect.objectContaining({ tipo: 'invalido' }));
		const ok = condicao({ avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'email_enviado', operador: 'nao' }] }) });
		expect(ok.sql).toMatch(/IF\(\(A\.DATA_ENVIO_EMAIL IS NOT NULL/);
	});
});

describe('listagem', () => {
	test('somente_total devolve a contagem e a soma sem buscar as linhas', async () => {
		quando(/SELECT COUNT\(\*\) total, SUM\(P\.VALOR\) valor/, [{ total: 3, valor: 300.456 }]);
		const r = await recibos.listar({ somente_total: '1' });
		expect(r).toEqual({ total: 3, totais: { valor: 300.46 } });
		expect(principal.query).toHaveBeenCalledTimes(1);
	});

	test('linhas normalizadas: selos de emitido e enviado, título pago e e-mail válido', async () => {
		quando(/SELECT COUNT/, [{ total: 1, valor: 100 }]);
		prepararLinhas([LINHA(1, 60, 9, { data_emissao_recibo: '2026-11-20', data_pagamento: '2026-11-21', proprietario_email: 'sem-email', proprietario_razao: '...' })]);
		const { data: [l] } = await recibos.listar({});
		expect(l).toMatchObject({ emitido: 'S', email_enviado: 'N', pago: 'S', email_valido: false, faturada: 'S', proprietario_nome: 'Fornecedor 9' });
	});
});

describe('recibos em lote', () => {
	test('data do pagamento obrigatória e limite por vez', async () => {
		await expect(recibos.recibos('1', '', {})).rejects.toMatchObject({ tipo: 'invalido', message: 'Você deve digitar uma data para pagamento.' });
		const muitos = Array.from({ length: 101 }, (_, i) => i + 1).join(',');
		await expect(recibos.recibos(muitos, '', { data_pagamento: '2026-11-25' })).rejects.toMatchObject({ message: 'Selecione até 100 recibos por vez.' });
	});

	test('um recibo por par ordem + proprietário, agrupados por ordem (sem cruzar ordens com proprietários)', async () => {
		// Ordem 60: proprietários 9 e 7; ordem 61: proprietário 9 (o 7 não foi escolhido na 61)
		prepararLinhas([LINHA(1, 60, 9), LINHA(2, 60, 7), LINHA(3, 61, 9), LINHA(4, 60, 9, { titulo: 999 })]);
		relatorios.recibo.mockImplementation(async (id, filtro, q) => ({
			ordem: { numero: Number(id), descricao: `Ordem ${id}` }, empresa: {}, parametros: { data_pagamento: q.data_pagamento },
			recibos: [{ proprietario: { codigo: q.proprietario } }],
		}));
		const r = await recibos.recibos('1,2,3,4', ' AND P.FILIAL IN (1)', { data_pagamento: '2026-11-25' });
		expect(relatorios.recibo.mock.calls.map(([id, , q]) => [Number(id), q.proprietario])).toEqual([[60, 9], [60, 7], [61, 9]]);
		expect(relatorios.recibo.mock.calls[0][2]).toEqual({ data_pagamento: '2026-11-25', proprietario: 9 });
		expect(r.documentos.map((d) => [d.ordem.numero, d.recibos.map((x) => x.proprietario.codigo)])).toEqual([[60, [9, 7]], [61, [9]]]);
		expect(r.documentos[0].recibos[0].ids).toEqual([1, 4]);
		expect(r.qtd_recibos).toBe(3);
	});

	test('par sem movimento vai para sem_recibo; data de faturamento e referência informadas valem para todos', async () => {
		prepararLinhas([LINHA(1, 60, 9)]);
		relatorios.recibo.mockResolvedValue({ ordem: { numero: 60 }, recibos: [] });
		const r = await recibos.recibos('1', '', { data_pagamento: '2026-11-25', data_faturamento: '2026-11-30', referencia: 'Texto' });
		expect(relatorios.recibo).toHaveBeenCalledWith(60, '', { data_pagamento: '2026-11-25', proprietario: 9, data_faturamento: '2026-11-30', referencia: 'Texto' });
		expect(r.documentos).toEqual([]);
		expect(r.sem_recibo).toEqual([{ ordem: 60, proprietario: 9, ids: [1] }]);
	});
});

describe('emissão do recibo', () => {
	test('grava só os títulos escolhidos de ordem faturada (uma vez por título e ordem)', async () => {
		prepararLinhas([LINHA(1, 60, 9), LINHA(2, 61, 7, { ordem_situacao: 'P' }), LINHA(3, 60, 9, { titulo: 100 })]);
		quando(/FROM contrato_adm_ct_pagar A WHERE A\.LIG_CODIGO_CT_PAGAR = :titulo/, [{ data_emissao_recibo: null, usuario: 0, data_envio_email: null }]);
		const r = await recibos.registrarEmissao([1, 2, 3, 5], '', 12);
		expect(executados).toHaveLength(1);
		expect(executados[0].sql).toMatch(/SET DATA_EMISSAO_RECIBO = CURRENT_DATE, ID_USUARIO_EMISSOR_RECIBO = :usuario\s+WHERE LIG_CODIGO_CT_PAGAR = :titulo AND LIG_ID_ORDEM_ADM = :ordem/);
		expect(executados[0].repl).toEqual({ usuario: 12, titulo: 100, ordem: 60 });
		expect(r.gravados.map((g) => g.linha.id)).toEqual([1]);
		expect(r.ignorados).toEqual([
			{ id: 5, motivo: 'Recibo não encontrado.' },
			{ id: 2, motivo: 'Ordem 61 não faturada: a emissão não é gravada.' },
		]);
	});

	test('sem seleção responde "invalido"', async () => {
		await expect(recibos.registrarEmissao('', '', 1)).rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('envio por e-mail', () => {
	test('usa o título do registro (ct_pagar) e o proprietário da linha', async () => {
		prepararLinhas([LINHA(1, 60, 9)]);
		relatorios.emailRecibo.mockResolvedValue({ enviado: false, mensagem: { para: 'p@exemplo.com.br' } });
		const r = await recibos.enviarEmail(1, '', { pdf: 'JVBERi0', modelo: 3, mensagem: '' }, { usuario: 12, enviar: false });
		expect(relatorios.emailRecibo).toHaveBeenCalledWith(60, '', { proprietario: 9, ct_pagar: 100, modelo: 3, mensagem: '', pdf: 'JVBERi0' }, { usuario: 12, enviar: false });
		expect(r.enviado).toBe(false);
	});

	test('registro de empresa não liberada: não encontrado', async () => {
		prepararLinhas([]);
		await expect(recibos.enviarEmail(1, ' AND P.FILIAL IN (2)', {})).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

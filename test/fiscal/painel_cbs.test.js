/*
 * Painel e alertas da CBS — regras puras (services/fiscal/painel_cbs/regras.js), formato novo da Receita
 * (formato_novo.js), DARFs do painel, leitor de pagamentos com tipo desconhecido, a Receita simulada e o resumo diário
 * (alertas.js) com o banco simulado.
 * Rodar: npx jest test/fiscal/painel_cbs
 */
process.env.MULTI_EMPRESA = 'N';
const regras = require('../../services/fiscal/painel_cbs/regras');
const formatoNovo = require('../../services/fiscal/painel_cbs/formato_novo');
const consulta = require('../../services/fiscal/painel_cbs/consulta');
const credencial = require('../../services/fiscal/painel_cbs/credencial');
const { lerPagamentos, ErroArquivo } = require('../../services/fiscal/pagamento_cbs/arquivos');
const simulada = require('../../demo/receita_cbs_simulada');

const apiOk = (api, extra = {}) => ({ api, ultima_concluida: '2026-12-22 05:40:00', dias_sem_busca: 0, situacao: 'OK', ...extra });
const buscasOk = (extra = {}) => ({ credencial: { situacao: 'OK' }, credencial_dias: 30, apis: ['CREDITOS', 'DEBITOS', 'PAGAMENTOS', 'RECOLHIMENTOS'].map((a) => apiOk(a)), ...extra });
const empresa = (extra = {}) => ({
	filial: 2, base: '11222333', buscas: buscasOk(),
	debitos: { pendentes: [], de: '2026-10-01', ate: '2026-12-22' },
	creditos: { divergentes: [], de: '2026-10-01', ate: '2026-12-22', travado: { total: 0, dias: 30, ate: '2026-11-21', fornecedores: [] } },
	darf: { vencendo: [], vencidos: [], sem_confirmacao: [] },
	pagamentos: { pendentes: [] },
	...extra,
});

describe('semáforo e motivos', () => {
	test('sem nada pendente: em dia', () => {
		const m = regras.motivos(empresa());
		expect(m).toEqual([]);
		expect(regras.semaforo(m)).toBe('EM_DIA');
	});

	test('débito "Cancelada no MaestriaTech com débito" é crítico; "Valor diferente" é atenção; filtro no formato da tela de débitos', () => {
		const m = regras.motivos(empresa({ debitos: { de: '2026-10-01', ate: '2026-12-22', pendentes: [{ situacao: 'VALOR_DIFERENTE', quantidade: 2 }, { situacao: 'CANCELADA_COM_DEBITO', quantidade: 1 }] } }));
		expect(m.map((x) => [x.nivel, x.codigo])).toEqual([['CRITICO', 'CANCELADA_COM_DEBITO'], ['ATENCAO', 'VALOR_DIFERENTE']]);
		expect(regras.semaforo(m)).toBe('CRITICO');
		expect(m[0]).toMatchObject({ bloco: 'DEBITOS', link: 'accounting/cbs_debits', texto: 'Débitos: 1 em "Cancelada no MaestriaTech com débito".' });
		expect(m[0].filtro).toEqual({ texto: '', empresa: '2', situacao: 'CANCELADA_COM_DEBITO', de: '2026-10-01', ate: '2026-12-22' });
	});

	test('créditos divergentes e crédito travado: atenção, filtro da tela de créditos com tributo CBS (sem filial: empresa vazia)', () => {
		const m = regras.motivos(empresa({
			creditos: {
				de: '2026-10-01', ate: '2026-12-22', divergentes: [{ situacao: 'FALTA_NO_SAX', quantidade: 1, sem_filial: true }],
				travado: { total: 227.74, dias: 10, ate: '2026-12-11', fornecedores: [{ valor: 188.28, notas: 1, desde: '2026-12-05' }, { valor: 39.46, notas: 2, desde: '2026-12-09' }] },
			},
		}), { dias: 10 });
		expect(regras.semaforo(m)).toBe('ATENCAO');
		expect(m[0].filtro).toEqual({ texto: '', tributo: 'CBS', empresa: '', situacao: 'FALTA_NO_SAX', de: '2026-10-01', ate: '2026-12-22' });
		expect(m[1]).toMatchObject({ codigo: 'TRAVADO', quantidade: 3, valor: 227.74, texto: 'Créditos: R$ 227,74 travados com 2 fornecedores há mais de 10 dias.' });
		expect(m[1].filtro).toEqual({ texto: '', tributo: 'CBS', empresa: '2', situacao: 'AGUARDANDO_FORNECEDOR', de: '2026-12-05', ate: '2026-12-11' });
	});

	test('DARF vencido é crítico; vencendo e baixado sem confirmação são atenção (sem filtro)', () => {
		const m = regras.motivos(empresa({ darf: { vencidos: [{ tipo: 'CONTRIBUINTE', total: 312.5 }], vencendo: [{ tipo: 'ADQUIRENTE', total: 10 }], sem_confirmacao: [{ tipo: 'CONTRIBUINTE', total: 1 }] } }));
		expect(m.map((x) => [x.nivel, x.codigo, x.link, x.filtro])).toEqual([
			['CRITICO', 'VENCIDO', 'accounting/cbs_debits', null], ['ATENCAO', 'VENCENDO', 'accounting/ibs_cbs_credits', null], ['ATENCAO', 'SEM_CONFIRMACAO', 'accounting/cbs_debits', null],
		]);
	});

	test('pagamentos pendentes: atenção, filtro no formato da tela de pagamentos', () => {
		const [p] = regras.motivos(empresa({ pagamentos: { pendentes: [{ situacao: 'TITULO_EM_ABERTO', quantidade: 2, total: 50 }] } }));
		expect(p).toMatchObject({ nivel: 'ATENCAO', bloco: 'PAGAMENTOS', link: 'accounting/cbs_payments', valor: 50 });
		expect(p.filtro).toEqual({ texto: '', origem: '', de: '', ate: '', situacao: 'TITULO_EM_ABERTO', empresa: '2' });
		expect(Object.values(p.filtro).every((v) => typeof v === 'string')).toBe(true);
	});

	test('credencial recusada: crítico com o link da configuração e sem filtro; sem credencial: atenção', () => {
		const recusada = regras.motivos(empresa({ buscas: buscasOk({ credencial: { situacao: 'RECUSADA' } }) }));
		expect(recusada[0]).toMatchObject({ nivel: 'CRITICO', codigo: 'CREDENCIAL_RECUSADA', link: 'accounting/ibs_cbs_credits/configuracao?base=11222333', filtro: null });
		const sem = regras.motivos(empresa({ buscas: buscasOk({ credencial: { situacao: 'SEM_CREDENCIAL' } }) }));
		expect(sem.map((x) => [x.nivel, x.codigo])).toEqual([['ATENCAO', 'SEM_CREDENCIAL']]);
	});

	test('busca atrasada (mais de 6 dias) é crítica; falha recente não muda o semáforo', () => {
		const atrasada = empresa({ buscas: buscasOk({ apis: [apiOk('DEBITOS', { situacao: 'ATRASADA', dias_sem_busca: 7 })] }) });
		expect(regras.motivos(atrasada)[0]).toMatchObject({ nivel: 'CRITICO', codigo: 'SEM_BUSCA_DEBITOS', texto: expect.stringContaining('há 7 dias') });
		const falhou = empresa({ buscas: buscasOk({ apis: [apiOk('DEBITOS', { situacao: 'FALHOU', dias_sem_busca: 1 })] }) });
		expect(regras.semaforo(regras.motivos(falhou))).toBe('EM_DIA');
	});

	test('nunca buscou: crítico só com a credencial gravada há mais de 6 dias', () => {
		const nunca = (dias) => empresa({ buscas: buscasOk({ credencial_dias: dias, apis: [{ api: 'CREDITOS', ultima_concluida: null, dias_sem_busca: null, situacao: 'NUNCA' }] }) });
		expect(regras.semaforo(regras.motivos(nunca(2)))).toBe('EM_DIA');
		expect(regras.motivos(nunca(9))[0]).toMatchObject({ nivel: 'CRITICO', texto: 'Buscas: nenhuma busca de créditos concluída na Receita.' });
	});

	test('bloco sem permissão não conta no semáforo', () => {
		const m = regras.motivos(empresa({ debitos: { bloqueado: true, pendentes: [{ situacao: 'CANCELADA_COM_DEBITO', quantidade: 1 }] } }));
		expect(m).toEqual([]);
	});

	test.each([
		[{ ultima: null, falha: null }, 'NUNCA'], [{ ultima: null, falha: { em: 'x' } }, 'FALHOU'], [{ ultima: { dias: 7 }, falha: null }, 'ATRASADA'],
		[{ ultima: { dias: 6 }, falha: null }, 'OK'], [{ ultima: { dias: 1 }, falha: { em: 'x' } }, 'FALHOU'],
	])('situação da busca %j → %s', (dados, esperado) => expect(regras.situacaoApi(dados)).toBe(esperado));
});

describe('próxima busca automática e parâmetros', () => {
	const base = { api: 'DEBITOS', agendado: true, credencial: 'OK', falhouHoje: false, concluidaHoje: false, restantes: 4 };
	test.each([
		[{ data: '2026-12-22', hora: '05:00' }, {}, '2026-12-22 05:50'],
		[{ data: '2026-12-22', hora: '09:00' }, { concluidaHoje: true }, '2026-12-23 05:50'],
		[{ data: '2026-12-22', hora: '09:00' }, { falhouHoje: true }, '2026-12-22 12:00'],
		[{ data: '2026-12-22', hora: '13:00' }, { falhouHoje: true }, '2026-12-22 18:00'],
		[{ data: '2026-12-22', hora: '19:00' }, { falhouHoje: true }, '2026-12-23 05:50'],
		[{ data: '2026-12-22', hora: '09:00' }, { falhouHoje: true, restantes: 0 }, '2026-12-23 05:50'],
		[{ data: '2026-12-22', hora: '09:00' }, { agendado: false }, null],
		[{ data: '2026-12-22', hora: '09:00' }, { credencial: 'RECUSADA' }, null],
	])('%j %j → %s', (agora, extra, esperado) => expect(regras.proximaAutomatica({ ...base, agora, ...extra })).toBe(esperado));

	test('parâmetros fora dos limites voltam ao padrão', () => {
		expect(regras.parametro('dias_credito_travado', 15)).toBe(15);
		expect(regras.parametro('dias_credito_travado', 0)).toBe(30);
		expect(regras.parametro('dias_credito_travado', null)).toBe(30);
		expect(regras.parametro('dia_fechamento', 29)).toBe(10);
		expect(regras.parametro('dia_fechamento', '5')).toBe(5);
	});

	test('janela e período anterior', () => {
		expect(regras.janela('2026-12-22')).toEqual({ de: '2026-10-01', ate: '2026-12-22' });
		expect(regras.periodoAnterior('2027-01-10')).toBe('2026-12');
	});
});

describe('resumo diário', () => {
	const comMotivos = (filial, motivos) => ({ filial, motivos, creditos: { travado: { dias: 30, fornecedores: [{}] } } });
	const m = (nivel, bloco, codigo, quantidade, valor = 0) => ({ nivel, bloco, codigo, quantidade, valor });

	test('soma os motivos de atenção das empresas e deixa de fora os críticos e as buscas', () => {
		const r = regras.resumo([
			comMotivos(1, [m('ATENCAO', 'DEBITOS', 'VALOR_DIFERENTE', 2), m('CRITICO', 'DARF', 'VENCIDO', 1, 10), m('ATENCAO', 'BUSCAS', 'SEM_CREDENCIAL', 1)]),
			comMotivos(2, [m('ATENCAO', 'DEBITOS', 'VALOR_DIFERENTE', 1), m('ATENCAO', 'DARF', 'VENCENDO', 1, 148.9)]),
		]);
		expect(r).toEqual([
			{ motivo: 'DEBITOS:VALOR_DIFERENTE', quantidade: 3, valor: 0, texto: 'Débitos: 3 em "Valor diferente".' },
			{ motivo: 'DARF:VENCENDO', quantidade: 1, valor: 148.9, texto: 'DARF: 1 vence em até 2 dias (R$ 148,90).' },
		]);
		expect(regras.tituloResumo(r)).toBe('CBS: 2 pontos de atenção');
		expect(regras.tituloResumo(r.slice(0, 1))).toBe('CBS: 1 ponto de atenção');
	});

	test('novidade: motivo novo ou que aumentou; igual ou menor não avisa', () => {
		const atuais = [{ motivo: 'DEBITOS:VALOR_DIFERENTE', quantidade: 3, valor: 0 }];
		expect(regras.novidade(atuais, new Map())).toBe(true);
		expect(regras.novidade(atuais, new Map([['DEBITOS:VALOR_DIFERENTE', { quantidade: 3, valor: '0.00' }]]))).toBe(false);
		expect(regras.novidade(atuais, new Map([['DEBITOS:VALOR_DIFERENTE', { quantidade: 5, valor: 0 }]]))).toBe(false);
		expect(regras.novidade(atuais, new Map([['DEBITOS:VALOR_DIFERENTE', { quantidade: 2, valor: 0 }]]))).toBe(true);
		expect(regras.novidade([{ motivo: 'DARF:VENCENDO', quantidade: 1, valor: 20 }], new Map([['DARF:VENCENDO', { quantidade: 1, valor: '10.00' }]]))).toBe(true);
	});
});

describe('credencial recusada', () => {
	test.each([
		[{ credencial: true, http: 401 }, true], [{ credencial: true, http: 403 }, true], [{ credencial: true, http: 400 }, true],
		[{ credencial: true, http: 500 }, false], [{ http: 401 }, false], [{ rede: true }, false], [null, false],
	])('%j → %s', (erro, esperado) => expect(regras.ehRecusa(erro)).toBe(esperado));

	test('sem a raiz na credencial (testes do cliente) não toca no banco', async () => {
		await expect(credencial.aoObterToken({ id: 'x' }, { credencial: true, http: 401 })).resolves.toBe(false);
		await expect(credencial.aoObterToken(null)).resolves.toBe(false);
	});
});

describe('DARFs do painel', () => {
	test('vencido, vencendo em até 2 dias e baixado sem confirmação depois de 3 dias úteis', () => {
		const r = consulta.classificarDarf([
			{ id: 1, tipo: 'CONTRIBUINTE', situacao: 'VENCIDO', vencimento: '2026-12-17', total: 312.5, periodo: '2026-11' },
			{ id: 2, tipo: 'CONTRIBUINTE', situacao: 'GERADO', vencimento: '2026-12-23', total: 10 },
			{ id: 3, tipo: 'CONTRIBUINTE', situacao: 'GERADO', vencimento: '2027-01-20', total: 10 },
			{ id: 4, tipo: 'ADQUIRENTE', situacao: 'GERADO', vencimento: '2026-12-30', total: 10, titulo_pago_em: '2026-12-16' },
			{ id: 5, tipo: 'ADQUIRENTE', situacao: 'GERADO', vencimento: '2026-12-30', total: 10, titulo_pago_em: '2026-12-21' },
		], '2026-12-22');
		expect(r.vencidos.map((x) => x.id)).toEqual([1]);
		expect(r.vencidos[0].periodo).toBe('11/2026');
		expect(r.vencendo.map((x) => x.id)).toEqual([2]);
		expect(r.sem_confirmacao.map((x) => x.id)).toEqual([4]);
	});
});

describe('formato novo da Receita', () => {
	const pagamentos = (tipo = 2) => ({
		tiqueteSolicitacao: 't', ni: '11222333', niConsumidor: '11222333000191', geradoEm: '2026-12-22T10:00:00Z',
		apuracao: [{ dataArrecadacao: '2026-12-20', pagamentos: [{ numeroDARF: '07000000000000001', tipo, niAdquirente: null, niContribuinte: '11222333000191', composicao: [{ sequencial: 1, pa: '11/2026', principal: 10, total: 10 }] }] }],
	});

	test('arquivo conhecido: nada de novo', () => {
		expect(formatoNovo.detectar('PAGAMENTOS', pagamentos())).toEqual([]);
		expect(formatoNovo.detectar('DEBITOS', { ni: '1', apuracao: [{ pa: '11/2026', debitos: [{ chave: 'x', origem: 0, cbs: { apurado: 1 } }, { chave: 'y', origem: 21 }] }] })).toEqual([]);
	});

	test('campo e valor desconhecidos, sem repetir o caminho', () => {
		const j = pagamentos(3);
		j.apuracao[0].pagamentos.push({ ...j.apuracao[0].pagamentos[0], tipo: 3, novo: 1 });
		const r = formatoNovo.detectar('PAGAMENTOS', j);
		expect(r.map((x) => x.caminho)).toEqual(['apuracao[].pagamentos[].tipo=3', 'apuracao[].pagamentos[].novo']);
		expect(formatoNovo.detectar('DEBITOS', { apuracao: [{ debitos: [{ origem: 99 }] }] }).map((x) => x.caminho)).toEqual(['apuracao[].debitos[].origem=99']);
	});

	test('a Receita simulada com campo desconhecido é detectada', () => {
		const r = formatoNovo.detectar('PAGAMENTOS', simulada.comCampoNovo('pagamentos', pagamentos()));
		expect(r.map((x) => x.caminho).sort()).toEqual(['apuracao[].observacaoReceita', 'apuracao[].pagamentos[].tipo=3', 'versaoLeiaute']);
	});

	test('situação conhecida não registra nada', async () => {
		await expect(formatoNovo.conferirSituacao('CONCLUIDA')).resolves.toBe(0);
	});

	test('pagamento de tipo desconhecido fica de fora; tipo conhecido na API errada continua erro', () => {
		const j = pagamentos(2);
		j.apuracao[0].pagamentos.push({ ...j.apuracao[0].pagamentos[0], numeroDARF: '07000000000000002', tipo: 3 });
		expect(lerPagamentos(j, '11222333', 'PAGAMENTOS').pagamentos.map((p) => p.numeroDarf)).toEqual(['07000000000000001']);
		expect(() => lerPagamentos(pagamentos(2), '11222333', 'RECOLHIMENTOS')).toThrow(ErroArquivo);
	});
});

describe('Receita simulada: situações de teste', () => {
	test('lê a variável e a chave "simular"', () => {
		const m = simulada.modos('credencial_recusada:demo-x,falha:debitos:11222333,campo_desconhecido:creditos', { falha: ['pagamentos'] });
		expect(m.recusada).toBe('demo-x');
		expect([...m.falha.entries()]).toEqual([['debitos', ['11222333']], ['pagamentos', null]]);
		expect([...m.campoNovo]).toEqual(['creditos']);
		expect(simulada.modos('', { credencial_recusada: true, campo_desconhecido: true }).recusada).toBe('');
		expect(simulada.modos('', null)).toMatchObject({ recusada: null });
	});

	test('credencial recusada e falha de uma API pela rede', async () => {
		const servidor = simulada.criar({ dados: { simular: { falha: ['debitos'] } }, modo: 'credencial_recusada:demo-recusada' });
		await new Promise((ok) => { servidor.listen(0, '127.0.0.1', ok); });
		const url = `http://127.0.0.1:${servidor.address().port}`;
		const token = (id) => fetch(`${url}/token`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${id}:segredo-demo`).toString('base64')}` }, body: 'grant_type=client_credentials' });
		try {
			expect((await token('demo-recusada-1')).status).toBe(401);
			expect((await token('demo-1')).status).toBe(200);
			const pedir = (api) => fetch(`${url}/apuracao-cbs/v2/${api}/11222333`, { method: 'POST', headers: { Authorization: 'Bearer token-demo' } });
			expect((await pedir('debitos')).status).toBe(503);
			expect((await pedir('creditos')).status).toBe(201);
		} finally { servidor.close(); }
	});
});

describe('rotinas agendadas', () => {
	test('nova tentativa às 12:00 e 18:00, resumo às 08:00 e crédito travado na segunda', () => {
		const { TAREFAS } = require('../../services/fiscal/debito_cbs/cron');
		const quando = Object.fromEntries(TAREFAS.map((t) => [t.nome, t.quando]));
		expect(quando).toMatchObject({ painel_nova_tentativa: '0 12,18 * * *', painel_resumo: '0 8 * * *', painel_credito_travado: '0 8 * * 1' });
	});
});

describe('resumo diário com o banco simulado', () => {
	let alertas;
	let b;
	let notificacao;
	let montar;
	beforeAll(() => {
		jest.resetModules();
		jest.doMock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(), executar: jest.fn(async () => 1), inserir: jest.fn() }));
		jest.doMock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
		jest.doMock('../../services/fiscal/painel_cbs/estrutura', () => ({ ...jest.requireActual('../../services/fiscal/painel_cbs/estrutura'), existe: jest.fn(async () => true), estrutura: jest.fn(async () => ({ tabelas: true })) }));
		montar = jest.fn();
		jest.doMock('../../services/fiscal/painel_cbs/consulta', () => ({ ...jest.requireActual('../../services/fiscal/painel_cbs/consulta'), montar }));
		alertas = require('../../services/fiscal/painel_cbs/alertas');
		b = require('../../services/fiscal/dfe/banco');
		notificacao = require('../../utils/notificacao');
	});
	afterAll(() => jest.resetModules());

	const painelCom = (motivos) => ({ empresas: [{ filial: 1, motivos, creditos: { travado: { dias: 30, fornecedores: [] } } }] });
	const atencao = { nivel: 'ATENCAO', bloco: 'PAGAMENTOS', codigo: 'A_CONFERIR', quantidade: 1, valor: 10 };

	test('avisa só com novidade, um aviso por usuário, e grava o que mostrou', async () => {
		b.consultar.mockImplementation(async (sql) => {
			if (/FROM \S+\.cad_vend/.test(sql)) return [{ u: 7, s: 'N', c: '1063.01' }, { u: 8, s: 'N', c: null }, { u: 9, s: 'S', c: null }];
			if (/FROM \S+\.cbs_alerta_resumo/.test(sql)) return [];
			return [];
		});
		montar.mockResolvedValue(painelCom([atencao]));
		const n = await alertas.resumo({ data: '2026-12-22', hora: '08:00' });
		expect(n).toBe(2);
		expect(notificacao.criar).toHaveBeenCalledWith(7, expect.objectContaining({ titulo: 'CBS: 1 ponto de atenção', situacao: 'P', link: 'accounting/cbs_panel', mensagem: 'Pagamentos: 1 em "A conferir".' }));
		expect(notificacao.criar.mock.calls.map((c) => c[0])).toEqual([7, 9]);
		// O painel de cada usuário é montado com as permissões e as filiais dele
		expect(montar.mock.calls[0][0].req).toEqual({ userId: 7, supervisor: 'N' });
		expect(await montar.mock.calls[0][0].pode('1063.01')).toBe(true);
		expect(await montar.mock.calls[0][0].pode('1052.01')).toBe(false);
		expect(b.executar.mock.calls.some(([sql, r]) => /INSERT INTO \S+\.cbs_alerta_resumo/.test(sql) && r.motivo === 'PAGAMENTOS:A_CONFERIR')).toBe(true);
	});

	test('sem novidade desde o último resumo: não avisa', async () => {
		notificacao.criar.mockClear();
		b.consultar.mockImplementation(async (sql) => {
			if (/FROM \S+\.cad_vend/.test(sql)) return [{ u: 7, s: 'N', c: '1063.01' }];
			if (/FROM \S+\.cbs_alerta_resumo/.test(sql)) return [{ motivo: 'PAGAMENTOS:A_CONFERIR', quantidade: 1, valor: '10.00' }];
			return [];
		});
		montar.mockResolvedValue(painelCom([atencao]));
		expect(await alertas.resumo({ data: '2026-12-22', hora: '08:00' })).toBe(0);
		expect(notificacao.criar).not.toHaveBeenCalled();
	});
});

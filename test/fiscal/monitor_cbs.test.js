/*
 * Monitor interno da CBS — regras puras: situação e cada motivo (decisão 6), instabilidade (decisão 7), formatos novos
 * agregados (decisão 8), filtros e exportação (decisão 11) e a mensagem do e-mail diário (decisão 9).
 * Rodar: npx jest test/fiscal/monitor_cbs.test
 */
const XLSX = require('xlsx');
const regras = require('../../services/fiscal/monitor_cbs/regras');
const exportacao = require('../../services/fiscal/monitor_cbs/exportacao');
const email = require('../../services/fiscal/monitor_cbs/email');

const HOJE = '2026-12-22';
const api = (nome, o = {}) => ({ api: nome, ultima_concluida: '2026-12-22 05:40:00', dias_sem_busca: 0, ultima_falha: null, falhas_hoje: 0, usadas_hoje: 1, ...o });
const apis = (o = {}) => ['CREDITOS', 'DEBITOS', 'PAGAMENTOS', 'RECOLHIMENTOS'].map((n) => api(n, o[n] || {}));
const raiz = (o = {}) => ({ base: '11222333', credencial: 'ACEITA', validade: null, credencial_dias: 30, ambiente: 'PRODUCAO', agendado: true, apis: apis(), validacao: null, ...o });
const empresa = (o = {}) => ({ script: { faltando: [] }, liberado: true, raizes: [raiz()], formatos_novos: [], ...o });
const classificar = (o) => regras.classificar(empresa(o), HOJE);

describe('contrato da Apuração CBS (fase 3)', () => {
	test('credencial gravada sem contrato: motivo informativo, sem mudar a situação', () => {
		expect(classificar({ raizes: [raiz({ contratada: 'N' })] })).toEqual({ situacao: 'OK', situacao_rotulo: 'OK', motivos: ['Credencial gravada sem contrato da Apuração CBS'] });
		// Sem contrato as buscas ficam paradas de propósito: não vira ação do cliente
		expect(classificar({ raizes: [raiz({ contratada: 'N', agendado: false, apis: apis({ DEBITOS: { dias_sem_busca: 20 } }) })] }).situacao).toBe('OK');
		// A ação da Xkey continua valendo, com o informativo no fim
		expect(classificar({ script: { faltando: ['script_painel_cbs'] }, raizes: [raiz({ contratada: 'N' })] }))
			.toMatchObject({ situacao: 'ACAO_XKEY', motivos: ['Script da CBS faltando: script_painel_cbs', 'Credencial gravada sem contrato da Apuração CBS'] });
	});

	test('com contrato, não conferido (null) ou leitura antiga: como antes', () => {
		for (const contratada of ['S', null, undefined]) expect(classificar({ raizes: [raiz({ contratada, agendado: false })] }).motivos).toEqual(['busca diária desligada']);
	});

	test('várias raízes: o informativo leva a raiz; sem credencial não há informativo', () => {
		const r = classificar({ raizes: [raiz({ contratada: 'N' }), raiz({ base: '99888777', contratada: 'N', credencial: 'SEM', apis: apis().map((a) => ({ ...a, ultima_concluida: null, usadas_hoje: 0 })) })] });
		expect(r.motivos).toEqual(['Raiz 11222333: credencial gravada sem contrato da Apuração CBS']);
	});
});

describe('situação da empresa (decisão 6)', () => {
	test('tudo em dia: OK sem motivos', () => {
		expect(classificar({})).toEqual({ situacao: 'OK', situacao_rotulo: 'OK', motivos: [] });
	});

	test('script faltando: Ação da MaestriaTech com o nome de cada script', () => {
		const r = classificar({ script: { faltando: ['script_painel_cbs', 'script_credencial_cbs'] } });
		expect(r.situacao).toBe('ACAO_XKEY');
		expect(r.motivos).toEqual(['Script da CBS faltando: script_painel_cbs', 'Script da CBS faltando: script_credencial_cbs']);
	});

	test('busca desligada no servidor com credencial gravada: Ação da MaestriaTech; sem credencial, não', () => {
		expect(classificar({ liberado: false })).toMatchObject({ situacao: 'ACAO_XKEY', motivos: [expect.stringContaining('CBS_LIBERADO')] });
		expect(classificar({ liberado: false, raizes: [raiz({ credencial: 'SEM', apis: apis().map((a) => ({ ...a, ultima_concluida: null, dias_sem_busca: null, usadas_hoje: 0 })) })] }).situacao).toBe('NAO_USA');
	});

	test('formato novo da Receita recente: Ação da MaestriaTech; antigo (mais de 30 dias) não conta', () => {
		const r = classificar({ formatos_novos: [{ api: 'DEBITOS', caminho: 'apuracao[].debitos[].cbs.novo', primeira_vez: '2026-12-20 06:00:00', ultima_vez: '2026-12-21 06:00:00' }] });
		expect(r).toMatchObject({ situacao: 'ACAO_XKEY', motivos: ['Formato novo da Receita: Débitos apuracao[].debitos[].cbs.novo'] });
		expect(classificar({ formatos_novos: [{ api: 'DEBITOS', caminho: 'x', ultima_vez: '2026-10-01 06:00:00' }] }).situacao).toBe('OK');
	});

	test('Ação da MaestriaTech vem antes da Ação do cliente', () => {
		expect(classificar({ script: { faltando: ['script_darf_cbs'] }, raizes: [raiz({ credencial: 'RECUSADA' })] }).situacao).toBe('ACAO_XKEY');
	});

	test('sem credencial e sem nenhuma busca: Não usa', () => {
		const semBusca = apis().map((a) => ({ ...a, ultima_concluida: null, dias_sem_busca: null, usadas_hoje: 0 }));
		expect(classificar({ raizes: [raiz({ credencial: 'SEM', apis: semBusca })] })).toEqual({ situacao: 'NAO_USA', situacao_rotulo: 'Não usa', motivos: [] });
		expect(classificar({ raizes: [] }).situacao).toBe('NAO_USA');
	});

	test('sem credencial mas com busca registrada: Ação do cliente', () => {
		expect(classificar({ raizes: [raiz({ credencial: 'SEM' })] })).toMatchObject({ situacao: 'ACAO_CLIENTE', motivos: ['sem credencial gravada, mas a empresa já usou as buscas da CBS'] });
	});

	test('credencial recusada: Ação do cliente', () => {
		expect(classificar({ raizes: [raiz({ credencial: 'RECUSADA' })] })).toMatchObject({ situacao: 'ACAO_CLIENTE', motivos: ['credencial recusada pela Receita'] });
	});

	test('validade vencendo em até 15 dias ou vencida: Ação do cliente; depois disso, OK', () => {
		expect(classificar({ raizes: [raiz({ validade: '2027-01-06' })] }).motivos).toEqual(['credencial vence em 06/01/2027']);
		expect(classificar({ raizes: [raiz({ validade: '2026-12-01' })] }).motivos).toEqual(['credencial venceu em 01/12/2026']);
		expect(classificar({ raizes: [raiz({ validade: '2027-01-07' })] }).situacao).toBe('OK');
	});

	test('busca diária desligada: Ação do cliente', () => {
		expect(classificar({ raizes: [raiz({ agendado: false })] }).motivos).toEqual(['busca diária desligada']);
	});

	test('mais de 6 dias sem busca: Ação do cliente com as APIs atrasadas; 6 dias ainda é OK', () => {
		expect(classificar({ raizes: [raiz({ apis: apis({ DEBITOS: { dias_sem_busca: 7 }, PAGAMENTOS: { dias_sem_busca: 9 } }) })] }).motivos)
			.toEqual(['mais de 6 dias sem busca (Débitos, Pagamentos)']);
		expect(classificar({ raizes: [raiz({ apis: apis({ DEBITOS: { dias_sem_busca: 6 } }) })] }).situacao).toBe('OK');
	});

	test('credencial gravada há mais de 6 dias e nenhuma busca concluída: Ação do cliente', () => {
		const r = classificar({ raizes: [raiz({ apis: apis({ CREDITOS: { ultima_concluida: null, dias_sem_busca: null } }) })] });
		expect(r.motivos).toEqual(['nenhuma busca concluída desde a credencial (Créditos)']);
		expect(classificar({ raizes: [raiz({ credencial_dias: 3, apis: apis({ CREDITOS: { ultima_concluida: null, dias_sem_busca: null } }) })] }).situacao).toBe('OK');
	});

	test('várias raízes: o motivo diz a raiz', () => {
		const r = classificar({ raizes: [raiz(), raiz({ base: '99888777', agendado: false })] });
		expect(r.motivos).toEqual(['Raiz 99888777: busca diária desligada']);
	});
});

describe('instabilidade da Receita (decisão 7)', () => {
	const lida = (falhou, situacao = 'OK') => ({ situacao, raizes: [raiz({ apis: apis(falhou ? { DEBITOS: { falhas_hoje: 1 } } : {}) })] });

	test('3 empresas com a mesma API falhando hoje: instabilidade, mesmo abaixo de 30%', () => {
		const lista = [lida(true), lida(true), lida(true), ...Array.from({ length: 17 }, () => lida(false))];
		expect(regras.instabilidade(lista)).toEqual([{ api: 'DEBITOS', rotulo: 'Débitos', empresas: 3, total: 20 }]);
	});

	test('2 de 20 (10%): sem instabilidade', () => {
		expect(regras.instabilidade([lida(true), lida(true), ...Array.from({ length: 18 }, () => lida(false))])).toEqual([]);
	});

	test('30% das monitoradas, mesmo com menos de 3 empresas: instabilidade; 29% não', () => {
		expect(regras.instabilidade([lida(true), lida(true), ...Array.from({ length: 4 }, () => lida(false))]))
			.toEqual([{ api: 'DEBITOS', rotulo: 'Débitos', empresas: 2, total: 6 }]);
		// 2 de 7 = 28,6%
		expect(regras.instabilidade([lida(true), lida(true), ...Array.from({ length: 5 }, () => lida(false))])).toEqual([]);
	});

	test('servidor próprio e erro de leitura não entram no total', () => {
		const lista = [lida(true), lida(false), lida(false), { situacao: 'NAO_MONITORADA', raizes: [] }, { situacao: 'ERRO', raizes: [] }, ...Array.from({ length: 5 }, () => ({ situacao: 'NAO_MONITORADA', raizes: [] }))];
		expect(regras.instabilidade(lista)).toEqual([{ api: 'DEBITOS', rotulo: 'Débitos', empresas: 1, total: 3 }]);
	});

	test('falhas de APIs diferentes não se somam', () => {
		const outra = { situacao: 'OK', raizes: [raiz({ apis: apis({ CREDITOS: { falhas_hoje: 2 } }) })] };
		expect(regras.instabilidade([lida(true), outra, ...Array.from({ length: 8 }, () => lida(false))])).toEqual([]);
	});
});

test('formatos novos agregados de todas as empresas (decisão 8)', () => {
	const f = (api, caminho, primeira, ultima) => ({ api, caminho, primeira_vez: primeira, ultima_vez: ultima });
	const lista = [
		{ formatos_novos: [f('DEBITOS', 'a.b', '2026-12-10 06:00:00', '2026-12-15 06:00:00'), f('CREDITOS', 'x', '2026-12-01 06:00:00', '2026-12-01 06:00:00')] },
		{ formatos_novos: [f('DEBITOS', 'a.b', '2026-12-05 06:00:00', '2026-12-20 06:00:00')] },
		{ formatos_novos: [] }, {},
	];
	expect(regras.formatosAgregados(lista)).toEqual([
		{ api: 'DEBITOS', caminho: 'a.b', empresas: 2, primeira_vez: '2026-12-05 06:00:00', ultima_vez: '2026-12-20 06:00:00' },
		{ api: 'CREDITOS', caminho: 'x', empresas: 1, primeira_vez: '2026-12-01 06:00:00', ultima_vez: '2026-12-01 06:00:00' },
	]);
});

test('resumo, ordem e filtros por texto (nome, CNPJ com máscara, prefixo) e situação', () => {
	const lista = [
		{ cnpj: '11222333000181', nome: 'Ótica Exemplo', prefixo: 'otica', situacao: 'OK' },
		{ cnpj: '22333444000190', nome: 'Beta', prefixo: 'beta', situacao: 'ACAO_XKEY' },
		{ cnpj: '33444555000102', nome: 'Alfa', prefixo: 'alfa', situacao: 'NAO_USA' },
	];
	expect(regras.resumo(lista)).toEqual({ acao_xkey: 1, acao_cliente: 0, ok: 1, nao_usa: 1, nao_monitorada: 0, erro: 0 });
	expect(regras.ordenar(lista).map((e) => e.nome)).toEqual(['Beta', 'Ótica Exemplo', 'Alfa']);
	expect(regras.filtrar(lista, { texto: 'otica' }).map((e) => e.nome)).toEqual(['Ótica Exemplo']);
	expect(regras.filtrar(lista, { texto: '22.333.444/0001' }).map((e) => e.nome)).toEqual(['Beta']);
	expect(regras.filtrar(lista, { texto: 'alfa' }).map((e) => e.nome)).toEqual(['Alfa']);
	expect(regras.filtrar(lista, { situacao: 'ok,nao_usa' }).map((e) => e.nome)).toEqual(['Ótica Exemplo', 'Alfa']);
	expect(regras.filtrar(lista, { situacao: 'INVALIDA' })).toHaveLength(3);
});

test('filtro contratada=N: empresas com alguma raiz sem contrato (fase 3)', () => {
	const lista = [
		{ cnpj: '1', nome: 'Com', situacao: 'OK', raizes: [{ base: '1', contratada: 'S' }] },
		{ cnpj: '2', nome: 'Mista', situacao: 'OK', raizes: [{ base: '2', contratada: 'S' }, { base: '3', contratada: 'N' }] },
		{ cnpj: '4', nome: 'Sem resposta', situacao: 'OK', raizes: [{ base: '4', contratada: null }] },
		{ cnpj: '5', nome: 'Sem raiz', situacao: 'NAO_USA' },
	];
	expect(regras.filtrar(lista, { contratada: 'N' }).map((e) => e.nome)).toEqual(['Mista']);
	expect(regras.filtrar(lista, { contratada: '' })).toHaveLength(4);
});

describe('exportação (decisão 11)', () => {
	const lista = [{
		cnpj: '11222333000181', nome: 'Exemplo; "Matriz"', prefixo: 'demo', situacao: 'ACAO_CLIENTE', situacao_rotulo: 'Ação do cliente', motivos: ['busca diária desligada'],
		script: { faltando: [] }, liberado: true, raizes: [raiz({ validade: '2027-03-01', agendado: false })], semaforo: { criticos: 1, atencao: 0, em_dia: 2 },
	}];

	test('CSV com ";", BOM e aspas escapadas', () => {
		const { conteudo, tipo, nome } = exportacao.gerar(lista, 'csv', { hoje: HOJE });
		const texto = conteudo.toString('utf8');
		expect(tipo).toMatch(/text\/csv/);
		expect(nome).toBe('monitor_cbs_2026-12-22.csv');
		expect(texto.startsWith('\uFEFFCNPJ;Empresa;Prefixo;Situação;Motivos')).toBe(true);
		expect(texto).toContain('11222333000181;"Exemplo; ""Matriz""";demo;Ação do cliente;busca diária desligada;;Sim;11222333: Aceita, validade 01/03/2027, Produção, busca diária desligada;');
		expect(texto).toContain('1 crítico(s), 0 em atenção, 2 em dia');
	});

	test('fase 3: contratação e documentos por mês, por raiz (número com uma raiz, "raiz: n" com várias)', () => {
		const docs = (ant, atu) => ({ mes_anterior: { periodo: '2026-11', creditos: ant, debitos: 0, quantidade: ant }, mes_atual: { periodo: '2026-12', creditos: atu, debitos: 1, quantidade: atu + 1 } });
		const uma = regras.linhasExportacao([{ ...lista[0], raizes: [raiz({ contratada: 'S', documentos: docs(40, 12) })] }])[0];
		expect(regras.COLUNAS.slice(-3)).toEqual(['Apuração CBS contratada', 'Documentos mês anterior', 'Documentos mês atual']);
		expect(uma.slice(-3)).toEqual(['Sim', 40, 13]);
		const varias = regras.linhasExportacao([{ ...lista[0], raizes: [raiz({ contratada: 'S', documentos: docs(40, 12) }), raiz({ base: '99888777', contratada: null, documentos: null })] }])[0];
		expect(varias.slice(-3)).toEqual(['11222333: Sim | 99888777: Não conferido', '11222333: 40 | 99888777: ', '11222333: 13 | 99888777: ']);
		expect(regras.linhasExportacao([{ ...lista[0], raizes: [] }])[0].slice(-3)).toEqual(['', '', '']);
	});

	test('XLSX com as mesmas colunas', () => {
		const { conteudo, nome } = exportacao.gerar(lista, 'xlsx', { hoje: HOJE });
		expect(nome).toBe('monitor_cbs_2026-12-22.xlsx');
		const linhas = XLSX.utils.sheet_to_json(XLSX.read(conteudo, { type: 'buffer' }).Sheets['Monitor da CBS'], { header: 1 });
		expect(linhas[0]).toEqual(regras.COLUNAS);
		expect(linhas[1].slice(0, 4)).toEqual(['11222333000181', 'Exemplo; "Matriz"', 'demo', 'Ação do cliente']);
	});

	test('formato inválido: 422', () => {
		expect(() => exportacao.gerar(lista, 'pdf')).toThrow(expect.objectContaining({ status: 422 }));
	});
});

describe('e-mail diário (decisão 9)', () => {
	test('sem MONITOR_CBS_EMAIL: desligado, sem montar o monitor nem enviar', async () => {
		const enviar = jest.fn();
		const monitor = require('../../services/fiscal/monitor_cbs/monitor');
		const montar = jest.spyOn(monitor, 'montar');
		expect(email.ligado({})).toBe(false);
		expect(await email.enviarDiario({ env: { MONITOR_CBS_EMAIL: '' }, enviar })).toEqual({ enviado: false, motivo: 'desligado' });
		expect(montar).not.toHaveBeenCalled();
		expect(enviar).not.toHaveBeenCalled();
		montar.mockRestore();
	});

	test('cron só liga com MONITOR_CBS_EMAIL e sem SAX_SEM_CRON', () => {
		const cron = require('../../services/fiscal/monitor_cbs/cron');
		expect(cron.ligado({})).toBe(false);
		expect(cron.ligado({ MONITOR_CBS_EMAIL: 'suporte@exemplo.com' })).toBe(true);
		expect(cron.ligado({ MONITOR_CBS_EMAIL: 'suporte@exemplo.com', SAX_SEM_CRON: '1' })).toBe(false);
	});

	test('com e-mail e sem servidor de envio: não envia e avisa no log', async () => {
		jest.spyOn(console, 'warn').mockImplementation(() => {});
		const enviar = jest.fn();
		expect(await email.enviarDiario({ env: { MONITOR_CBS_EMAIL: 'suporte@exemplo.com' }, enviar })).toEqual({ enviado: false, motivo: 'sem_smtp' });
		expect(enviar).not.toHaveBeenCalled();
	});

	test('mensagem só com Ação da MaestriaTech (e erro de leitura) e instabilidade; nada a avisar = null', () => {
		const base = { gerado_em: '2026-12-22 09:00:00', instabilidade: [], empresas: [{ situacao: 'ACAO_CLIENTE', nome: 'C', motivos: ['busca diária desligada'] }, { situacao: 'OK', nome: 'D' }] };
		expect(email.mensagem(base)).toBeNull();
		const m = email.mensagem({
			...base,
			instabilidade: [{ api: 'DEBITOS', rotulo: 'Débitos', empresas: 3, total: 10 }],
			empresas: [...base.empresas, { situacao: 'ACAO_XKEY', nome: 'A & B', cnpj: '11222333000181', prefixo: 'ab', motivos: ['Script da CBS faltando: script_painel_cbs'] }, { situacao: 'ERRO', nome: 'E', cnpj: '22333444000190', motivos: ['Não foi possível ler: erro ao ler o banco'] }],
		});
		expect(m.assunto).toBe('Monitor da CBS: instabilidade da Receita (Débitos) e 2 empresa(s) com ação da MaestriaTech');
		expect(m.texto).toContain('- A & B (11.222.333/0001-81, ab): Script da CBS faltando: script_painel_cbs');
		expect(m.texto).not.toContain('busca diária desligada');
		expect(m.html).toContain('A &amp; B');
	});

	test('lista do e-mail: ROTINAS_EMPRESAS sem repetir', () => {
		expect(email.listaDasRotinas({ ROTINAS_EMPRESAS: '11.222.333/0001-81, 11222333000181,,22333444000190' }).map((e) => e.cnpj)).toEqual(['11222333000181', '22333444000190']);
	});

	test('envia pelo servidor configurado quando há o que avisar', async () => {
		const monitor = require('../../services/fiscal/monitor_cbs/monitor');
		const montar = jest.spyOn(monitor, 'montar').mockResolvedValue({ gerado_em: '2026-12-22 09:00:00', instabilidade: [{ api: 'CREDITOS', rotulo: 'Créditos', empresas: 4, total: 9 }], empresas: [] });
		jest.spyOn(console, 'log').mockImplementation(() => {});
		const enviar = jest.fn().mockResolvedValue({});
		const env = { MONITOR_CBS_EMAIL: 'a@exemplo.com; b@exemplo.com', MONITOR_CBS_SMTP_HOST: 'smtp.exemplo.com', MONITOR_CBS_SMTP_PORTA: '465', MONITOR_CBS_SMTP_USUARIO: 'avisos@exemplo.com', MONITOR_CBS_SMTP_SENHA: 'x', ROTINAS_EMPRESAS: '11222333000181' };
		const r = await email.enviarDiario({ env, enviar });
		expect(r.enviado).toBe(true);
		expect(montar).toHaveBeenCalledWith([{ cnpj: '11222333000181', nome: '', servidor_proprio: false }], { atualizar: true, esperarMs: Infinity });
		expect(enviar.mock.calls[0][0]).toMatchObject({ host: 'smtp.exemplo.com', port: 465, secure: true });
		expect(enviar.mock.calls[0][1]).toMatchObject({ from: 'avisos@exemplo.com', to: 'a@exemplo.com, b@exemplo.com', subject: 'Monitor da CBS: instabilidade da Receita (Créditos)' });
		montar.mockRestore();
	});
});

/*
 * Agenda > Google Agenda (etapa 2): regras sem banco, criptografia, state do OAuth e as chamadas ao Google contra o
 * simulador (demo/google_agenda_simulado.js). Nada sai da máquina.
 */
const R = require('../../services/vendas/agenda/google/regras');
const S = require('../../services/vendas/agenda/google/seguranca');
const G = require('../../services/vendas/agenda/google/cliente');
const simulador = require('../../demo/google_agenda_simulado');

const CHAVE = 'a'.repeat(64);
const envBase = { GOOGLE_AGENDA_CLIENT_ID: 'cliente', GOOGLE_AGENDA_CLIENT_SECRET: 'segredo', GOOGLE_AGENDA_CHAVE: CHAVE };

describe('Google Agenda: regras', () => {
	const comp = { id: 15, assunto: 'Visita técnica', local: 'Obra Centro', descricao: 'Levar o projeto', inicio: '2026-12-10 14:00:00', fim: '2026-12-10 15:00:00', lembrete: 30 };

	test('compromisso vira evento com o fuso de Brasília e a marca do MaestriaTech', () => {
		const e = R.corpoEvento(comp);
		expect(e.summary).toBe('Visita técnica');
		expect(e.start).toEqual({ dateTime: '2026-12-10T14:00:00', timeZone: 'America/Sao_Paulo' });
		expect(e.end.dateTime).toBe('2026-12-10T15:00:00');
		expect(e.extendedProperties.private).toEqual({ saxweb: '1', agenda: '15' });
		expect(e.reminders).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] });
		expect(e.conferenceData).toBeUndefined();
		expect(e.description).toContain('Levar o projeto');
	});

	test('término antes do início vira 30 minutos depois; sem lembrete usa o padrão do Google', () => {
		const e = R.corpoEvento({ ...comp, fim: '2026-12-10 13:00:00', lembrete: null });
		expect(e.end.dateTime).toBe('2026-12-10T14:30:00');
		expect(e.reminders).toEqual({ useDefault: true });
	});

	test('a assinatura muda com o conteúdo e ignora o pedido de videochamada', () => {
		const a = R.assinatura(R.corpoEvento(comp));
		expect(R.assinatura(R.corpoEvento(comp, { meet: true }))).toBe(a);
		expect(R.assinatura(R.corpoEvento({ ...comp, assunto: 'Outra' }))).not.toBe(a);
	});

	test('ocupados tira os criados pelo MaestriaTech, cancelados, disponíveis e recusados', () => {
		const lista = R.ocupados([
			{ id: '1', summary: 'Dentista', start: { dateTime: '2026-12-10T13:00:00Z' }, end: { dateTime: '2026-12-10T14:00:00Z' } },
			{ id: '2', summary: 'Do MaestriaTech', extendedProperties: { private: { saxweb: '1' } }, start: { dateTime: '2026-12-10T13:00:00Z' }, end: { dateTime: '2026-12-10T14:00:00Z' } },
			{ id: '3', status: 'cancelled', start: { dateTime: '2026-12-10T13:00:00Z' }, end: { dateTime: '2026-12-10T14:00:00Z' } },
			{ id: '4', transparency: 'transparent', start: { date: '2026-12-11' }, end: { date: '2026-12-12' } },
			{ id: '5', attendees: [{ self: true, responseStatus: 'declined' }], start: { dateTime: '2026-12-10T13:00:00Z' }, end: { dateTime: '2026-12-10T14:00:00Z' } },
			{ id: '6', summary: 'Férias', start: { date: '2026-12-14' }, end: { date: '2026-12-16' } },
		]);
		expect(lista).toEqual([
			{ id: '1', titulo: 'Dentista', inicio: '2026-12-10 10:00:00', fim: '2026-12-10 11:00:00', dia_inteiro: false },
			{ id: '6', titulo: 'Férias', inicio: '2026-12-14 00:00:00', fim: '2026-12-16 00:00:00', dia_inteiro: true },
		]);
	});

	test('período em RFC 3339, local que pede Meet e link do Meet', () => {
		expect(R.rfc3339('2026-12-10')).toBe('2026-12-10T00:00:00-03:00');
		expect(R.rfc3339('2026-12-10 08:30:00')).toBe('2026-12-10T08:30:00-03:00');
		expect(R.pedeMeet('')).toBe(true);
		expect(R.pedeMeet('Online (Google Meet)')).toBe(true);
		expect(R.pedeMeet('Telefone')).toBe(false);
		expect(R.linkMeet({ hangoutLink: 'https://meet.google.com/x' })).toBe('https://meet.google.com/x');
		expect(R.linkMeet({ conferenceData: { entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/y' }] } })).toBe('https://meet.google.com/y');
		expect(R.linkMeet({})).toBe('');
	});
});

describe('Google Agenda: segurança', () => {
	test('pendências da configuração', () => {
		expect(S.pendencias({})).toEqual(['GOOGLE_AGENDA_CLIENT_ID', 'GOOGLE_AGENDA_CLIENT_SECRET', 'GOOGLE_AGENDA_REDIRECT_URI', 'GOOGLE_AGENDA_CHAVE']);
		expect(S.pendencias({ ...envBase, GOOGLE_AGENDA_REDIRECT_URI: 'http://localhost:3010/google_agenda/retorno' })).toEqual([]);
		expect(S.pendencias({ ...envBase, GOOGLE_AGENDA_REDIRECT_URI: 'x', GOOGLE_AGENDA_CHAVE: 'curta' })).toEqual(['GOOGLE_AGENDA_CHAVE (inválida)']);
	});

	test('cifra e decifra só com o mesmo contexto', () => {
		const v = S.cifrar('ya29.segredo', 'GOOGLE_AGENDA:7', envBase);
		expect(v).toMatch(/^v1\./);
		expect(v).not.toContain('segredo');
		expect(S.decifrar(v, 'GOOGLE_AGENDA:7', envBase)).toBe('ya29.segredo');
		expect(() => S.decifrar(v, 'GOOGLE_AGENDA:8', envBase)).toThrow(/conecte de novo/);
		expect(() => S.decifrar(v, 'GOOGLE_AGENDA:7', { ...envBase, GOOGLE_AGENDA_CHAVE: 'b'.repeat(64) })).toThrow(/outra chave/);
		expect(S.decifrar(v, 'GOOGLE_AGENDA:7', { ...envBase, GOOGLE_AGENDA_CHAVE: 'b'.repeat(64), GOOGLE_AGENDA_CHAVE_ANTERIOR: CHAVE })).toBe('ya29.segredo');
	});

	test('state assinado: confere, recusa alterado e vencido', () => {
		const agora = Date.UTC(2026, 11, 9, 12);
		const st = S.criarState({ cnpj: '12345678000199', usuario: 7, retorno: 'https://sax.exemplo.com.br/general/agenda' }, { agora, env: envBase });
		expect(S.conferirState(st, { agora, env: envBase })).toMatchObject({ cnpj: '12345678000199', usuario: 7, retorno: 'https://sax.exemplo.com.br/general/agenda' });
		const [dados, ass] = st.split('.');
		const outro = Buffer.from(JSON.stringify({ v: 1, c: '1', u: 1, r: '', n: 'x', t: agora / 1000 })).toString('base64url');
		expect(() => S.conferirState(`${outro}.${ass}`, { agora, env: envBase })).toThrow(/não foi emitido/);
		expect(() => S.conferirState(`${dados}.${ass}`, { agora: agora + 16 * 60000, env: envBase })).toThrow(/demorou demais/);
	});

	test('endereço de volta só https ou localhost', () => {
		expect(S.urlSegura('https://sax.exemplo.com.br/general/agenda')).toBe(true);
		expect(S.urlSegura('http://localhost:8098/general/agenda')).toBe(true);
		expect(S.urlSegura('http://sax.exemplo.com.br/')).toBe(false);
		expect(S.urlSegura('javascript:alert(1)')).toBe(false);
	});
});

describe('Google Agenda: OAuth e Calendar contra o simulador', () => {
	let sim;
	let env;
	beforeAll(async () => {
		sim = simulador.criar();
		const porta = await sim.ouvir(0);
		const base = `http://127.0.0.1:${porta}`;
		env = {
			...envBase, GOOGLE_AGENDA_REDIRECT_URI: 'http://localhost:3010/google_agenda/retorno', GOOGLE_AGENDA_AUTH_URL: `${base}/o/oauth2/v2/auth`,
			GOOGLE_AGENDA_TOKEN_URL: `${base}/token`, GOOGLE_AGENDA_REVOKE_URL: `${base}/revoke`, GOOGLE_AGENDA_API_URL: `${base}/calendar/v3`,
		};
	});
	afterAll(() => sim.fechar());

	async function conectar() {
		const url = G.urlAutorizacao({ cnpj: '-', usuario: 1, retorno: '' }, { env });
		expect(url).toContain('access_type=offline');
		expect(url).toContain('code_challenge_method=S256');
		const r = await fetch(url, { redirect: 'manual' });
		const volta = new URL(r.headers.get('location'));
		const dados = S.conferirState(volta.searchParams.get('state'), { env });
		return G.trocarCodigo(volta.searchParams.get('code'), dados, { env });
	}

	test('autoriza, renova, lista, inclui com Meet, altera e exclui', async () => {
		const t = await conectar();
		expect(t.email).toBe(simulador.EMAIL);
		expect(t.renovacao).toBeTruthy();
		const novo = await G.renovar(t.renovacao, { env });
		expect(novo.acesso).not.toBe(t.acesso);
		expect(novo.renovacao).toBe(t.renovacao);

		const hoje = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
		const fim = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
		const ocupados = R.ocupados(await G.listarEventos(novo.acesso, { inicio: R.rfc3339(hoje), fim: R.rfc3339(fim) }, { env }));
		expect(ocupados.map((o) => o.titulo)).toEqual(['Dentista', 'Almoço com fornecedor']);

		const comp = { id: 9, assunto: 'Reunião', local: 'Online', descricao: '', inicio: `${fim} 09:00:00`, fim: `${fim} 09:30:00`, lembrete: null };
		const ev = await G.incluirEvento(novo.acesso, R.corpoEvento(comp, { meet: true }), { meet: true, env });
		expect(R.linkMeet(ev)).toMatch(/^https:\/\/meet\.google\.com\//);
		// o evento do SAX não volta como ocupado
		const depois = R.ocupados(await G.listarEventos(novo.acesso, { inicio: R.rfc3339(hoje), fim: R.rfc3339(`${fim} 23:00:00`) }, { env }));
		expect(depois.some((o) => o.id === ev.id)).toBe(false);
		const alt = await G.alterarEvento(novo.acesso, ev.id, R.corpoEvento({ ...comp, assunto: 'Reunião remarcada' }), { env });
		expect(alt.summary).toBe('Reunião remarcada');
		await G.excluirEvento(novo.acesso, ev.id, { env });
		await expect(G.excluirEvento(novo.acesso, ev.id, { env })).resolves.toBeUndefined(); // já excluído conta como excluído
	});

	test('acesso revogado no Google pede para conectar de novo', async () => {
		const t = await conectar();
		await fetch(`${env.GOOGLE_AGENDA_API_URL.replace('/calendar/v3', '')}/_simular/revogar`, { method: 'POST' });
		await expect(G.listarEventos(t.acesso, { inicio: R.rfc3339('2026-12-01'), fim: R.rfc3339('2026-12-02') }, { env })).rejects.toMatchObject({ reconectar: true, status: 409 });
		await expect(G.renovar(t.renovacao, { env })).rejects.toMatchObject({ reconectar: true });
	});

	test('sem a configuração: 503 com o que falta', () => {
		expect(() => G.urlAutorizacao({ cnpj: '-', usuario: 1 }, { env: {} })).toThrow(/não está configurada.*GOOGLE_AGENDA_CLIENT_ID/);
	});
});

/*
 * Limites da TecnoSpeed no Open Finance: protocolo a cada 6 horas por conta (zerado à meia-noite), bloqueio do botão
 * "Sincronizar" depois de ler o extrato do último protocolo e as mensagens de limite do provedor.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const arquivo = path.join(os.tmpdir(), `of_protocolos_${process.pid}.json`);
process.env.OPEN_FINANCE_PROTOCOLOS_ARQUIVO = arquivo;
const limites = require('../../services/financeiro/open_finance_limites');

const ms = (iso) => Date.parse(iso);

// O serviço carrega o Sequelize e os models: com o cache do Jest frio e as suítes em paralelo, passa dos 5 s do teste
let servico;
beforeAll(() => { servico = require('../../services/financeiro/open_finance_service'); }, 60000);

afterEach(() => jest.restoreAllMocks());
afterAll(() => { try { fs.unlinkSync(arquivo); } catch (e) { /* já removido */ } });

describe('limites do Open Finance', () => {
	test('próximo protocolo: 6 horas depois ou à meia-noite, o que vier antes', () => {
		expect(limites.liberadoEm(ms('2026-11-13T09:00:00-03:00'))).toBe(ms('2026-11-13T15:00:00-03:00'));
		expect(limites.liberadoEm(ms('2026-11-13T21:30:00-03:00'))).toBe(ms('2026-11-14T00:00:00-03:00'));
	});

	test('horários da rotina automática (04:00, 10:00 e 14:00 de Brasília)', () => {
		expect(limites.horarioAutomatico(ms('2026-11-23T11:10:00-03:00'))).toBe(ms('2026-11-23T10:00:00-03:00'));
		expect(limites.horarioAutomatico(ms('2026-11-23T11:10:00-03:00'), { proximo: true })).toBe(ms('2026-11-23T14:00:00-03:00'));
		expect(limites.horarioAutomatico(ms('2026-11-23T02:00:00-03:00'))).toBe(ms('2026-11-22T14:00:00-03:00'));
		expect(limites.horarioAutomatico(ms('2026-11-23T15:00:00-03:00'), { proximo: true })).toBe(ms('2026-11-24T04:00:00-03:00'));
		expect(limites.quandoTexto(ms('2026-11-24T04:00:00-03:00'), ms('2026-11-23T15:00:00-03:00'))).toBe('amanhã às 04:00');
	});

	test('pausa depois de recusa do provedor: credencial 1 h, consentimento 6 h, o resto 30 min; protocolo novo encerra', () => {
		const agora = ms('2026-11-23T11:00:00-03:00');
		jest.spyOn(Date, 'now').mockReturnValue(agora);
		expect(limites.registrarFalha('PAUSA1', { status: 401, motivo: 'CNPJ ou TOKEN incorretos' }, 'BANK', agora)).toBe(agora + 60 * 60 * 1000);
		expect(limites.registrarFalha('PAUSA2', { status: 404, motivo: 'openfinanceId e openfinanceContaId' }, 'BANK', agora)).toBe(agora + 6 * 60 * 60 * 1000);
		expect(limites.registrarFalha('PAUSA3', { status: 503, motivo: 'Erro ao validar licença do usuário' }, 'BANK', agora)).toBe(agora + 30 * 60 * 1000);
		expect(limites.pausa('PAUSA1', 'BANK', agora)).toMatchObject({ status: 401, motivo: 'CNPJ ou TOKEN incorretos' });
		expect(limites.pausa('PAUSA3', 'BANK', agora + 31 * 60 * 1000)).toBeNull();
		limites.registrarProtocolo('PAUSA1', { uniqueId: 'U9', emMs: agora });
		expect(limites.pausa('PAUSA1', 'BANK', agora)).toBeNull();
	});

	test('reconhece as recusas de limite do provedor', () => {
		expect(limites.ehLimiteProtocolo('Unprocessable Entity - É necessário aguardar 6 horas entre as requisições.')).toBe(true);
		expect(limites.ehLimitePorMinuto('Unprocessable Entity - Limite de 3 chamadas por minuto atingido.')).toBe(true);
		expect(limites.ehLimiteProtocolo('Openfinance na função BANK não disponível. Status atual: PENDENTE_VALIDACAO')).toBe(false);
	});

	test('guarda o protocolo em arquivo e libera a sincronização até o extrato ser lido', () => {
		// A gravação descarta protocolos antigos em relação ao relógio: fixa a data para o teste não vencer
		jest.spyOn(Date, 'now').mockReturnValue(ms('2026-11-13T09:30:00-03:00'));
		const em = ms('2026-11-13T09:00:00-03:00');
		limites.registrarProtocolo('HASH1', { uniqueId: 'U1', emMs: em });
		expect(limites.ultimoProtocolo('HASH1')).toEqual({ em, uniqueId: 'U1', proximo: ms('2026-11-13T15:00:00-03:00') });
		const agora = ms('2026-11-13T10:00:00-03:00');
		// Ainda não sincronizou depois do protocolo: liberada
		expect(limites.situacaoSincronizacao({ hash: 'HASH1', of_situacao: 'O', of_ultima_sinc: '2026-11-13 08:00' }, agora).liberada).toBe(true);
		// Sincronizou logo depois do protocolo (dados ainda processando): liberada
		expect(limites.situacaoSincronizacao({ hash: 'HASH1', of_situacao: 'O', of_ultima_sinc: '2026-11-13 09:05' }, agora).liberada).toBe(true);
		// Sincronização com erro: liberada para tentar de novo
		expect(limites.situacaoSincronizacao({ hash: 'HASH1', of_situacao: 'E', of_ultima_sinc: '2026-11-13 09:40' }, agora).liberada).toBe(true);
		// Extrato do protocolo já lido: bloqueada até 15:00
		const sit = limites.situacaoSincronizacao({ hash: 'HASH1', situacao: 'O', ultima_sinc: '2026-11-13 09:40:12' }, agora);
		expect(sit.liberada).toBe(false);
		expect(sit.proxima).toBe('2026-11-13T15:00:00-03:00');
		expect(sit.mensagem).toMatch(/hoje às 15:00/);
		// Depois da hora liberada: liberada de novo
		expect(limites.situacaoSincronizacao({ hash: 'HASH1', situacao: 'O', ultima_sinc: '2026-11-13 09:40:12' }, ms('2026-11-13T15:01:00-03:00')).liberada).toBe(true);
	});

	test('conta sem protocolo registrado fica liberada', () => {
		expect(limites.situacaoSincronizacao({ hash: 'OUTRA', of_situacao: 'O', of_ultima_sinc: '2026-11-13 09:40' }).liberada).toBe(true);
	});

	test('provedor: limite por minuto espera e tenta de novo; limite de 6 horas vira 429 sem repetir', async () => {
		const contexto = require('../../utils/contexto_requisicao');
		const fetchOriginal = globalThis.fetch;
		const esperaOriginal = limites.ESPERA_LIMITE_MS;
		Object.assign(process.env, { OPEN_FINANCE_URL: 'https://provedor.falso/api/v1', OPEN_FINANCE_CNPJSH: '1', OPEN_FINANCE_TOKENSH: 'x' });
		limites.ESPERA_LIMITE_MS = 10;
		const chamadas = [];
		const resp = (status, corpo) => ({ ok: status < 300, status, text: async () => JSON.stringify(corpo) });
		globalThis.fetch = async (url, op) => {
			chamadas.push(`${op.method} ${url}`);
			if (op.method === 'POST') return resp(422, { message: 'Unprocessable Entity', errors: [{ internalCode: 4005, message: 'É necessário aguardar 6 horas entre as requisições.' }] });
			return chamadas.length === 1 ? resp(422, { message: 'Unprocessable Entity', errors: [{ internalCode: 4005, message: 'Limite de 3 chamadas por minuto atingido.' }] }) : resp(200, { ok: 1 });
		};
		const avisos = jest.spyOn(console, 'warn').mockImplementation(() => {});
		const erros = jest.spyOn(console, 'error').mockImplementation(() => {});
		try {
			await new Promise((ok, falha) => contexto.executar({ empresa: { prefixo: 'teste', ip: '127.0.0.1', cnpj: '1' } }, () => (async () => {
				const { chamar } = servico._interno;
				expect(await chamar('GET', '/statement/openfinance/U/paginated?page=1', '1')).toEqual({ ok: 1 });
				expect(chamadas).toHaveLength(2);
				await expect(chamar('POST', '/statement/openfinance', '1', {})).rejects.toMatchObject({ status: 429, limiteProtocolo: true });
				expect(chamadas).toHaveLength(3);
				expect(erros).not.toHaveBeenCalled();
			})().then(ok, falha)));
		} finally {
			globalThis.fetch = fetchOriginal;
			limites.ESPERA_LIMITE_MS = esperaOriginal;
			avisos.mockRestore();
			erros.mockRestore();
		}
	});

	test('fila da consulta paginada espera o intervalo entre chamadas', async () => {
		const inicio = Date.now();
		await limites.aguardarVez('teste', 150);
		await limites.aguardarVez('teste', 150);
		await limites.aguardarVez('teste', 150);
		expect(Date.now() - inicio).toBeGreaterThanOrEqual(270);
	});
});

/*
 * Documentos fiscais recebidos — cliente HTTPS com TLS mútuo, distribuição e manifestação contra o SIMULADOR da SEFAZ
 * (demo/sefaz_dfe_simulado.js em porta aleatória; nunca a SEFAZ real) e um banco em memória no lugar do MySQL:
 *   - trava DFE_LIBERADO (endereço que não é local é recusado), certificado de cliente obrigatório, 500 repetido só na
 *     distribuição, log de cada chamada;
 *   - distribuição por NSU: 138 até ultNSU = maxNSU, depois espera de 1 h; 137; 656 grava o bloqueio e não deixa consultar
 *     de novo; trava de uma consulta por vez; empresa do desktop, com Qive ou sem certificado não consulta;
 *   - gravação em nfe_destinadas (uma linha por empresa + tipo + chave), XML comprimido, cancelamento (110111) e CT-e com
 *     os documentos transportados;
 *   - manifestação: ciência → 2, conclusivas, 573 duplicidade conta como registrada, justificativa, evento do CT-e,
 *     eve_manifesto com usuário e origem WEB; XML completo só depois da ciência.
 * Rodar: npx jest test/fiscal/dfe_distribuicao
 */
jest.mock('../../services/fiscal/dfe/banco', () => require('./dfe_banco_memoria').criar());
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../services/fiscal/dfe/log', () => ({ registrar: jest.fn(async () => {}), consultasPorChaveNaUltimaHora: jest.fn(async () => 0), mascarar: (t) => t }));

const banco = require('../../services/fiscal/dfe/banco');
const logDfe = require('../../services/fiscal/dfe/log');
const certificado = require('../../services/fiscal/dfe/certificado');
const cliente = require('../../services/fiscal/dfe/cliente');
const soap = require('../../services/fiscal/dfe/soap');
const configuracao = require('../../services/fiscal/dfe/configuracao');
const distribuicao = require('../../services/fiscal/dfe/distribuicao');
const manifestacao = require('../../services/fiscal/dfe/manifestacao');
const simulador = require('../../demo/sefaz_dfe_simulado');

const CNPJ = '11222333000181';
let sim;
let env;
let cert;

function conf(extra = {}) {
	return {
		filial: 1, nome: 'Empresa teste', cnpj: CNPJ, uf: 'PR', cUF: 41, processadoPor: 'WEB', ambiente: 2, agendado: true, consultarCte: true,
		prazosReduzidos: false, prazoConclusivaDias: null, qiveAtiva: false, certificado: { titular: 'X', serie: 'S1', validade: new Date(Date.now() + 86400000 * 100) },
		cifrado: { pfx: 'cifrado', senha: 'cifrada' }, nfe: { ultNsu: '0', maxNsu: '0' }, cte: { ultNsu: '0', maxNsu: '0' }, ...extra,
	};
}

beforeAll(async () => {
	sim = simulador.criar();
	await sim.ouvir(0);
	env = { ...sim.env() };
	const f = certificado.gerarFicticio({ cnpj: CNPJ, senha: 'x', bits: 1024 });
	cert = certificado.abrir(f.pfx, 'x');
	jest.spyOn(configuracao, 'certificadoAberto').mockImplementation(() => cert);
	jest.spyOn(configuracao, 'travar').mockImplementation(async () => true);
	jest.spyOn(configuracao, 'soltar').mockImplementation(async () => {});
	jest.spyOn(configuracao, 'gravarNsu').mockImplementation(async () => {});
});
afterAll(() => sim.fechar());
beforeEach(() => {
	sim.reiniciar();
	banco.limpar();
	jest.clearAllMocks();
	configuracao.travar.mockImplementation(async () => true);
	configuracao.certificadoAberto.mockImplementation(() => cert);
});

const opcoes = (extra = {}) => ({ env, ...extra });

describe('cliente HTTPS (TLS mútuo) e trava DFE_LIBERADO', () => {
	test('sem DFE_LIBERADO=S nenhuma chamada sai da máquina', async () => {
		await expect(cliente.chamar('https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx', '<x/>', 'a', { certificado: cert, env: {} }))
			.rejects.toMatchObject({ desligado: true });
		expect(cliente.chamadaPermitida('https://hom1.nfe.fazenda.gov.br/x', {})).toBe(false);
		expect(cliente.chamadaPermitida('https://hom1.nfe.fazenda.gov.br/x', { DFE_LIBERADO: 'S' })).toBe(true);
		expect(cliente.chamadaPermitida('https://127.0.0.1:3092/x', {})).toBe(true);
	});

	test('o simulador recusa a conexão sem certificado de cliente (403)', async () => {
		const https = require('https');
		const status = await new Promise((resolve) => {
			const req = https.request(`${sim.urls().NFE_DIST}`, { method: 'POST', rejectUnauthorized: false }, (res) => { res.resume(); resolve(res.statusCode); });
			req.end('<x/>');
		});
		expect(status).toBe(403);
	});

	test('500 na distribuição é repetido uma vez e registrado no log; evento não é repetido', async () => {
		await new Promise((r) => { const req = require('https').request(`${sim.url}/_simulador/config`, { method: 'POST', rejectUnauthorized: false }, (res) => { res.resume(); res.on('end', r); }); req.end(JSON.stringify({ falhar500: true })); });
		await expect(cliente.chamar(sim.urls().NFE_DIST, soap.distNFe({ ambiente: 2, uf: 41, cnpj: CNPJ, ultNsu: 0 }), soap.ACOES.NFE_DIST, { certificado: cert, env, repetir: true }))
			.rejects.toThrow(/HTTP 500/);
		expect(logDfe.registrar).toHaveBeenCalledTimes(2);
		logDfe.registrar.mockClear();
		await expect(cliente.chamar(sim.urls().NFE_EVENTO, '<x/>', 'a', { certificado: cert, env })).rejects.toThrow(/HTTP 500/);
		expect(logDfe.registrar).toHaveBeenCalledTimes(1);
	});
});

describe('distribuição por NSU', () => {
	test('NF-e: grava os documentos, para em ultNSU = maxNSU e marca a espera de 1 hora', async () => {
		const r = await distribuicao.consultar(conf(), 'NFE', opcoes());
		expect(r).toMatchObject({ tipo: 'NFE', lotes: 1, cStat: 138, ult_nsu: '14', max_nsu: '14' });
		expect(r.novos).toBe(13);
		expect(r.cancelados).toBe(1);
		expect(r.proxima).toBeTruthy();
		const nsu = configuracao.gravarNsu.mock.calls[0];
		expect(nsu[1]).toBe('NFE');
		expect(nsu[2]).toMatchObject({ ultNsu: '14', maxNsu: '14', continuar: false });
		const docs = banco.tabela('nfe_destinadas');
		expect(docs.filter((d) => d.EMPRESA === 1 && d.TIPO_NFE === 'NFE')).toHaveLength(13);
		expect(docs.filter((d) => d.SITUACAO_NFE === 'C')).toHaveLength(1);
		// as duas completas vão também para nfe_destinadas.XML (o "Faturar" do desktop usa), os resumos não
		expect(docs.filter((d) => d.XML)).toHaveLength(2);
		expect(banco.tabela('dfe_documento_xml').filter((x) => x.TIPO === 'COMPLETO')).toHaveLength(2);
		expect(banco.tabela('dfe_documento_xml').filter((x) => x.TIPO === 'RESUMO')).toHaveLength(11);
	});

	test('lotes de 50: continua enquanto ultNSU < maxNSU', async () => {
		const d = sim.destinatario(CNPJ);
		const base = d.docs.nfe[3];
		for (let i = 0; i < 60; i += 1) {
			const doc = { ...base, numero: 2000 + i, chave: simulador.chave({ uf: base.emit.uf, data: base.emissao, cnpj: base.emit.cnpj, numero: 2000 + i }) };
			d.filas.NFE.push({ schema: 'resNFe_v1.01.xsd', xml: () => simulador.resNFe(doc), chave: doc.chave, nsu: d.filas.NFE.length + 1 });
		}
		const r = await distribuicao.consultar(conf(), 'NFE', opcoes());
		expect(r.lotes).toBe(2);
		expect(r.ult_nsu).toBe('74');
		expect(r.novos).toBe(73);
	});

	test('137 (nada novo): não grava nada e espera 1 hora', async () => {
		const r = await distribuicao.consultar(conf({ nfe: { ultNsu: '14', maxNsu: '14' } }), 'NFE', opcoes());
		expect(r).toMatchObject({ cStat: 137, novos: 0 });
		expect(configuracao.gravarNsu.mock.calls[0][2].proxima).toBeInstanceOf(Date);
		expect(banco.tabela('nfe_destinadas')).toHaveLength(0);
	});

	test('656: grava o bloqueio; com o bloqueio gravado a consulta seguinte é recusada (429) sem chamar a SEFAZ', async () => {
		await new Promise((r) => { const req = require('https').request(`${sim.url}/_simulador/config`, { method: 'POST', rejectUnauthorized: false }, (res) => { res.resume(); res.on('end', r); }); req.end(JSON.stringify({ bloquear656: true })); });
		const r = await distribuicao.consultar(conf(), 'NFE', opcoes());
		expect(r.cStat).toBe(656);
		expect(r.bloqueio).toBeTruthy();
		const chamadas = sim.estado.chamadas.length;
		await expect(distribuicao.consultar(conf({ nfe: { ultNsu: '0', maxNsu: '0', bloqueio: new Date() } }), 'NFE', opcoes())).rejects.toMatchObject({ status: 429 });
		expect(sim.estado.chamadas.length).toBe(chamadas);
	});

	test('uma consulta por vez por empresa; desktop, Qive e sem certificado não consultam', async () => {
		configuracao.travar.mockImplementation(async () => false);
		await expect(distribuicao.consultar(conf(), 'NFE', opcoes())).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/em andamento/) });
		await expect(distribuicao.consultar(conf({ processadoPor: 'DESKTOP' }), 'NFE', opcoes())).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/SAX desktop/) });
		await expect(distribuicao.consultar(conf({ qiveAtiva: true }), 'NFE', opcoes())).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Qive/) });
		await expect(distribuicao.consultar(conf({ certificado: null }), 'NFE', opcoes())).rejects.toMatchObject({ status: 422 });
	});

	test('a mesma chave em outra empresa grava outra linha (unicidade por empresa, tipo e chave)', async () => {
		await distribuicao.consultar(conf(), 'NFE', opcoes());
		await distribuicao.consultar(conf({ filial: 2 }), 'NFE', opcoes());
		const docs = banco.tabela('nfe_destinadas');
		const chave = docs[0].CHAVE_NFE;
		expect(docs.filter((d) => d.CHAVE_NFE === chave).map((d) => d.EMPRESA).sort()).toEqual([1, 2]);
	});

	test('CT-e: grava os CT-e completos, as NF-e transportadas e o cancelamento', async () => {
		const r = await distribuicao.consultar(conf(), 'CTE', opcoes());
		expect(r).toMatchObject({ cStat: 138, novos: 6, cancelados: 1 });
		const ctes = banco.tabela('nfe_destinadas').filter((d) => d.TIPO_NFE === 'CTE');
		expect(ctes[0]).toMatchObject({ ENT_SAI: 'E', CNPJ_DESTINATARIO: CNPJ, CST: '00', IMPORTOU_XML: 'S' });
		expect(banco.tabela('cte_destinadas_documentos').length).toBeGreaterThanOrEqual(10);
	});
});

describe('manifestação', () => {
	async function carregar() {
		await distribuicao.consultar(conf(), 'NFE', opcoes());
		return banco.tabela('nfe_destinadas').map((d) => ({ id: d.ID, tipo: d.TIPO_NFE, chave: d.CHAVE_NFE, situacao: d.SITUACAO_NFE || 'A', situacao_manifesto: d.SITUACAO_MANIFESTO }));
	}

	test('ciência registra (135), grava eve_manifesto com usuário e origem WEB e passa a situação para 2', async () => {
		const docs = await carregar();
		const alvo = docs.filter((d) => d.situacao === 'A').slice(2, 4);
		const r = await manifestacao.manifestar(conf(), alvo, 210210, '', opcoes({ usuario: 7 }));
		expect(r).toMatchObject({ registrados: 2, recusados: 0 });
		const eventos = banco.tabela('eve_manifesto');
		expect(eventos).toHaveLength(2);
		expect(eventos[0]).toMatchObject({ EVENTO: 210210, STATUS: 135, USUARIO_ID: 7, ORIGEM: 'WEB' });
		expect(banco.tabela('xml_manifesto_nfe')).toHaveLength(2);
		expect(banco.tabela('nfe_destinadas').find((d) => d.ID === alvo[0].id).SITUACAO_MANIFESTO).toBe(2);
		expect(sim.estado.eventos).toHaveLength(2);
	});

	test('573 (o evento já estava na SEFAZ) conta como registrado', async () => {
		const docs = await carregar();
		const alvo = [docs[3]];
		await manifestacao.manifestar(conf(), alvo, 210200, '', opcoes());
		const r = await manifestacao.manifestar(conf(), [{ ...alvo[0], situacao_manifesto: 0 }], 210200, '', opcoes());
		expect(r.resultados[0]).toMatchObject({ ok: true, mensagem: expect.stringMatching(/já estava registrado/) });
	});

	test('operação não realizada: justificativa obrigatória (422); com ela, situação 4', async () => {
		const docs = await carregar();
		await expect(manifestacao.manifestar(conf(), [docs[4]], 210240, 'curta', opcoes())).rejects.toMatchObject({ status: 422 });
		const r = await manifestacao.manifestar(conf(), [docs[4]], 210240, 'Mercadoria devolvida no ato da entrega', opcoes());
		expect(r.registrados).toBe(1);
		expect(banco.tabela('nfe_destinadas').find((d) => d.ID === docs[4].id).SITUACAO_MANIFESTO).toBe(4);
		expect(banco.tabela('eve_manifesto')[0].JUSTIFICATIVA).toBe('Mercadoria devolvida no ato da entrega');
	});

	test('nota cancelada e conclusiva repetida voltam recusadas com o motivo, sem chamar a SEFAZ', async () => {
		const docs = await carregar();
		const cancelada = docs.find((d) => d.situacao === 'C');
		const r = await manifestacao.manifestar(conf(), [cancelada, { ...docs[5], situacao_manifesto: 1 }], 210200, '', opcoes());
		expect(r.registrados).toBe(0);
		expect(r.resultados.map((x) => x.mensagem).join(' ')).toMatch(/cancelado.*conclusiva/s);
		expect(sim.estado.eventos).toHaveLength(0);
	});

	test('XML completo: antes da ciência pede a ciência (409); depois da ciência baixa e grava (nfe_destinadas.XML também)', async () => {
		const docs = await carregar();
		const alvo = docs.find((d) => d.situacao === 'A' && !banco.tabela('dfe_documento_xml').some((x) => x.NFE_DESTINADAS_ID === d.id && x.TIPO === 'COMPLETO'));
		await expect(distribuicao.xmlCompleto(conf(), alvo, opcoes())).rejects.toMatchObject({ status: 409, precisaCiencia: true });
		await manifestacao.manifestar(conf(), [alvo], 210210, '', opcoes());
		const r = await distribuicao.xmlCompleto(conf(), { ...alvo, situacao_manifesto: 2 }, opcoes());
		expect(r.baixado).toBe(true);
		expect(r.xml).toContain('<nfeProc');
		const linha = banco.tabela('nfe_destinadas').find((d) => d.ID === alvo.id);
		expect(linha.XML).toContain('<nfeProc');
		expect(linha.IMPORTOU_XML).toBe('S');
	});

	test('XML completo respeita o limite de 20 consultas por chave por hora', async () => {
		const docs = await carregar();
		logDfe.consultasPorChaveNaUltimaHora.mockResolvedValueOnce(20);
		await expect(distribuicao.xmlCompleto(conf(), { ...docs[5], situacao_manifesto: 2 }, opcoes())).rejects.toMatchObject({ status: 429 });
	});

	test('CT-e: desacordo (610110) na SEFAZ autorizadora, situação 3', async () => {
		await distribuicao.consultar(conf(), 'CTE', opcoes());
		const cte = banco.tabela('nfe_destinadas').filter((d) => d.TIPO_NFE === 'CTE' && d.SITUACAO_NFE !== 'C')[0];
		const r = await manifestacao.manifestar(conf(), [{ id: cte.ID, tipo: 'CTE', chave: cte.CHAVE_NFE, situacao: 'A', situacao_manifesto: 0 }], 610110, 'Valor do frete diferente da tabela', opcoes());
		expect(r.registrados).toBe(1);
		expect(banco.tabela('nfe_destinadas').find((d) => d.ID === cte.ID).SITUACAO_MANIFESTO).toBe(3);
		expect(sim.estado.eventos[0]).toMatchObject({ tipo: 'CTE', tpEvento: 610110 });
	});

	test('CT-e de UF sem endereço do evento configurado: recusado com a orientação', async () => {
		const r = await manifestacao.manifestar(conf(), [{ id: 1, tipo: 'CTE', chave: `31${'1'.repeat(42)}`, situacao: 'A', situacao_manifesto: 0 }], 610110, 'Valor do frete diferente da tabela', { env: {} });
		expect(r.resultados[0].mensagem).toMatch(/DFE_URL_CTE_EVENTO_MG_HOMOLOGACAO/);
	});

	test('evento de manifestação que chega pela distribuição entra em eve_manifesto (origem SEFAZ) uma vez', async () => {
		await distribuicao.consultar(conf(), 'NFE', opcoes());
		const doc = banco.tabela('nfe_destinadas')[2];
		const reg = { tipo: 'NFE', especie: 'evento', chave: doc.CHAVE_NFE, tpEvento: 210200, cStat: 135, protocolo: '123', dataEvento: '2026-11-29 10:00:00', autorCnpj: CNPJ };
		await distribuicao.gravarEvento(conf(), reg, '<x/>', null);
		await distribuicao.gravarEvento(conf(), reg, '<x/>', null);
		expect(banco.tabela('eve_manifesto').filter((e) => e.ORIGEM === 'SEFAZ')).toHaveLength(1);
		expect(banco.tabela('nfe_destinadas')[2].SITUACAO_MANIFESTO).toBe(1);
	});
});

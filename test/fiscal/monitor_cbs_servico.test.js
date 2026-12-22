/*
 * Monitor interno da CBS — montagem com a leitura e a Xkey simuladas: servidor próprio sem leitura, erro e tempo por
 * empresa, cache de 10 min e ?atualizar, no máximo 4 empresas lidas por vez, em_andamento quando passa da espera; e a
 * leitura técnica sem nenhum valor em R$, chave de nota ou dado de cliente/fornecedor.
 * Rodar: npx jest test/fiscal/monitor_cbs_servico
 */
process.env.MULTI_EMPRESA = 'S';
jest.mock('../../services/geral/empresa_cnpj', () => ({ localizar: jest.fn(), normalizarCnpj: (v) => String(v || '').replace(/\D/g, '') }));
jest.mock('../../services/fiscal/monitor_cbs/leitura', () => ({ ler: jest.fn() }));
jest.mock('../../services/fiscal/credito_ibscbs/cliente', () => ({ liberado: jest.fn(() => true) }));
const empresas = require('../../services/geral/empresa_cnpj');
const leitura = require('../../services/fiscal/monitor_cbs/leitura');
const contexto = require('../../utils/contexto_requisicao');
const monitor = require('../../services/fiscal/monitor_cbs/monitor');

const LIDA = { script: { faltando: [] }, raizes: [], formatos_novos: [], semaforo: null };
const item = (n, o = {}) => ({ cnpj: `1122233300${String(n).padStart(4, '0')}`, nome: `Empresa ${n}`, servidor_proprio: false, ...o });

beforeEach(() => {
	monitor._configurar({ limpar: true, concorrencia: 4, limiteMs: 10000, cacheMs: 600000, espacoXkeyMs: 0 });
	empresas.localizar.mockImplementation(async (cnpj) => ({ cnpj, prefixo: `p${cnpj.slice(-2)}`, ip: '10.0.0.1', urlApi: null }));
	leitura.ler.mockResolvedValue(LIDA);
	jest.spyOn(console, 'error').mockImplementation(() => {});
});

test('servidor próprio (na lista da MaestriaTech ou com url_node): NAO_MONITORADA, sem ler o banco', async () => {
	empresas.localizar.mockImplementation(async (cnpj) => ({ cnpj, prefixo: 'cli', ip: null, urlApi: cnpj.endsWith('2') ? 'https://api.cliente.com.br' : null }));
	const r = await monitor.montar([item(1, { servidor_proprio: true }), item(2), item(3)]);
	const porNome = Object.fromEntries(r.empresas.map((e) => [e.nome, e]));
	expect(porNome['Empresa 1']).toMatchObject({ situacao: 'NAO_MONITORADA', servidor_proprio: true, situacao_rotulo: 'Servidor próprio: não monitorada' });
	expect(porNome['Empresa 2']).toMatchObject({ situacao: 'NAO_MONITORADA', servidor_proprio: true, prefixo: 'cli' });
	expect(empresas.localizar).not.toHaveBeenCalledWith(item(1).cnpj);
	expect(leitura.ler).toHaveBeenCalledTimes(1);
	expect(r.resumo).toMatchObject({ nao_monitorada: 2 });
});

test('cada empresa é lida no banco dela (contexto da empresa localizada)', async () => {
	const vistos = [];
	leitura.ler.mockImplementation(async () => { vistos.push(contexto.atual().empresa.prefixo); return LIDA; });
	await monitor.montar([item(11), item(12)]);
	expect(vistos.sort()).toEqual(['p11', 'p12']);
});

test('erro ao ler, erro na MaestriaTech ou passou de 10 s: ERRO "Não foi possível ler" só daquela empresa', async () => {
	monitor._configurar({ limiteMs: 50 });
	empresas.localizar.mockImplementation(async (cnpj) => {
		if (cnpj.endsWith('3')) throw Object.assign(new Error('Muitas consultas em pouco tempo.'), { status: 503 });
		return { cnpj, prefixo: `p${cnpj.slice(-1)}`, ip: '10.0.0.1' };
	});
	leitura.ler.mockImplementation(async () => {
		const p = contexto.atual().empresa.prefixo;
		if (p === 'p1') throw new Error('ER_ACCESS_DENIED');
		if (p === 'p2') await new Promise((ok) => { setTimeout(ok, 200); });
		return LIDA;
	});
	const r = await monitor.montar([item(1), item(2), item(3), item(4)]);
	const porNome = Object.fromEntries(r.empresas.map((e) => [e.nome, e]));
	expect(porNome['Empresa 1']).toMatchObject({ situacao: 'ERRO', situacao_rotulo: 'Não foi possível ler', motivos: ['Não foi possível ler: erro ao ler o banco'] });
	expect(porNome['Empresa 2'].motivos[0]).toMatch(/^Não foi possível ler: o banco não respondeu/);
	expect(porNome['Empresa 3']).toMatchObject({ situacao: 'ERRO', motivos: ['Não foi possível ler: Muitas consultas em pouco tempo.'] });
	expect(porNome['Empresa 4'].situacao).toBe('NAO_USA');
	expect(r.resumo.erro).toBe(3);
});

test('cache de 10 min: a segunda consulta não lê de novo; atualizar lê', async () => {
	const lista = [item(1), item(2)];
	const a = await monitor.montar(lista);
	expect(a.em_cache).toBe(false);
	expect(leitura.ler).toHaveBeenCalledTimes(2);
	const b = await monitor.montar(lista);
	expect(b.em_cache).toBe(true);
	expect(leitura.ler).toHaveBeenCalledTimes(2);
	const c = await monitor.montar(lista, { atualizar: true });
	expect(c.em_cache).toBe(false);
	expect(leitura.ler).toHaveBeenCalledTimes(4);
	monitor._configurar({ cacheMs: 0 });
	await monitor.montar(lista);
	expect(leitura.ler).toHaveBeenCalledTimes(6);
});

test('no máximo 4 empresas lidas ao mesmo tempo', async () => {
	let agora = 0;
	let maximo = 0;
	leitura.ler.mockImplementation(async () => {
		agora += 1; maximo = Math.max(maximo, agora);
		await new Promise((ok) => { setTimeout(ok, 10); });
		agora -= 1;
		return LIDA;
	});
	const r = await monitor.montar(Array.from({ length: 10 }, (_, i) => item(i + 1)));
	expect(r.empresas).toHaveLength(10);
	expect(maximo).toBe(4);
});

test('passou da espera: em_andamento com o progresso, e a leitura termina em segundo plano', async () => {
	leitura.ler.mockImplementation(async () => {
		if (contexto.atual().empresa.prefixo === 'p02') await new Promise((ok) => { setTimeout(ok, 80); });
		return LIDA;
	});
	const lista = [item(1), item(2)];
	const r = await monitor.montar(lista, { esperarMs: 20 });
	expect(r).toMatchObject({ em_andamento: true, progresso: { lidas: 1, total: 2 } });
	expect(r.empresas).toHaveLength(1);
	await new Promise((ok) => { setTimeout(ok, 120); });
	const s = await monitor.montar(lista, { esperarMs: 20 });
	expect(s).toMatchObject({ em_andamento: false, em_cache: true, progresso: { lidas: 2, total: 2 } });
	expect(leitura.ler).toHaveBeenCalledTimes(2);
});

test('filtros escolhem as empresas devolvidas sem mudar o resumo', async () => {
	leitura.ler.mockImplementation(async () => (contexto.atual().empresa.prefixo === 'p01' ? { ...LIDA, script: { faltando: ['script_painel_cbs'] } } : LIDA));
	const r = await monitor.montar([item(1), item(2)], { situacao: 'ACAO_XKEY' });
	expect(r.empresas.map((e) => e.nome)).toEqual(['Empresa 1']);
	expect(r.resumo).toMatchObject({ acao_xkey: 1, nao_usa: 1 });
});

describe('leitura técnica sem valores (decisão 5)', () => {
	const real = jest.requireActual('../../services/fiscal/monitor_cbs/leitura');
	const configuracao = require('../../services/fiscal/credito_ibscbs/configuracao');
	const painelEstrutura = require('../../services/fiscal/painel_cbs/estrutura');
	const painelConsulta = require('../../services/fiscal/painel_cbs/consulta');
	const credencialEstrutura = require('../../services/fiscal/credencial_cbs/estrutura');
	const validacao = require('../../services/fiscal/credencial_cbs/validacao');
	const b = require('../../services/fiscal/dfe/banco');

	test('nenhum campo de valor, chave de nota, fornecedor ou credencial na resposta', async () => {
		jest.spyOn(painelEstrutura, 'estrutura').mockResolvedValue({ tabelas: true, creditos: true, debitos: true, darf: true, pagamentos: true });
		jest.spyOn(credencialEstrutura, 'existe').mockResolvedValue(true);
		jest.spyOn(configuracao, 'listar').mockResolvedValue([{
			base: '11222333', nome: 'Exemplo', filiais: [{ filial: 1, nome: 'Matriz' }],
			linha: { CLIENT_ID: 'cifrado-id', CLIENT_SECRET: 'cifrado-segredo', AMBIENTE: 'PRODUCAO', AGENDADO: 'S', CREDENCIAL_EM: '2026-12-01 10:00:00', CREDENCIAL_TESTE: 'ACEITA', CREDENCIAL_TESTADA_EM: '2026-12-20 10:00:00', CREDENCIAL_VALIDADE: '2027-06-30', PRODUCAO_CONFIRMADA_EM: '2026-12-02 10:00:00' },
		}]);
		jest.spyOn(painelConsulta, 'estadoBuscas').mockResolvedValue(new Map([['11222333', {
			DEBITOS: { ultima: '2026-12-22 05:50:00', dias: 0, usadas: 1, concluidasHoje: 1, abertasHoje: 0, falhasHoje: 1, falhasAutomaticasHoje: 1, falha: { em: '2026-12-22 05:00:00', mensagem: 'A Receita respondeu com erro 503.' } },
		}]]));
		jest.spyOn(validacao, 'resumos').mockResolvedValue(new Map([['11222333', { id: 7, situacao: 'CONCLUIDA', situacao_rotulo: 'Concluída', iniciada_em: 'x', concluida_em: '2026-12-20 11:00:00' }]]));
		// O painel completo traz valores, fornecedores e DARFs: do semáforo só os totais saem
		jest.spyOn(painelConsulta, 'montar').mockResolvedValue({
			resumo: { criticos: 1, atencao: 0, em_dia: 2 },
			empresas: [{ debitos: { saldo_devedor: 1234.56 }, creditos: { a_apropriar: 99.9, travado: { fornecedores: [{ nome: 'Fornecedor Fictício', cnpj: '99.888.777/0001-66', valor: 10 }] } }, darf: { vencidos: [{ total: 50 }] } }],
		});
		jest.spyOn(b, 'consultar').mockImplementation(async (sql) => {
			// Fase 3: documentos por mês de apuração (só contagens) e as filiais da raiz para a contratação
			if (/credito_ibscbs_oficial/.test(sql)) return [{ base: '11222333', periodo: '2026-12-01', n: 3 }, { base: '11222333', periodo: '2026-11-01', n: 5 }];
			if (/debito_cbs_oficial/.test(sql)) return [{ base: '11222333', periodo: '2026-12-01', n: 2 }];
			if (/\.empresas/.test(sql)) return [{ cnpj: '11222333000181' }];
			return [{ api: 'DEBITOS', caminho: 'apuracao[].debitos[].cbs.novo', primeira_vez: '2026-12-20 06:00:00', ultima_vez: '2026-12-21 06:00:00', exemplo: '123.45' }];
		});
		empresas.localizar.mockResolvedValue({ cnpj: '11222333000181', modulos: ['apuracao_cbs'] });

		const r = await new Promise((ok, falha) => contexto.executar({ empresa: { cnpj: '11222333000181', prefixo: 'exemplo', ip: '10.0.0.1' } }, () => real.ler({ agora: { data: '2026-12-22', hora: '09:00', completo: '2026-12-22 09:00:00' } }).then(ok, falha)));
		expect(r.semaforo).toEqual({ criticos: 1, atencao: 0, em_dia: 2 });
		expect(r.raizes[0]).toMatchObject({ base: '11222333', credencial: 'ACEITA', validade: '2027-06-30', credencial_dias: 21, ambiente: 'PRODUCAO', agendado: true, validacao: { situacao: 'CONCLUIDA', concluida_em: '2026-12-20 11:00:00' } });
		expect(r.raizes[0].apis.find((a) => a.api === 'DEBITOS')).toEqual({ api: 'DEBITOS', ultima_concluida: '2026-12-22 05:50:00', dias_sem_busca: 0, ultima_falha: { em: '2026-12-22 05:00:00', mensagem: 'A Receita respondeu com erro 503.' }, falhas_hoje: 1, usadas_hoje: 1 });
		expect(r.raizes[0]).toMatchObject({
			contratada: 'S',
			documentos: { mes_anterior: { periodo: '2026-11', creditos: 5, debitos: 0, quantidade: 5 }, mes_atual: { periodo: '2026-12', creditos: 3, debitos: 2, quantidade: 5 } },
		});
		expect(r.formatos_novos).toEqual([{ api: 'DEBITOS', caminho: 'apuracao[].debitos[].cbs.novo', primeira_vez: '2026-12-20 06:00:00', ultima_vez: '2026-12-21 06:00:00' }]);
		// A consulta dos formatos não lê o exemplo (pode trazer valor)
		expect(b.consultar.mock.calls[0][0]).not.toMatch(/EXEMPLO/);

		const chaves = [];
		const visitar = (v) => {
			if (Array.isArray(v)) v.forEach(visitar);
			else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => { chaves.push(k); visitar(x); });
		};
		visitar(r);
		const proibidas = /valor|total|saldo|apropri|apurado|vencid|fornecedor|chave|nota|client|secret|segredo|exemplo|nome|emitente/i;
		expect(chaves.filter((k) => proibidas.test(k))).toEqual([]);
		expect(JSON.stringify(r)).not.toMatch(/1234|99\.9|Fornecedor Fictício|cifrado/);
	});

	test('sem o script dos créditos: só os scripts, sem ler o resto', async () => {
		jest.spyOn(painelEstrutura, 'estrutura').mockResolvedValue({ tabelas: false, creditos: false, debitos: false, darf: false, pagamentos: false });
		jest.spyOn(credencialEstrutura, 'existe').mockResolvedValue(false);
		const listar = jest.spyOn(configuracao, 'listar');
		const r = await real.ler({ agora: { data: '2026-12-22' } });
		expect(r.script.faltando).toEqual(['script_creditos_ibscbs', 'script_debitos_cbs', 'script_pagamentos_cbs', 'script_darf_cbs', 'script_painel_cbs', 'script_credencial_cbs']);
		expect(r.raizes).toEqual([]);
		expect(listar).not.toHaveBeenCalled();
	});
});

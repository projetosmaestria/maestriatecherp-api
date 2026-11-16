/*
 * ProJuris: fila de baixas/estornos (services/financeiro/projuris/fila.js) e cliente HTTP (cliente_http.js), sem banco e
 * sem rede externa: o banco é o falso de test/financeiro/banco_falso.js e o ProJuris é o simulador local
 * (demo/projuris_simulado.js, em 127.0.0.1). Nunca chama o ProJuris de verdade.
 * Rodar: npx jest test/financeiro/projuris_fila.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), __falso: falso,
	};
});
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	multiEmpresa: () => false, prefixo: () => 'teste', banco: (s) => `teste_${s}`, porEmpresa: (f) => { const o = f(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), logDesktop: jest.fn() }));
// Conexão principal do cliente HTTP (token gravado na integracao_projuris) e da trava da fila
jest.mock('../../databases/sq_principal', () => {
	const tokens = {};
	return {
		__tokens: tokens,
		transaction: jest.fn(async () => ({ commit: async () => {} })),
		query: jest.fn(async (sql, opcoes = {}) => {
			const r = opcoes.replacements || {};
			if (/GET_LOCK/.test(sql)) return [{ ok: 1 }];
			if (/SELECT ACCESS_TOKEN/.test(sql)) return tokens[r.id] ? [{ token: tokens[r.id], valido: 1 }] : [];
			if (/UPDATE .*integracao_projuris/s.test(sql)) { tokens[r.id] = r.token; return [[], 1]; }
			return [];
		}),
	};
});

const b = require('../../services/financeiro/baixa/banco');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const http = require('../../services/financeiro/projuris/cliente_http');
const fila = require('../../services/financeiro/projuris/fila');
const titulo = require('../../services/financeiro/baixa/titulo');
const simulador = require('../../demo/projuris_simulado');

const falso = b.__falso;
let sim;
let porta;

const conf = () => ({
	id: 1, empresaId: 1, ativo: true, conta: 'c1', clientId: simulador.CLIENT_ID, clientSecret: simulador.CLIENT_SECRET,
	usuario: simulador.USUARIO, senha: simulador.SENHA,
});

beforeAll(async () => {
	sim = simulador.criar({ hoje: new Date('2026-11-14T12:00:00Z') });
	porta = await sim.ouvir(0);
	process.env.PROJURIS_URL_API = `http://127.0.0.1:${porta}`;
	process.env.PROJURIS_URL_AUTH = `http://127.0.0.1:${porta}/auth/token`;
	delete process.env.PROJURIS_LIBERADO;
});
afterAll(async () => { await sim.fechar(); });
beforeEach(async () => {
	falso.limpar();
	fila.limparCache();
	jest.clearAllMocks();
	Object.keys(db_principal.__tokens).forEach((k) => delete db_principal.__tokens[k]);
	await fetchSim('/_simulador/reiniciar', {});
});

const fetchSim = (caminho, corpo) => require('node-fetch')(`http://127.0.0.1:${porta}${caminho}`, {
	method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined,
}).then((r) => r.json());

// Receita 900001 do simulador: 1 parcela de R$ 350,00 (BOLETO, conta 71)
const receita = () => sim.db.receitas.find((r) => r.codigoReceitaDespesa === 900001);
const parcelaSim = () => receita().pagamentoBoletoWs[0];

function tituloSax(x = {}) {
	const p = parcelaSim();
	return {
		codigo: 10, filial: 1, valor: 350, valor_pago: 350, data_pagamento: '2026-11-10', desconto: 0, juros: 0, multa: 0, acrescimo: 0, valor_original: 350,
		parcela: 1, vencimento: '2026-11-20', parcial: 'N', documento: 'PROC-2026-0001-1', cliente: 77, lancamento: '2026-10-20',
		vinculo_id: 5, projuris_id: 900001, parcela_id: p.codigoPagamento, json: JSON.stringify(receita()), data_baixa_projuris: '',
		tipo_recebimento: 3, tipo_projuris: 'BOLETO', tipo_nome: 'Boleto ProJuris', conta: 8, conta_projuris: '71', conta_nome: 'Banco Exemplo', ...x,
	};
}
const comTitulo = (t) => falso.quando(/JOIN fin\.ct_receb_projuris p ON p\.CONTA_RECEBER_ID = cr\.CODIGO\s+LEFT JOIN fin\.tip_rece/, [t]);

describe('marcar (dentro da transação da baixa)', () => {
	test('sem integração ligada: não grava pendência nem consulta vínculos', async () => {
		falso.quando(/integracao_projuris WHERE INTEGRACAO_ATIVA/, []);
		const r = await fila.marcar('T', { codigos: [10], evento: 'baixa' });
		expect(r).toEqual([]);
		expect(falso.gravados(/pendencias_integracao/)).toHaveLength(0);
	});

	test('título com vínculo de empresa ligada: pendência no formato do desktop (CONTA_RECEBER, VALOR = título, tabela de preço 0)', async () => {
		falso.quando(/integracao_projuris WHERE INTEGRACAO_ATIVA/, [{ empresa: 1 }]);
		falso.quando(/JOIN fin\.ct_receb_projuris p ON p\.CONTA_RECEBER_ID = cr\.CODIGO WHERE/, [{ codigo: 10, filial: 1 }, { codigo: 11, filial: 2 }]);
		const r = await fila.marcar('T', { codigos: [10, 11], evento: 'baixa' });
		expect(r).toEqual([10]); // empresa 2 sem integração ligada fica de fora (como o desktop)
		const [ins] = falso.gravados(/INSERT INTO pri\.pendencias_integracao/);
		expect(ins.sql).toMatch(/'CONTA_RECEBER'.*'PROJURIS'.*, 0, :json/s);
		expect(ins.repl).toMatchObject({ codigo: 10, filial: 1, valor: '10' });
		expect(JSON.parse(ins.repl.json)).toMatchObject({ origem: 'SAXWEB', tentativas: 0, eventos: [{ evento: 'baixa' }] });
	});

	test('estorno renova a pendência existente, guarda a data real do estorno e mantém o título do restante', async () => {
		falso.quando(/integracao_projuris WHERE INTEGRACAO_ATIVA/, [{ empresa: 1 }]);
		falso.quando(/JOIN fin\.ct_receb_projuris p ON p\.CONTA_RECEBER_ID = cr\.CODIGO WHERE/, [{ codigo: 10, filial: 1 }]);
		falso.quando(/FROM pri\.pendencias_integracao\s+WHERE API = 'PROJURIS'/, [{ id: 99, conteudo: JSON.stringify({ residual: 55, eventos: [{ evento: 'baixa' }] }) }]);
		await fila.marcar('T', { codigos: [10], evento: 'estorno' });
		const [up] = falso.gravados(/UPDATE pri\.pendencias_integracao SET DATA_CADASTRO/);
		const conteudo = JSON.parse(up.repl.json);
		expect(conteudo).toMatchObject({ residual: 55, data_estorno: b.agora().data });
		expect(conteudo.eventos.map((e) => e.evento)).toEqual(['baixa', 'estorno']);
	});

	test('a baixa do serviço único (titulo.gravarBaixa) marca o título a receber na mesma transação', async () => {
		falso.quando(/integracao_projuris WHERE INTEGRACAO_ATIVA/, [{ empresa: 1 }]);
		falso.quando(/JOIN fin\.ct_receb_projuris p ON p\.CONTA_RECEBER_ID = cr\.CODIGO WHERE/, [{ codigo: 10, filial: 1 }]);
		await titulo.gravarBaixa('TX', 'R', 10, { data: '2026-11-10', valorPago: 100 });
		expect(falso.consultar.mock.calls.some(([sql, , t]) => /ct_receb_projuris/.test(sql) && t === 'TX')).toBe(true);
		expect(falso.gravados(/INSERT INTO pri\.pendencias_integracao/)).toHaveLength(1);
		// A pagar não passa pelo ProJuris
		falso.limpar(); fila.limparCache();
		await titulo.gravarBaixa('TX', 'P', 10, { data: '2026-11-10', valorPago: 100 });
		expect(falso.gravados(/pendencias_integracao/)).toHaveLength(0);
	});
});

describe('valores da baixa', () => {
	test('desconto, juros (com acréscimo) e multa vão separados', () => {
		const v = fila.valoresDaBaixa(tituloSax({ valor_pago: 357.5, desconto: 10, juros: 12, acrescimo: 3, multa: 2.5 }), { valorPagamento: '350.00' });
		expect(v).toEqual({ valorParcela: 350, valorBaixa: 357.5, descontos: 10, juros: 15, multa: 2.5, restante: 0 });
	});
	test('valor pago diferente sem juros/desconto informados: diferença vira juros ou desconto (como o desktop)', () => {
		expect(fila.valoresDaBaixa(tituloSax({ valor_pago: 360 }), { valorPagamento: 350 })).toMatchObject({ juros: 10, descontos: 0, restante: 0 });
		expect(fila.valoresDaBaixa(tituloSax({ valor_pago: 340 }), { valorPagamento: 350 })).toMatchObject({ juros: 0, descontos: 10, restante: 0 });
	});
	test('baixa parcial: a diferença é o restante (o ProJuris cria a parcela nova)', () => {
		expect(fila.valoresDaBaixa(tituloSax({ valor_pago: 100, parcial: 'S', valor: 100 }), { valorPagamento: 350 })).toMatchObject({ valorBaixa: 100, restante: 250, juros: 0, descontos: 0 });
	});
});

describe('envio ao ProJuris (simulador)', () => {
	test('baixa: corpo com os campos da documentação, data em ms UTC, e o vínculo fica com a data da baixa', async () => {
		comTitulo(tituloSax({ valor_pago: 352, juros: 5, desconto: 3 }));
		const r = await fila.enviarTitulo(conf(), 10, {});
		expect(r).toMatchObject({ ok: true, acao: 'baixa' });
		const [baixa] = sim.db.baixas;
		expect(baixa).toMatchObject({
			codigoReceitaDespesa: 900001, codigoPagamento: parcelaSim().codigoPagamento, dataBaixa: Date.parse('2026-11-10T00:00:00Z'),
			valorParcela: 350, valorBaixa: 352, descontos: 3, juros: 5, multa: 0, conta: { chave: 71 }, pagamentoTipo: 'BOLETO', planoContaNatureza: 'RECEITA',
		});
		expect(parcelaSim().baixado).toBe(true);
		expect(falso.gravados(/UPDATE fin\.ct_receb_projuris SET DATA_BAIXA = :data/)[0].repl).toEqual({ data: '2026-11-10', id: 5 });
	});

	test('412 "pagamento já baixado" conta como sincronizado (não fica erro eterno)', async () => {
		Object.assign(parcelaSim(), { baixado: true, dataBaixa: 1, valorBaixa: 350 });
		comTitulo(tituloSax());
		const r = await fila.enviarTitulo(conf(), 10, {});
		expect(r.ok).toBe(true);
		expect(r.mensagem).toMatch(/já estava com a parcela baixada/);
		expect(falso.gravados(/SET DATA_BAIXA = :data/)).toHaveLength(1);
	});

	test('estorno: usa a data real do estorno guardada na pendência e limpa a data da baixa no vínculo', async () => {
		Object.assign(parcelaSim(), { baixado: true, dataBaixa: Date.parse('2026-11-10T00:00:00Z'), valorBaixa: 350 });
		comTitulo(tituloSax({ valor_pago: 0, data_pagamento: '', data_baixa_projuris: '2026-11-10' }));
		const r = await fila.enviarTitulo(conf(), 10, { data_estorno: '2026-11-12' });
		expect(r).toMatchObject({ ok: true, acao: 'estorno' });
		const [est] = sim.db.estornos;
		expect(est.pagarReceberBaixaWs[0]).toMatchObject({
			codigoReceitaDespesa: 900001, codigoPagarReceberBaixa: parcelaSim().codigoPagamento, dataEstorno: Date.parse('2026-11-12T00:00:00Z'),
			dataBaixa: Date.parse('2026-11-10T00:00:00Z'), situacao: 'ABERTO', valorBaixa: 0,
		});
		expect(parcelaSim().baixado).toBe(false);
		expect(falso.gravados(/SET DATA_BAIXA = NULL/)).toHaveLength(1);
	});

	test('baixa e estorno antes do envio se anulam: em aberto nos dois lados não chama o ProJuris', async () => {
		comTitulo(tituloSax({ valor_pago: 0, data_pagamento: '' }));
		const r = await fila.enviarTitulo(conf(), 10, {});
		expect(r).toMatchObject({ ok: true, acao: 'nenhuma' });
		expect(sim.chamadas.filter((x) => x.caminho.startsWith('/adv-service'))).toHaveLength(0);
	});

	test('baixa parcial: a parcela nova do ProJuris é ligada ao título do restante do SAX (não duplica na importação)', async () => {
		comTitulo(tituloSax({ valor: 100, valor_pago: 100, parcial: 'S' }));
		falso.quando(/FROM fin\.ct_receb_projuris WHERE PROJURIS_ID = :id/, [{ parcela: parcelaSim().codigoPagamento }]);
		falso.quando(/LEFT JOIN fin\.ct_receb_projuris p ON p\.CONTA_RECEBER_ID = cr\.CODIGO\s+WHERE p\.ID IS NULL/, (r) => (r.preferido === 0 || r.preferido === 55 ? [{ codigo: 55, valor_pago: 0 }] : []));
		const r = await fila.enviarTitulo(conf(), 10, { residual: 55 });
		expect(r.ok).toBe(true);
		const nova = receita().pagamentoBoletoWs[1];
		expect(nova).toMatchObject({ valorPagamento: 250, baixado: false });
		const [ins] = falso.gravados(/INSERT INTO fin\.ct_receb_projuris/);
		expect(ins.repl).toMatchObject({ conta: 55, id: 900001, parcela: nova.codigoPagamento });
		expect(r.mensagem).toMatch(/restante de R\$ 250,00 ligado ao título 55/);
	});

	test('conta movimento sem código do ProJuris: erro claro e nada é enviado', async () => {
		comTitulo(tituloSax({ conta_projuris: '', json: JSON.stringify({ ...receita(), pagamentoBoletoWs: [{ ...parcelaSim(), conta: null }] }) }));
		const r = await fila.enviarTitulo(conf(), 10, {});
		expect(r.ok).toBe(false);
		expect(r.mensagem).toMatch(/conta movimento 8 \(Banco Exemplo\).*não tem o código da conta no ProJuris/);
		expect(sim.db.baixas).toHaveLength(0);
	});

	test('tipo de recebimento com texto antigo ("Cartão de Crédito") vira o código do ProJuris (CARTAO)', () => {
		const ct = fila.contaETipo(tituloSax({ tipo_projuris: 'Cartão de Crédito' }), parcelaSim());
		expect(ct).toMatchObject({ conta: 71, tipo: 'CARTAO', problemas: [] });
	});
});

describe('cliente HTTP', () => {
	test('429 com Retry-After: espera e repete', async () => {
		await fetchSim('/_simulador/config', { falhar429: 2 });
		const dados = await http.chamar(conf(), '/adv-service/financeiro/conta/consulta');
		expect(dados.contaConsultaResultadoWs).toHaveLength(2);
	}, 15000);

	test('401 com token vencido: renova o token e repete uma vez', async () => {
		const cf = conf();
		await http.chamar(cf, '/adv-service/usuario/consulta');
		await fetchSim('/_simulador/config', { expirarTokens: true });
		const dados = await http.chamar(cf, '/adv-service/usuario/consulta');
		expect(dados.usuarioConsultaResultadoWs).toHaveLength(3);
		expect(sim.chamadas.filter((x) => x.caminho === '/auth/token')).toHaveLength(2);
	});

	test('acesso errado: mensagem sem expor os segredos', async () => {
		const cf = { ...conf(), senha: 'errada' };
		await expect(http.chamar(cf, '/adv-service/usuario/consulta')).rejects.toThrow(/recusou o acesso \(401/);
		await expect(http.chamar(cf, '/adv-service/usuario/consulta')).rejects.not.toThrow(/errada/);
	});

	test('endereço de produção bloqueado sem PROJURIS_LIBERADO=S (a API local nunca chama o ProJuris real)', async () => {
		const antes = process.env.PROJURIS_URL_API;
		delete process.env.PROJURIS_URL_API;
		try {
			expect(http.urlApi()).toBe('https://api.projurisadv.com.br');
			expect(http.chamadaPermitida('https://api.projurisadv.com.br/adv-service/x')).toBe(false);
			db_principal.__tokens[1] = 'qualquer';
			await expect(http.chamar(conf(), '/adv-service/usuario/consulta')).rejects.toThrow(/desligadas neste servidor/);
		} finally {
			process.env.PROJURIS_URL_API = antes;
		}
	});

	test('paginação: junta as páginas até vir uma menor que 200', async () => {
		const itens = await http.paginar(conf(), '/adv-service/receita-despesa/consulta', { corpo: { planoContaNatureza: 'RECEITA' }, chave: 'receitaDespesaConsultaResultadoWs' });
		expect(itens).toHaveLength(12);
	});
});

describe('processamento da fila', () => {
	test('enviada com sucesso: pendência apagada e log no formato do desktop; com erro: resultado gravado e tentativa contada', async () => {
		falso.quando(/FROM pri\.pendencias_integracao WHERE API = 'PROJURIS'/, [
			{ id: 1, codigo: 10, empresa: 1, resultado: null, conteudo: null },
			{ id: 2, codigo: 11, empresa: 1, resultado: null, conteudo: '{"tentativas":0}' },
		]);
		const titulos = { 10: tituloSax(), 11: tituloSax({ codigo: 11, conta_projuris: '', json: JSON.stringify({ ...receita(), pagamentoBoletoWs: [{ ...parcelaSim(), conta: null }] }) }) };
		falso.quando(/JOIN fin\.ct_receb_projuris p ON p\.CONTA_RECEBER_ID = cr\.CODIGO\s+LEFT JOIN fin\.tip_rece/, (r) => [titulos[r.codigo]]);
		jest.spyOn(http, 'configuracao').mockResolvedValue(conf());
		const r = await fila.processar({});
		expect(r).toMatchObject({ processadas: 2, enviadas: 1, erros: 1 });
		expect(falso.gravados(/DELETE FROM pri\.pendencias_integracao WHERE ID = :id/)[0].repl).toEqual({ id: 1 });
		const [erro] = falso.gravados(/UPDATE pri\.pendencias_integracao SET RESULTADO/);
		expect(erro.repl.id).toBe(2);
		expect(JSON.parse(erro.repl.json).tentativas).toBe(1);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/CONTA_RECEBER - ID: 10 -ProJuris- FOI INTEGRADO COM SUCESSO/));
	});

	test('repetição automática das que deram erro: até 5 vezes, com espera crescente', () => {
		const agora = Date.parse('2026-11-14T12:00:00');
		const local = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toTimeString().slice(0, 8)}`;
		const p = (min) => ({ resultado: 'erro', data_integracao: local(new Date(agora - min * 60000)) });
		expect(fila.podeRepetir({ resultado: '' }, {}, agora)).toBe(true);
		expect(fila.podeRepetir(p(5), { tentativas: 1 }, agora)).toBe(false);
		expect(fila.podeRepetir(p(11), { tentativas: 1 }, agora)).toBe(true);
		expect(fila.podeRepetir(p(30), { tentativas: 3 }, agora)).toBe(false);
		expect(fila.podeRepetir(p(1000), { tentativas: 5 }, agora)).toBe(false);
	});
});

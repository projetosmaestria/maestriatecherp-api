const express = require('express');
const request = require('supertest');
const link = require('../../services/compras/cotacao_link');
const limiteTaxa = require('../../utils/limite_taxa');

/* Link do fornecedor na cotação de compra: token, hash, chave dos itens, mensagem, WhatsApp, validação da resposta,
   limite de tentativas e a barreira da rota pública (x-chave-front). A cifragem do código (CNPJ + token) é do front:
   tests/unit/LinkPublicoTest.php no saxweb3.0. */

const ITENS = [{ produto: 10, descricao: 'Cimento' }, { produto: 20, descricao: 'Areia' }];

describe('Cotação: token do link', () => {
	test('gera 32 bytes em base64url (43 caracteres), diferentes a cada vez', () => {
		const a = link.gerarToken();
		const b = link.gerarToken();
		expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(Buffer.from(a, 'base64url')).toHaveLength(32);
		expect(a).not.toBe(b);
		expect(link.tokenComFormato(a)).toBe(true);
		expect(link.tokenComFormato(`${a}x`)).toBe(false);
		expect(link.tokenComFormato("' OR 1=1 --")).toBe(false);
	});

	test('hash SHA-256 e comparação em tempo constante', () => {
		const t = link.gerarToken();
		const h = link.hashToken(t);
		expect(h).toMatch(/^[0-9a-f]{64}$/);
		expect(link.mesmoHash(h, link.hashToken(t))).toBe(true);
		expect(link.mesmoHash(h, link.hashToken(link.gerarToken()))).toBe(false);
		expect(link.mesmoHash(h, '')).toBe(false);
		expect(link.mesmoHash('', '')).toBe(false);
	});

	test('chave do item é opaca, estável por link e muda de um link para outro', () => {
		const h1 = link.hashToken('a'.repeat(43));
		const h2 = link.hashToken('b'.repeat(43));
		expect(link.chaveItem(h1, 10)).toMatch(/^i[0-9a-f]{16}$/);
		expect(link.chaveItem(h1, 10)).toBe(link.chaveItem(h1, 10));
		expect(link.chaveItem(h1, 10)).not.toBe(link.chaveItem(h1, 20));
		expect(link.chaveItem(h1, 10)).not.toBe(link.chaveItem(h2, 10));
		expect(link.chaveItem(h1, 10)).not.toContain('10');
	});
});

describe('Cotação: mensagem e WhatsApp', () => {
	test('preenche os marcadores e deixa os desconhecidos', () => {
		expect(link.preencherMensagem('Olá {fornecedor}, cotação {cotacao} da {empresa} até {prazo}: {link} {outro}', {
			fornecedor: 'Pisoforte', cotacao: 9, empresa: 'Exemplo', prazo: '09/11/2026 17:00',
		})).toBe('Olá Pisoforte, cotação 9 da Exemplo até 09/11/2026 17:00: {link} {outro}');
	});

	test('celular para o wa.me', () => {
		expect(link.celularWhatsapp('(44) 99277-7676')).toBe('5544992777676');
		expect(link.celularWhatsapp('+55 44 99277-7676')).toBe('5544992777676');
		expect(link.celularWhatsapp('4432221100')).toBe('554432221100');
		expect(link.celularWhatsapp('(00) 0000-0000')).toBe('');
		expect(link.celularWhatsapp('99277-7676')).toBe('');
		expect(link.celularWhatsapp('')).toBe('');
	});
});

describe('Cotação: validação da resposta (comprador e página do fornecedor)', () => {
	test('aceita e normaliza uma resposta completa', () => {
		const r = link.lerResposta({
			contato_nome: ' Patrícia ', contato_telefone: '(44) 99999-1234', contato_email: 'p@forn.com.br', prazos_dias: '30 60 90', tipo_frete: 'c',
			valor_frete: '80,5', validade_proposta: '2026-12-01', prazo_entrega_dias: 5,
			itens: [{ produto: 10, preco: '38,5', desconto: 0.5, perc_ipi: 5, marca: 'Votoran' }, { produto: 20, disponivel: 'N', preco: 99 }],
		}, ITENS, { hoje: '2026-11-05' });
		expect(r.erros).toEqual([]);
		expect(r.geral).toMatchObject({ contato_nome: 'Patrícia', prazos_dias: '30/60/90', tipo_frete: 'C', valor_frete: 80.5 });
		expect(r.itens[0]).toMatchObject({ produto: 10, preco: 38.5, desconto: 0.5, perc_ipi: 5, disponivel: 'S' });
		expect(r.itens[1]).toMatchObject({ produto: 20, disponivel: 'N', preco: 0 });
	});

	test('campos fora da faixa ou do tamanho viram erros', () => {
		const r = link.lerResposta({
			contato_email: 'sem-arroba', tipo_frete: 'X', validade_proposta: '2026-01-01', prazos_dias: '60/30', valor_frete: -1,
			observacao: 'x'.repeat(1001),
			itens: [{ produto: 10, preco: 100000000, perc_ipi: 101, prazo_entrega_dias: 1000, marca: 'm'.repeat(61), desconto: 5 }],
		}, ITENS, { hoje: '2026-11-05' });
		const t = r.erros.join(' | ');
		for (const trecho of ['E-mail do contato', 'Frete', 'Validade da proposta', 'ordem crescente', 'Valor do frete', 'Observação: até 1000',
			'Preço de 10 - Cimento', 'IPI de 10 - Cimento', 'Prazo de entrega de 10 - Cimento', 'Marca de 10 - Cimento', 'Desconto de 10 - Cimento']) {
			expect(t).toContain(trecho);
		}
	});

	test('só aceita os itens da cotação, sem repetir', () => {
		expect(link.lerResposta({ itens: [{ produto: 99, preco: 1 }] }, ITENS).erros[0]).toMatch(/não está na cotação/);
		expect(link.lerResposta({ itens: [{ produto: 10, preco: 1 }, { produto: 10, preco: 2 }] }, ITENS).erros.join()).toMatch(/repetido/);
		expect(link.lerResposta({ itens: [{ produto: 10 }, { produto: 20 }, { produto: 10 }] }, ITENS).erros.join()).toMatch(/mais itens/);
	});

	test('recusa zera os preços', () => {
		const r = link.lerResposta({ recusou: true, motivo_recusa: 'sem estoque', itens: [{ produto: 10, preco: 50 }] }, ITENS);
		expect(r.recusou).toBe(true);
		expect(r.itens[0].preco).toBe(0);
		expect(r.geral.motivo_recusa).toBe('sem estoque');
	});

	test('contato ausente fica null (mantém o gravado)', () => {
		const r = link.lerResposta({ itens: [] }, ITENS);
		expect(r.geral.contato_telefone).toBeNull();
		expect(r.geral.contato_email).toBeNull();
	});

	test('pendências para enviar: nome, preço ou "não tenho" em cada item, ao menos um preço', () => {
		const itens = ITENS.map((i, n) => ({ ...i, rotulo: `Item ${n + 1}` }));
		const parcial = link.lerResposta({ itens: [{ produto: 10, preco: 5 }] }, ITENS);
		expect(link.pendenciasEnvio(parcial, itens)).toEqual(['Informe o seu nome (quem está respondendo).', 'Item 2: informe o preço ou marque "Não tenho".']);
		const nada = link.lerResposta({ contato_nome: 'A', itens: [{ produto: 10, disponivel: 'N' }, { produto: 20, disponivel: 'N' }] }, ITENS);
		expect(link.pendenciasEnvio(nada, itens)[0]).toMatch(/Recusar cotação/);
		const ok = link.lerResposta({ contato_nome: 'A', itens: [{ produto: 10, preco: 5 }, { produto: 20, disponivel: 'N' }] }, ITENS);
		expect(link.pendenciasEnvio(ok, itens)).toEqual([]);
	});
});

describe('Limite de tentativas', () => {
	test('bloqueia ao passar do limite e libera na janela seguinte', () => {
		let agora = 0;
		const l = limiteTaxa.criar({ limite: 3, janelaMs: 1000, agora: () => agora });
		expect([1, 2, 3].map(() => l.consumir('ip'))).toEqual([true, true, true]);
		expect(l.consumir('ip')).toBe(false);
		expect(l.consumir('outro')).toBe(true);
		expect(l.segundosRestantes('ip')).toBe(1);
		agora = 1000;
		expect(l.consumir('ip')).toBe(true);
	});

	test('com bloqueioMs a chave fica bloqueada pelo tempo do bloqueio', () => {
		let agora = 0;
		const l = limiteTaxa.criar({ limite: 2, janelaMs: 1000, bloqueioMs: 5000, agora: () => agora });
		l.consumir('ip'); l.consumir('ip');
		expect(l.consumir('ip')).toBe(false);
		agora = 2000;
		expect(l.bloqueado('ip')).toBe(true);
		expect(l.consumir('ip')).toBe(false);
		agora = 5001;
		expect(l.bloqueado('ip')).toBe(false);
		expect(l.consumir('ip')).toBe(true);
	});
});

describe('Rota pública da cotação: só o front, com a chave compartilhada', () => {
	const publica = require('../../controllers/compra/cotacao_publica');
	const app = express();
	app.use(express.json());
	app.post('/p', publica.chaveFront, publica.limitePorIp, (req, res) => res.json({ ok: true, ip: req.ipVisitante }));
	const CHAVE = 'k'.repeat(40);
	const anterior = process.env.LINK_PUBLICO_CHAVE_FRONT;
	beforeAll(() => { process.env.LINK_PUBLICO_CHAVE_FRONT = CHAVE; publica.limites.porIp.zerar(); publica.limites.invalidosPorIp.zerar(); });
	afterAll(() => { process.env.LINK_PUBLICO_CHAVE_FRONT = anterior; });

	test('sem a chave, com chave errada ou com a chave curta no servidor: 403', async () => {
		expect((await request(app).post('/p').send({})).status).toBe(403);
		expect((await request(app).post('/p').set('x-chave-front', 'errada').send({})).status).toBe(403);
		process.env.LINK_PUBLICO_CHAVE_FRONT = 'curta';
		expect((await request(app).post('/p').set('x-chave-front', 'curta').send({})).status).toBe(403);
		process.env.LINK_PUBLICO_CHAVE_FRONT = CHAVE;
	});

	test('com a chave passa e usa o IP do visitante informado pelo front', async () => {
		const r = await request(app).post('/p').set('x-chave-front', CHAVE).set('x-ip-visitante', '203.0.113.5').send({});
		expect(r.status).toBe(200);
		expect(r.body.ip).toBe('203.0.113.5');
	});

	test('limite por IP: 429 depois de 300 chamadas em 10 minutos', async () => {
		publica.limites.porIp.zerar();
		for (let i = 0; i < 300; i++) publica.limites.porIp.consumir('198.51.100.1');
		const r = await request(app).post('/p').set('x-chave-front', CHAVE).set('x-ip-visitante', '198.51.100.1').send({});
		expect(r.status).toBe(429);
		expect(r.headers['retry-after']).toBeDefined();
	});

	test('IP bloqueado por códigos inválidos: 429 mesmo com a chave', async () => {
		for (let i = 0; i < 21; i++) publica.limites.invalidosPorIp.consumir('198.51.100.2');
		const r = await request(app).post('/p').set('x-chave-front', CHAVE).set('x-ip-visitante', '198.51.100.2').send({});
		expect(r.status).toBe(429);
	});
});

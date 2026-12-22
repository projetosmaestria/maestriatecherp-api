/*
 * E-mail dos alertas da CBS (services/fiscal/painel_cbs/email.js, docs/fiscal/email_alertas_cbs.md) com o banco, as
 * filiais e as contas de e-mail simulados e o nodemailer com transporte de captura (jsonTransport): nenhum servidor
 * SMTP é chamado. Destinatários (permissão = quem recebeu o sino, filial, e-mail, escolha pessoal), adicionais só no
 * resumo/travado/fechamento, escolha do servidor (NF-e → financeiro → nenhum), não repetir, falha com um aviso por dia,
 * validação dos e-mails adicionais e as rotas do painel (403/409/422/200).
 * Rodar: npx jest test/fiscal/email_alertas_cbs
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
const nodemailer = require('nodemailer');

const EMPRESAS = [
	{ filial: 1, nome: 'Exemplo Matriz', base: '11222333' },
	{ filial: 2, nome: 'Exemplo Filial', base: '11222333' },
	{ filial: 5, nome: 'Outra Raiz', base: '99888777' },
];

let banco;
let email;
let notificacao;
let liberadas;
let estado;
let enviados;

const contaNfe = { transporte: { host: 'smtp.nfe.exemplo', port: 2525 }, de: { name: 'Exemplo', address: 'nfe@exemplo.com.br' }, assinatura: '' };
const contaFin = { transporte: { host: 'smtp.fin.exemplo', port: 2525 }, de: { name: 'Financeiro', address: 'fin@exemplo.com.br' }, assinatura: '' };

function carregar() {
	jest.resetModules();
	estado = {
		estrutura: { tabela: 1, parametros: 2, avisos: 4, resumo: 1 },
		params: [{ f: 1, ligado: 'S', adicionais: 'contador@exemplo.com.br; fiscal@exemplo.com.br' }, { f: 2, ligado: 'S', adicionais: null }, { f: 5, ligado: 'N', adicionais: null }],
		cad: [
			{ u: 7, email: 'ana@exemplo.com.br', s: 'N' }, { u: 8, email: '', s: 'N' }, { u: 9, email: 'bia@exemplo.com.br', s: 'N' },
			{ u: 10, email: 'caio@exemplo.com.br', s: 'N' }, { u: 11, email: 'sup@exemplo.com.br', s: 'S' },
		],
		escolhas: [{ u: 9, r: 'N' }],
		nfe: { 1: null, 2: contaNfe, 5: null },
		fin: { 1: contaFin, 2: null, 5: null },
		marcados: new Set(),
		permissao315: [20],
	};
	liberadas = { 7: [1], 8: [1], 9: [1], 10: [5], 20: [1] };
	jest.doMock('../../services/fiscal/dfe/banco', () => ({
		consultar: jest.fn(async (sql, r = {}) => {
			if (/information_schema/.test(sql)) return [estado.estrutura];
			if (/FROM \S+\.empresa_parametros/.test(sql)) return estado.params;
			if (/FROM \S+\.cad_vend WHERE CODIGO IN/.test(sql)) return estado.cad.filter((c) => r.lista.includes(c.u));
			if (/FROM \S+\.cbs_alerta_email_usuario WHERE USUARIO IN/.test(sql)) return estado.escolhas.filter((c) => r.lista.includes(c.u));
			if (/FROM \S+\.cbs_alerta_email_usuario WHERE USUARIO = /.test(sql)) return estado.escolhas.filter((c) => c.u === r.u);
			if (/FROM \S+\.permissoes/.test(sql)) return estado.permissao315.map((u) => ({ usuario: u }));
			if (/SUPERVISOR = 'S'/.test(sql)) return [{ u: 11 }];
			return [];
		}),
		executar: jest.fn(async (sql, r = {}) => {
			if (/INSERT IGNORE INTO \S+\.cbs_alerta_resumo/.test(sql)) {
				if (estado.marcados.has(r.m)) return 0;
				estado.marcados.add(r.m);
				return 1;
			}
			return 1;
		}),
	}));
	jest.doMock('../../utils/notificacao', () => ({ criar: jest.fn(async (u) => 1000 + Number(u)) }));
	jest.doMock('../../utils/filiais_usuario', () => ({
		liberada: jest.fn(async (req, f) => req.supervisor === 'S' || (liberadas[req.userId] || []).includes(Number(f))),
		permitidas: jest.fn(async () => null),
	}));
	jest.doMock('../../services/fiscal/painel_cbs/consulta', () => ({
		empresas: jest.fn(async () => ({ todas: EMPRESAS })), agoraLocal: () => ({ data: '2026-12-22', hora: '08:00', completo: '2026-12-22 08:00:00' }), montar: jest.fn(),
	}));
	jest.doMock('../../services/vendas/orcamento_email', () => ({
		contaEmpresa: jest.fn(async (f) => ({ nfe: estado.nfe[f] ? { conta: estado.nfe[f] } : null })),
	}));
	jest.doMock('../../utils/email_financeiro', () => ({
		smtpFinanceiro: jest.fn(async (f) => (estado.fin[f] ? estado.fin[f] : { erro: 'sem conta' })),
	}));
	jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
	banco = require('../../services/fiscal/dfe/banco');
	notificacao = require('../../utils/notificacao');
	email = require('../../services/fiscal/painel_cbs/email');
	enviados = [];
	email.opcoes.transporte = (config) => {
		const t = nodemailer.createTransport({ jsonTransport: true });
		return { sendMail: async (m) => { const info = await t.sendMail(m); enviados.push({ host: config.host, ...JSON.parse(info.message) }); return info; } };
	};
}

const registros = () => banco.executar.mock.calls.filter(([sql]) => /UPDATE \S+\.avisoslog SET EMAIL_SITUACAO/.test(sql)).map(([, r]) => r);
const aviso = { tipo: 'AVISO', titulo: 'A busca de débitos de CBS falhou', link: 'accounting/cbs_debits', situacao: 'E', mensagem: 'CNPJ 11222333: a Receita não respondeu.' };

describe('e-mails adicionais (parâmetro)', () => {
	beforeAll(carregar);
	test('aceita até 5, separados por ";", sem repetir', () => {
		expect(email.validarAdicionais('a@x.com.br;b@x.com.br ; A@x.com.br')).toEqual({ valor: 'a@x.com.br; b@x.com.br' });
		expect(email.validarAdicionais('')).toEqual({ valor: '' });
	});
	test('lista os inválidos no erro', () => {
		expect(email.validarAdicionais('a@x.com.br; errado; outro@')).toEqual({ erro: 'E-mails adicionais para os alertas da CBS: e-mail inválido (errado, outro@)' });
	});
	test('mais de 5: erro', () => {
		expect(email.validarAdicionais('a@x.com;b@x.com;c@x.com;d@x.com;e@x.com;f@x.com').erro).toMatch(/no máximo 5 e-mails \(foram 6\)/);
	});
	test('catálogo: os dois parâmetros no assunto dos alertas da CBS, por empresa', () => {
		const cat = require('../../utils/parametros_catalogo');
		const assuntos = cat.ASSUNTOS || cat;
		const emp = (assuntos.alertas_cbs || {}).empresa || {};
		expect(emp.cbs_alerta_email).toMatchObject({ tipo: 'sn', padrao: 'N', tabela: 'empresa_parametros', rotulo: 'Enviar os alertas da CBS por e-mail' });
		expect(emp.cbs_alerta_email_adicionais).toMatchObject({ tipo: 'texto', formato: 'emails', tabela: 'empresa_parametros', rotulo: 'E-mails adicionais para os alertas da CBS' });
	});
});

describe('conteúdo do e-mail', () => {
	beforeAll(carregar);
	afterEach(() => { delete process.env.SAXWEB_URL_PUBLICA; });
	test('assunto com "CBS:", HTML acessível + texto, ressalva "segundo a Receita" e caminho do menu sem endereço público', () => {
		const m = email.montar({ titulo: 'Débitos de CBS: documentos para conferir', linhas: ['A busca trouxe 2 em "Cancelada no MaestriaTech com débito".'], link: 'accounting/cbs_debits', empresasNomes: ['01 - Exemplo Matriz'] });
		expect(m.assunto).toBe('CBS: Débitos: documentos para conferir - 01 - Exemplo Matriz');
		expect(m.html).toMatch(/<html lang="pt-BR">/);
		expect(m.html).toMatch(/segundo a Receita/);
		expect(m.texto).toMatch(/No SAX Web: Contábil e Escrita > Relatórios gerenciais > Débitos de CBS/);
		expect(m.texto).toMatch(/segundo a Receita/);
		expect(m.texto).toMatch(/Empresa: 01 - Exemplo Matriz/);
		expect(m.html).not.toMatch(/Abrir no SAX Web/);
	});
	test('com SAXWEB_URL_PUBLICA: botão "Abrir no MaestriaTech" com a tela', () => {
		process.env.SAXWEB_URL_PUBLICA = 'https://saxweb.exemplo.com.br/';
		const m = email.montar({ titulo: 'CBS: 2 pontos de atenção', linhas: ['x'], link: 'accounting/cbs_panel' });
		expect(m.html).toMatch(/href="https:\/\/saxweb\.exemplo\.com\.br\/accounting\/cbs_panel"[^>]*>Abrir no SAX Web/);
		expect(m.texto).toMatch(/Abrir no SAX Web: https:\/\/saxweb\.exemplo\.com\.br\/accounting\/cbs_panel/);
		expect(m.assunto).toBe('CBS: 2 pontos de atenção');
	});
	test('escapa o HTML do texto do alerta', () => {
		expect(email.montar({ titulo: 'CBS: <b>', linhas: ['a < b'], link: '' }).html).toMatch(/a &lt; b/);
	});
});

describe('servidor de envio (decisão 9)', () => {
	beforeEach(carregar);
	test('conta de notas e documentos da primeira filial da raiz que a tiver', async () => {
		expect(await email.servidor([1, 2])).toMatchObject({ conta: 'notas e documentos', filial: 2, transporte: { host: 'smtp.nfe.exemplo' } });
	});
	test('sem nenhuma de notas: a do financeiro', async () => {
		estado.nfe[2] = null;
		expect(await email.servidor([1, 2])).toMatchObject({ conta: 'financeiro', filial: 1, transporte: { host: 'smtp.fin.exemplo' } });
	});
	test('sem nenhuma: null', async () => {
		expect(await email.servidor([5])).toBeNull();
	});
});

describe('quem recebe (decisões 2 e 4)', () => {
	beforeEach(carregar);
	test('sem o script: só o sino, como antes', async () => {
		estado.estrutura = { tabela: 0, parametros: 0, avisos: 0, resumo: 1 };
		expect(await email.avisar([7, 9], aviso, { alerta: 'BUSCA', base: '11222333' })).toBe(2);
		expect(notificacao.criar).toHaveBeenCalledTimes(2);
		expect(enviados).toHaveLength(0);
	});
	test('sino para todos; e-mail só a quem tem e-mail, não desligou e tem filial liberada com o envio ligado', async () => {
		const n = await email.avisar([7, 8, 9, 10, 11], aviso, { alerta: 'BUSCA', base: '11222333' });
		expect(n).toBe(5);
		expect(notificacao.criar.mock.calls.map((c) => c[0])).toEqual([7, 8, 9, 10, 11]);
		// 8 sem e-mail, 9 desligou, 10 só tem a filial 5 (outra raiz); 11 é supervisor (todas as filiais)
		expect(enviados.map((e) => e.to[0].address).sort()).toEqual(['ana@exemplo.com.br', 'sup@exemplo.com.br']);
		expect(enviados[0]).toMatchObject({ subject: expect.stringMatching(/^CBS: A busca de débitos falhou/), from: { address: 'nfe@exemplo.com.br' } });
		expect(enviados[0].text).toMatch(/a Receita não respondeu/);
		expect(registros()).toEqual(expect.arrayContaining([expect.objectContaining({ id: 1007, s: 'ENVIADO', para: 'ana@exemplo.com.br' })]));
	});
	test('empresa sem o envio ligado: ninguém recebe por e-mail', async () => {
		estado.params = estado.params.map((p) => ({ ...p, ligado: 'N' }));
		await email.avisar([7, 11], aviso, { alerta: 'BUSCA', base: '11222333' });
		expect(enviados).toHaveLength(0);
	});
	test('alerta que não vai por e-mail (formato novo, validação): nada', async () => {
		await email.avisar([7], aviso, { alerta: 'FORMATO_NOVO', base: '11222333' });
		expect(enviados).toHaveLength(0);
	});
	test('conteúdo próprio do e-mail (crédito travado sem o nome do fornecedor)', async () => {
		await email.avisar([7], { ...aviso, mensagem: 'R$ 10,00 (o maior: Fornecedor Fictício)' }, { alerta: 'TRAVADO', filial: 1, email: { titulo: 'Créditos de CBS: crédito travado', linhas: ['01 - Exemplo Matriz: R$ 10,00 parados.'] } });
		expect(enviados).toHaveLength(1);
		expect(enviados[0].text).not.toMatch(/Fornecedor Fictício/);
		expect(enviados[0].html).not.toMatch(/Fornecedor Fictício/);
	});
});

describe('e-mails adicionais (decisão 3)', () => {
	beforeEach(carregar);
	test('só resumo, crédito travado e fechamento', async () => {
		expect(await email.adicionais(1, 'BUSCA', { titulo: 'x', linhas: ['y'] })).toBe(0);
		expect(await email.adicionais(1, 'CREDENCIAL', { titulo: 'x', linhas: ['y'] })).toBe(0);
		expect(await email.adicionais(1, 'FECHAMENTO', { titulo: 'CBS: fechamento de 11/2026 com pendências', linhas: ['y'], link: 'accounting/cbs_debits' })).toBe(2);
		expect(enviados.map((e) => e.to[0].address)).toEqual(['contador@exemplo.com.br', 'fiscal@exemplo.com.br']);
		expect(enviados[0].text).toMatch(/e-mails adicionais dos alertas da CBS/);
	});
	test('empresa sem o envio ligado: não envia', async () => {
		estado.params[0].ligado = 'N';
		expect(await email.adicionais(1, 'TRAVADO', { titulo: 'x', linhas: ['y'] })).toBe(0);
	});
});

describe('falha (decisão 10)', () => {
	beforeEach(carregar);
	test('servidor recusa: registra FALHOU no aviso e avisa quem configura uma vez por dia', async () => {
		email.opcoes.transporte = () => ({ sendMail: async () => { throw new Error('535 autenticação recusada'); } });
		jest.spyOn(console, 'error').mockImplementation(() => {});
		await email.avisar([7], aviso, { alerta: 'BUSCA', base: '11222333' });
		await email.avisar([7], aviso, { alerta: 'DARF_VENCIDO', base: '11222333' });
		expect(registros()).toEqual([expect.objectContaining({ s: 'FALHOU', erro: '535 autenticação recusada' }), expect.objectContaining({ s: 'FALHOU' })]);
		const avisosFalha = notificacao.criar.mock.calls.filter((c) => c[1].titulo === 'CBS: os alertas não saíram por e-mail');
		// 315.03 (20) e o supervisor (11), uma vez só no dia
		expect(avisosFalha.map((c) => c[0]).sort()).toEqual([11, 20]);
		expect(avisosFalha[0][1].mensagem).toMatch(/535 autenticação recusada/);
		expect(avisosFalha[0][1].mensagem).toMatch(/Parâmetros > Empresas > editar a empresa > E-mail de envio/);
		console.error.mockRestore();
	});
	test('sem servidor nenhum: não sai e quem configura recebe o caminho', async () => {
		estado.nfe = {}; estado.fin = {};
		jest.spyOn(console, 'error').mockImplementation(() => {});
		await email.avisar([7], aviso, { alerta: 'CREDENCIAL', base: '11222333' });
		expect(enviados).toHaveLength(0);
		expect(registros()).toEqual([expect.objectContaining({ s: 'FALHOU', erro: 'Sem servidor de e-mail configurado' })]);
		expect(notificacao.criar.mock.calls.some((c) => /nem a do financeiro/.test(c[1].mensagem || ''))).toBe(true);
		console.error.mockRestore();
	});
});

describe('não repetir: o e-mail só sai quando o aviso do sino sai', () => {
	beforeEach(carregar);
	test('credencial recusada: a segunda recusa (já avisada) não manda e-mail', async () => {
		jest.doMock('../../services/fiscal/painel_cbs/estrutura', () => ({ ...jest.requireActual('../../services/fiscal/painel_cbs/estrutura'), existe: jest.fn(async () => true) }));
		jest.doMock('../../services/fiscal/debito_cbs/avisos', () => ({ usuariosComPermissao: jest.fn(async () => [7]) }));
		let avisada = false;
		banco.executar.mockImplementation(async (sql, r = {}) => {
			if (/CREDENCIAL_RECUSA_AVISADA_EM = NOW\(\)/.test(sql)) { if (avisada) return 0; avisada = true; return 1; }
			if (/INSERT IGNORE/.test(sql)) return estado.marcados.has(r.m) ? 0 : (estado.marcados.add(r.m), 1);
			return 1;
		});
		const credencial = require('../../services/fiscal/painel_cbs/credencial');
		expect(await credencial.registrarRecusa('11222333', 'token negado')).toBe(true);
		expect(await credencial.registrarRecusa('11222333', 'token negado')).toBe(false);
		expect(enviados.map((e) => e.to[0].address).sort()).toEqual(['ana@exemplo.com.br', 'sup@exemplo.com.br']);
		expect(enviados[0].subject).toMatch(/^CBS: a Receita recusou a credencial/);
	});
});

describe('painel: situação, escolha e teste', () => {
	beforeEach(carregar);
	test('situação do usuário', async () => {
		expect(await email.situacao({ userId: 7, supervisor: 'N' })).toEqual({ empresa_ligado: true, receber: true, meu_email: 'ana@exemplo.com.br', sem_script: false });
		expect(await email.situacao({ userId: 10, supervisor: 'N' })).toMatchObject({ empresa_ligado: false });
		expect(await email.situacao({ userId: 9, supervisor: 'N' })).toMatchObject({ receber: false });
		expect(await email.situacao({ userId: 8, supervisor: 'N' })).toMatchObject({ meu_email: null });
	});
	test('sem o script: situação com sem_script e as rotas novas 409', async () => {
		estado.estrutura = { tabela: 0, parametros: 2, avisos: 4, resumo: 1 };
		expect(await email.situacao({ userId: 7 })).toMatchObject({ sem_script: true });
		await expect(email.gravarEscolha({ userId: 7 }, false)).rejects.toMatchObject({ status: 409, semScript: true });
		await expect(email.teste({ userId: 7 })).rejects.toMatchObject({ status: 409 });
	});
	test('grava a escolha com auditoria', async () => {
		const r = await email.gravarEscolha({ userId: 9, supervisor: 'N' }, true);
		expect(banco.executar.mock.calls.some(([sql, p]) => /INSERT INTO \S+\.cbs_alerta_email_usuario/.test(sql) && p.r === 'S' && p.u === 9)).toBe(true);
		const auditoria = require('../../utils/auditoria');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cbs_alerta_email_usuario', acao: 'A', antes: { receber: 'Não' }, depois: { receber: 'Sim' } }));
		expect(r).toHaveProperty('receber');
	});
	test('teste: envia ao próprio e-mail pela conta da raiz', async () => {
		expect(await email.teste({ userId: 7, supervisor: 'N' })).toEqual({ enviado_para: 'ana@exemplo.com.br', conta: 'notas e documentos' });
		expect(enviados[0]).toMatchObject({ subject: expect.stringMatching(/^CBS: e-mail de teste dos alertas/) });
	});
	test('teste: 422 sem e-mail no cadastro e sem servidor; 502 quando o servidor recusa', async () => {
		await expect(email.teste({ userId: 8, supervisor: 'N' })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Cadastros > Colaboradores/) });
		await expect(email.teste({ userId: 10, supervisor: 'N' })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Parâmetros > Empresas > editar a empresa > E-mail de envio/) });
		email.opcoes.transporte = () => ({ sendMail: async () => { throw new Error('conexão recusada'); } });
		jest.spyOn(console, 'log').mockImplementation(() => {});
		await expect(email.teste({ userId: 7, supervisor: 'N' })).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/conexão recusada/) });
		console.log.mockRestore();
	});
});

describe('rotas do painel (controller)', () => {
	let ctrl;
	let helper;
	let servico;
	beforeAll(() => {
		jest.resetModules();
		jest.doMock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
		jest.doMock('../../services/fiscal/painel_cbs', () => ({ consulta: { montar: jest.fn(async () => ({ empresas: [] })) }, email: { situacao: jest.fn(), gravarEscolha: jest.fn(), teste: jest.fn() } }));
		helper = require('../../utils/helper.util');
		servico = require('../../services/fiscal/painel_cbs');
		ctrl = require('../../controllers/fiscal/painel_cbs');
	});
	const chamar = async (fn, req = {}) => {
		const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
		await ctrl[fn]({ userId: 7, body: {}, query: {}, params: {}, ...req }, res);
		return res;
	};
	const libera = (ok) => helper.verificarPermissao.mockImplementation(async (c) => ok && c === '1064.01');

	test('GET devolve email junto do painel', async () => {
		libera(true);
		servico.email.situacao.mockResolvedValue({ empresa_ligado: true, receber: true, meu_email: 'a@x.com', sem_script: false });
		const r = await chamar('index');
		expect(r.corpo.data.email).toEqual({ empresa_ligado: true, receber: true, meu_email: 'a@x.com', sem_script: false });
	});
	test('sem 1064.01: 403 nas duas rotas', async () => {
		libera(false);
		expect((await chamar('gravarEmail', { body: { receber: true } })).statusCode).toBe(403);
		expect((await chamar('testarEmail')).statusCode).toBe(403);
	});
	test('PUT: 422 sem booleano, 409 sem o script, 200 com a situação', async () => {
		libera(true);
		expect((await chamar('gravarEmail', { body: { receber: 'S' } })).statusCode).toBe(422);
		servico.email.gravarEscolha.mockRejectedValueOnce(Object.assign(new Error('script_email_alertas_cbs'), { status: 409, semScript: true }));
		const r409 = await chamar('gravarEmail', { body: { receber: false } });
		expect(r409.statusCode).toBe(409);
		expect(r409.corpo.sem_script).toBe(true);
		servico.email.gravarEscolha.mockResolvedValueOnce({ receber: false });
		const r = await chamar('gravarEmail', { body: { receber: false } });
		expect(r.statusCode).toBe(200);
		expect(servico.email.gravarEscolha).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 7 }), false);
	});
	test('POST teste: 422 e 502 com a mensagem, 200 com para quem e a conta', async () => {
		libera(true);
		servico.email.teste.mockRejectedValueOnce(Object.assign(new Error('O seu cadastro não tem e-mail.'), { status: 422 }));
		expect((await chamar('testarEmail')).corpo).toMatchObject({ message: 'O seu cadastro não tem e-mail.' });
		servico.email.teste.mockRejectedValueOnce(Object.assign(new Error('O servidor recusou.'), { status: 502 }));
		expect((await chamar('testarEmail')).statusCode).toBe(502);
		servico.email.teste.mockResolvedValueOnce({ enviado_para: 'a@x.com', conta: 'financeiro' });
		const r = await chamar('testarEmail');
		expect(r.statusCode).toBe(200);
		expect(r.corpo).toMatchObject({ data: { enviado_para: 'a@x.com', conta: 'financeiro' }, message: expect.stringContaining('a@x.com') });
	});
});

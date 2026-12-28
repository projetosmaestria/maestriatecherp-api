/*
 * Painel do escritório contábil (services/contabil/painel_escritorio): regras das linhas, chave de 12 horas e montagem com os bancos,
 * a Xkey e a API do cliente simulados.
 */
process.env.MULTI_EMPRESA = 'S';
process.env.SECRET = 'segredo-de-teste';
jest.mock('node-fetch', () => jest.fn());
jest.mock('../../services/geral/empresa_cnpj', () => ({
	localizar: jest.fn(), normalizarCnpj: (v) => String(v || '').replace(/\D/g, ''), servidorDaEmpresa: (e) => ({ host: e.ip, port: 3306 }),
}));
jest.mock('../../services/geral/login_xkey', () => ({ conferirXkey: jest.fn(), postarXkey: jest.fn(), colaboradorDoUsuario: jest.fn(), baseApi: (u) => `${u.replace(/\/+$/, '')}/` }));
jest.mock('../../services/geral/acesso_contador', () => ({ lerAgora: jest.fn(), hoje: () => '2026-12-15' }));
jest.mock('../../services/contabil/area_contador', () => ({ montar: jest.fn() }));
jest.mock('../../controllers/contabil/competencia_filtros', () => ({ empresas: jest.fn() }));
jest.mock('../../services/contabil/contador_pendencia/consulta', () => ({ listar: jest.fn(), semTabela: (e) => /doesn't exist/.test(e.message) }));
jest.mock('../../services/contabil/contador_documento/consulta', () => ({ listar: jest.fn(), semTabela: (e) => /doesn't exist/.test(e.message) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));

const fetch = require('node-fetch');
const jwt = require('jsonwebtoken');
const empresas = require('../../services/geral/empresa_cnpj');
const login = require('../../services/geral/login_xkey');
const contador = require('../../services/geral/acesso_contador');
const area = require('../../services/contabil/area_contador');
const filtros = require('../../controllers/contabil/competencia_filtros');
const pendencias = require('../../services/contabil/contador_pendencia/consulta');
const documentos = require('../../services/contabil/contador_documento/consulta');
const helper = require('../../utils/helper.util');
const contexto = require('../../utils/contexto_requisicao');
const fila = require('../../services/geral/fila_xkey');
const regras = require('../../services/contabil/painel_escritorio/regras');
const acesso = require('../../services/contabil/painel_escritorio/acesso');
const painel = require('../../services/contabil/painel_escritorio/painel');
const controller = require('../../controllers/contabil/painel_escritorio');

const cnpj = (i) => `1122233300${String(i).padStart(4, '0')}`;
const item = (i, o = {}) => ({ cnpj: cnpj(i), nome: `Cliente ${i}`, servidor_proprio: false, ...o });
const ok = (texto = 'Em dia') => ({ situacao: 'OK', situacao_nome: 'Em dia', texto });
const situacaoDoMes = (o = {}) => ({
	empresa: { filial: 1, nome: 'Loja', cnpj: '11.222.333/0001-81', uf: 'PR', simples: false },
	blocos: { documentos: { ...ok(), totais: { valor: 1234.56 }, modelos: [{ valor: 1234.56 }] }, sped_fiscal: ok(), sped_contribuicoes: ok(), competencia: ok(), fechamento: ok() }, prazos: [], ...o,
});
const prefixo = () => contexto.atual().empresa.prefixo;
const entrar = async (lista, extra = {}) => {
	login.conferirXkey.mockResolvedValue({ usuario: { id: 7, email: 'c@exemplo.com' }, empresas: lista });
	const r = await acesso.entrar({ email: 'c@exemplo.com', senha: 'segredo', ...extra });
	return acesso.sessaoDa(r.chave);
};

beforeEach(() => {
	jest.resetAllMocks();
	acesso._sessoes.clear();
	fila.configurar({ espacoXkeyMs: 0, limpar: true });
	painel._configurar({ concorrencia: 4, limiteMs: 10000, cacheMs: 600000, erroMs: 60000, acessoMs: 60000 });
	empresas.localizar.mockImplementation(async (c) => ({ cnpj: c, prefixo: `p${Number(c.slice(-4))}`, ip: '10.0.0.1', urlApi: null }));
	login.colaboradorDoUsuario.mockResolvedValue({ codigo: 18, bloqueado: false });
	contador.lerAgora.mockResolvedValue({ contador: true, valido_ate: null });
	filtros.empresas.mockResolvedValue([{ valor: 1 }]);
	area.montar.mockImplementation(async () => situacaoDoMes());
	pendencias.listar.mockResolvedValue({ totais: { minha_vez: 0 } });
	documentos.listar.mockResolvedValue({ totais: { a_vencer: 0, vencidos: 0 } });
	helper.verificarPermissao.mockResolvedValue(true);
	jest.spyOn(console, 'error').mockImplementation(() => {});
	jest.spyOn(console, 'log').mockImplementation(() => {});
});

describe('regras', () => {
	const l = (o = {}) => regras.linha({ cnpj: cnpj(1), cliente: 'Cliente', leitura: 'OK', empresa: { filial: 1, nome: 'Loja' }, blocos: {}, ...o });
	test('próximo prazo: o primeiro não cumprido que ainda não passou', () => {
		const r = regras.resumoPrazos([
			{ chave: 'icms', titulo: 'ICMS', data: '2026-12-10', faltam: -5, tipo_guia: 'ICMS', guia: null },
			{ chave: 'das', titulo: 'DAS', data: '2026-12-16', faltam: 1, feito: true, tipo_guia: 'DAS', guia: { situacao: 'PAGA' } },
			{ chave: 'pis_cofins', titulo: 'PIS e COFINS', data: '2026-12-24', faltam: 9, tipo_guia: 'PIS_COFINS', guia: { situacao: 'GERADA' } },
			{ chave: 'st', titulo: 'ST', data: '2026-12-09', faltam: -6, tipo_guia: 'ICMS_ST', guia: { situacao: 'RECEBIDA' } },
			{ chave: 'sped_fiscal', titulo: 'SPED', data: null, faltam: null },
		], true);
		expect(r.proximo).toEqual({ chave: 'pis_cofins', titulo: 'PIS e COFINS', data: '2026-12-24', faltam: 9 });
		expect(r.guias).toEqual({ nao_enviadas: 1, nao_pagas: 2, vencidas: 1 });
		expect(regras.resumoPrazos([], false).guias).toEqual({ bloqueado: true, codigo: '1076.01' });
	});
	test('nenhum valor em dinheiro nem campo desconhecido passa', () => {
		const r = l({ blocos: situacaoDoMes().blocos, valor: 10, extra: 'x' });
		expect(JSON.stringify(r)).not.toMatch(/1234|valor|extra|competencia/);
		expect(l({ blocos: { documentos: { situacao: '<b>', texto: { a: 1 } } } }).blocos.documentos).toMatchObject({ situacao: 'NEUTRO', texto: '[object Object]' });
	});
	test('motivos e marcas', () => {
		const r = l({ pendencias: { esperando: 2 }, proximo_prazo: { chave: 'das', titulo: 'DAS', data: '2026-12-16', faltam: 1 }, validades: { a_vencer: 3, vencidos: 1 }, blocos: { sped_fiscal: { situacao: 'PENDENTE', texto: 'Ainda não gerado' } } });
		expect(r.motivos).toEqual(['2 pendências esperando você', 'DAS: vence amanhã', '1 documento vencido']);
		expect(r).toMatchObject({ atencao: true, marcas: { esperando: true, prazo: true, sped: true } });
		// SPED gerado e não transmitido não está "a gerar"; não gerado, sozinho, não pede atenção
		expect(l({ blocos: { sped_fiscal: { situacao: 'PENDENTE', id: 5 } } }).marcas.sped).toBe(false);
		expect(l({ blocos: { sped_fiscal: { situacao: 'PENDENTE' } } }).atencao).toBe(false);
		expect(l({ blocos: { sped_fiscal: { bloqueado: true, codigo: '383.01' } }, pendencias: { bloqueado: true, codigo: '1077.01' } })).toMatchObject({ atencao: false, marcas: { esperando: false, sped: false } });
	});
	test('ordem, filtros e resumo', () => {
		const a = l({ empresa: { filial: 1, nome: 'Zeta' }, pendencias: { esperando: 1 } });
		const b = l({ empresa: { filial: 1, nome: 'Água Boa', cnpj_empresa: '22.333.444/0001-81' } });
		const c = regras.linha({ cnpj: cnpj(3), cliente: 'Meio', leitura: 'ERRO' });
		expect(regras.ordenar([b, c, a]).map((x) => x.nome)).toEqual(['Zeta', 'Meio', 'Água Boa']);
		expect(regras.filtrar([a, b, c], { texto: 'agua' })).toEqual([b]);
		expect(regras.filtrar([a, b, c], { texto: '22.333.444' })).toEqual([b]);
		expect(regras.filtrar([a, b, c], { filtro: 'esperando' })).toEqual([a]);
		expect(regras.resumo([a, b, c])).toEqual({ total: 3, atencao: 1, esperando: 1, prazo: 0, sped: 0, sem_leitura: 1 });
	});
});

describe('chave', () => {
	test('não leva dados do usuário nem a senha, e só serve ao painel', async () => {
		login.conferirXkey.mockResolvedValue({ usuario: { id: 7, email: 'c@exemplo.com' }, empresas: [item(1)] });
		const r = await acesso.entrar({ email: 'c@exemplo.com', senha: 'segredo' });
		expect(Object.keys(jwt.decode(r.chave)).sort()).toEqual(['exp', 'iat', 'sid', 'tipo']);
		expect(r).toMatchObject({ validade: 43200, empresas: 1 });
		const s = acesso.sessaoDa(r.chave);
		expect(JSON.stringify(s)).not.toContain('segredo');
		expect(acesso.sessaoDa(jwt.sign({ tipo: 'escolha_xkey', sid: s.sid }, process.env.SECRET))).toBeNull();
		expect(acesso.sessaoDa(jwt.sign({ tipo: 'contador_painel', sid: s.sid }, 'outro'))).toBeNull();
		s.expira = Date.now() - 1;
		expect(acesso.sessaoDa(r.chave)).toBeNull();
	});
	test('até 5 entradas por usuário: a mais antiga sai', async () => {
		const primeira = await entrar([item(1)]);
		for (let i = 0; i < 5; i += 1) await entrar([item(1)]); // eslint-disable-line no-await-in-loop
		expect(acesso._sessoes.size).toBe(5);
		expect(acesso._sessoes.has(primeira.sid)).toBe(false);
	});
	test('remoto: só os CNPJs pedidos que a MaestriaTech confirma', async () => {
		const s = await entrar([item(1), item(2, { servidor_proprio: true })], { remoto: true, cnpjs: [cnpj(2), cnpj(9)] });
		expect(s.locais.map((e) => e.cnpj)).toEqual([cnpj(2)]);
		expect(s.servidores).toBeNull();
		// Na API do cliente, a empresa com url_node é lida no banco dela
		empresas.localizar.mockResolvedValue({ cnpj: cnpj(2), prefixo: 'cli', ip: '10.0.0.1', urlApi: 'https://api.cliente.exemplo' });
		expect((await painel.montar(s)).empresas[0].leitura).toBe('OK');
	});
});

describe('montagem', () => {
	test('uma linha por empresa liberada, no banco e com o colaborador de cada cliente', async () => {
		login.colaboradorDoUsuario.mockImplementation(async () => ({ codigo: prefixo() === 'p1' ? 18 : 30, bloqueado: false }));
		filtros.empresas.mockImplementation(async () => (prefixo() === 'p1' ? [{ valor: 1 }, { valor: 2 }] : [{ valor: 5 }]));
		const vistos = [];
		area.montar.mockImplementation(async (req, q) => { vistos.push([prefixo(), contexto.atual().userId, req.userId, req.supervisor, req.contador, q.filial, q.mes]); return situacaoDoMes({ empresa: { filial: q.filial, nome: `F${q.filial}` } }); });
		const r = await painel.montar(await entrar([item(1), item(2)]));
		expect(vistos.sort()).toEqual([['p1', 18, 18, 'N', true, 1, '2026-11'], ['p1', 18, 18, 'N', true, 2, '2026-11'], ['p2', 30, 30, 'N', true, 5, '2026-11']]);
		expect(r).toMatchObject({ mes: '2026-11', em_andamento: false, em_cache: false, progresso: { lidos: 2, total: 2 }, resumo: { total: 3 } });
	});
	test('sem vínculo ou sem ser contador: não aparece; bloqueado ou vencido: só o aviso, sem ler', async () => {
		login.colaboradorDoUsuario.mockImplementation(async () => (prefixo() === 'p1' ? null : { codigo: 18, bloqueado: prefixo() !== 'p2' }));
		contador.lerAgora.mockImplementation(async () => ({ contador: prefixo() !== 'p2', valido_ate: '2026-12-01' }));
		const r = await painel.montar(await entrar([item(1), item(2), item(3)]));
		expect(r.empresas).toHaveLength(1);
		expect(r.empresas[0]).toMatchObject({ cnpj: cnpj(3), leitura: 'SEM_ACESSO', filial: null });
		expect(area.montar).not.toHaveBeenCalled();
	});
	test('sem permissão: cadeado, sem consultar; banco sem a tabela: nulo', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '1077.01' && c !== '1076.01');
		let r = await painel.montar(await entrar([item(1)]));
		expect(r.empresas[0]).toMatchObject({ pendencias: { bloqueado: true, codigo: '1077.01' }, validades: { bloqueado: true }, guias: { bloqueado: true, codigo: '1076.01' } });
		expect(pendencias.listar).not.toHaveBeenCalled();
		helper.verificarPermissao.mockResolvedValue(true);
		documentos.listar.mockRejectedValue(new Error("Table 'x' doesn't exist"));
		r = await painel.montar(await entrar([item(1)]));
		expect(r.empresas[0]).toMatchObject({ validades: null, pendencias: { esperando: 0 } });
	});
	test('CNPJs no mesmo banco: um cliente só, o primeiro da lista', async () => {
		empresas.localizar.mockImplementation(async (c) => ({ cnpj: c, prefixo: 'igual', ip: '10.0.0.1' }));
		const s = await entrar([item(1), item(2)]);
		expect((await painel.montar(s)).empresas.map((e) => e.cnpj)).toEqual([cnpj(1)]);
		expect((await painel.montar(s, { atualizar: true })).empresas.map((e) => e.cnpj)).toEqual([cnpj(1)]);
	});
	test('erro e demora marcam só aquele cliente', async () => {
		painel._configurar({ limiteMs: 40 });
		area.montar.mockImplementation(async () => {
			if (prefixo() === 'p1') throw new Error('ER_ACCESS_DENIED');
			if (prefixo() === 'p2') await new Promise((f) => { setTimeout(f, 120); });
			return situacaoDoMes();
		});
		const r = await painel.montar(await entrar([item(1), item(2), item(3)]));
		expect(Object.fromEntries(r.empresas.map((e) => [e.cnpj, e.leitura]))).toEqual({ [cnpj(1)]: 'ERRO', [cnpj(2)]: 'ERRO', [cnpj(3)]: 'OK' });
		expect(JSON.stringify(r)).not.toContain('ER_ACCESS');
	});
	test('no máximo 4 de cada vez; o que passa da espera vem em andamento', async () => {
		let agora = 0; let maximo = 0;
		area.montar.mockImplementation(async () => { agora += 1; maximo = Math.max(maximo, agora); await new Promise((f) => { setTimeout(f, 30); }); agora -= 1; return situacaoDoMes(); });
		const s = await entrar(Array.from({ length: 10 }, (_, i) => item(i + 1)));
		const r = await painel.montar(s, { esperarMs: 5 });
		expect(r).toMatchObject({ em_andamento: true, progresso: { lidos: 0, total: 10 } });
		expect(await painel.montar(s)).toMatchObject({ em_andamento: false, resumo: { total: 10 } });
		expect(maximo).toBe(4);
		expect(area.montar).toHaveBeenCalledTimes(10);
	});
	test('guardado por 10 min, mas o acesso é conferido de novo: retirado, some', async () => {
		const s = await entrar([item(1)]);
		await painel.montar(s);
		expect(await painel.montar(s)).toMatchObject({ em_cache: true, resumo: { total: 1 } });
		expect(login.colaboradorDoUsuario).toHaveBeenCalledTimes(1);
		painel._configurar({ acessoMs: 0 });
		expect((await painel.montar(s)).resumo.total).toBe(1);
		expect(login.colaboradorDoUsuario).toHaveBeenCalledTimes(2);
		expect(area.montar).toHaveBeenCalledTimes(1);
		login.colaboradorDoUsuario.mockResolvedValue({ codigo: 18, bloqueado: true });
		expect((await painel.montar(s)).empresas[0].leitura).toBe('SEM_ACESSO');
		login.colaboradorDoUsuario.mockResolvedValue(null);
		expect((await painel.montar(s)).empresas).toEqual([]);
	});
	test('atualizar lê de novo; outro mês é outra leitura; mês inválido ou futuro: 422', async () => {
		const s = await entrar([item(1)]);
		await painel.montar(s);
		await painel.montar(s, { atualizar: true });
		await painel.montar(s, { mes: '2026-10' });
		expect(area.montar).toHaveBeenCalledTimes(3);
		for (const mes of ['2026-13', '2027-01', 'x']) await expect(painel.montar(s, { mes })).rejects.toMatchObject({ status: 422 }); // eslint-disable-line no-await-in-loop
	});
});

describe('servidor próprio', () => {
	const proprio = (i) => item(i, { servidor_proprio: true });
	const resposta = (status, corpo) => ({ status, ok: status < 300, json: async () => corpo });
	beforeEach(() => {
		empresas.localizar.mockImplementation(async (c) => ({ cnpj: c, prefixo: 'cli', urlApi: 'https://api.cliente.exemplo' }));
		login.postarXkey.mockResolvedValue({ status: 200, ok: true, json: { chave: 'chave-remota' } });
	});
	test('lê a API do cliente com a chave dela e só aceita os CNPJs da MaestriaTech', async () => {
		const linha = (c) => ({ cnpj: c, cliente: 'Outro nome', leitura: 'OK', filial: 1, nome: 'Loja', blocos: { documentos: { ...ok(), valor: 9 } }, pendencias: { esperando: 1 }, motivos: ['<b>falso</b>'] });
		fetch.mockResolvedValue(resposta(200, { empresas: [linha(cnpj(5)), linha(cnpj(99))], em_andamento: false }));
		const r = await painel.montar(await entrar([proprio(5)]));
		expect(login.postarXkey.mock.calls[0].slice(0, 2)).toEqual(['https://api.cliente.exemplo/contador_painel/entrar', { email: 'c@exemplo.com', senha: 'segredo', remoto: true, cnpjs: [cnpj(5)] }]);
		expect(fetch.mock.calls[0][0]).toMatch(/^https:\/\/api\.cliente\.exemplo\/contador_painel\?mes=2026-11&esperar=\d+$/);
		expect(fetch.mock.calls[0][1].headers['x-chave-painel']).toBe('chave-remota');
		expect(r.empresas).toHaveLength(1);
		expect(r.empresas[0]).toMatchObject({ cliente: 'Cliente 5', servidor_proprio: true, motivos: ['1 pendência esperando você'] });
	});
	test('API antiga: entrar na empresa; fora do ar ou chave vencida: refazer a entrada', async () => {
		login.postarXkey.mockResolvedValue({ status: 404, ok: false, json: null });
		let r = await painel.montar(await entrar([proprio(5)]));
		expect(r).toMatchObject({ refazer_entrada: false, empresas: [{ leitura: 'ENTRAR', servidor_proprio: true }] });
		login.postarXkey.mockRejectedValue(new Error('ECONNREFUSED'));
		r = await painel.montar(await entrar([proprio(5)]));
		expect(r).toMatchObject({ refazer_entrada: true, empresas: [{ leitura: 'ERRO' }] });
		login.postarXkey.mockResolvedValue({ status: 200, ok: true, json: { chave: 'c' } });
		fetch.mockResolvedValue(resposta(401, {}));
		r = await painel.montar(await entrar([proprio(5)]));
		expect(r).toMatchObject({ refazer_entrada: true, empresas: [{ leitura: 'ERRO' }] });
	});
});

describe('controller', () => {
	const res = () => { const r = { statusCode: 200 }; r.status = (c) => { r.statusCode = c; return r; }; r.json = (j) => { r.corpo = j; return r; }; return r; };
	test('sem chave: 401; erro da MaestriaTech repassado; a resposta da entrada não leva o usuário', async () => {
		let r = res();
		await controller.index({ headers: {}, query: {} }, r);
		expect(r).toMatchObject({ statusCode: 401, corpo: { codigo: 'chave_invalida' } });
		login.conferirXkey.mockRejectedValue(Object.assign(new Error('E-mail ou senha inválidos.'), { status: 401 }));
		r = res();
		await controller.entrar({ body: {} }, r);
		expect(r).toMatchObject({ statusCode: 401, corpo: { message: 'E-mail ou senha inválidos.' } });
		login.conferirXkey.mockResolvedValue({ usuario: { id: 7, email: 'c@exemplo.com' }, empresas: [item(1)] });
		r = res();
		await controller.entrar({ body: { email: 'c@exemplo.com', senha: 'x' } }, r);
		expect(Object.keys(r.corpo).sort()).toEqual(['chave', 'empresas', 'validade']);
	});
});

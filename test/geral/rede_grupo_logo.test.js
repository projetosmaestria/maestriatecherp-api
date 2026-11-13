// Cadastros > Clientes > Redes/Grupos: logo / imagem da rede (script_redes_logo.sql). Formatos conferidos pelos bytes,
// SVG recusado, limite de 1 MB, permissão Alterar (351.03), 204 sem logo, histórico sem o binário e base sem as colunas.
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), define: jest.fn(() => ({})) }));
jest.mock('../../models/geral/rede_grupo', () => ({ count: jest.fn(async () => 0), create: jest.fn(), findOne: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)]);
const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

function resposta() {
	const res = { cabecalhos: {} };
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	res.send = jest.fn(() => res);
	res.end = jest.fn(() => res);
	res.set = jest.fn((k, v) => { res.cabecalhos[k] = v; return res; });
	res.type = jest.fn(() => res);
	return res;
}

/**
 * Banco simulado: colunas da logo presentes ou não e a situação atual da rede 7.
 * situacao: { existe, tipo, bytes, data_cadastro }.
 */
function simularBanco(publico, { colunas = true, rede = { existe: false, tipo: null, bytes: 0, data_cadastro: '2020-01-01' }, imagem = null } = {}) {
	publico.query.mockReset();
	publico.query.mockImplementation(async (sql) => {
		const t = String(sql);
		if (t.startsWith('SHOW COLUMNS')) return colunas ? [{ Field: 'X' }] : [];
		if (t.includes('LENGTH(LOGO)')) return rede ? [{ codigo: 7, nome: 'Rede Exemplo', data_cadastro: rede.data_cadastro, tipo: rede.tipo, bytes: rede.bytes, versao: rede.existe ? '20261112100000' : null }] : [];
		if (t.includes('SELECT LOGO logo')) return rede ? [{ logo: imagem, tipo: imagem ? 'image/png' : null, versao: imagem ? '20261112100000' : null, alterada: imagem ? 1794477600 : null }] : [];
		return [];
	});
}

describe('Redes/grupos: logo / imagem', () => {
	let publico; let auditoria; let helper; let rede; let filtros;
	beforeEach(() => {
		jest.resetModules();
		publico = require('../../databases/sq_publico');
		auditoria = require('../../utils/auditoria');
		helper = require('../../utils/helper.util');
		filtros = require('../../controllers/geral/rede_grupo_filtros');
		rede = require('../../controllers/geral/rede_grupo');
		helper.verificarPermissao.mockImplementation(async () => true);
		auditoria.registrar.mockClear();
		simularBanco(publico);
	});

	const gravacoes = () => publico.query.mock.calls.filter(([sql]) => String(sql).startsWith('UPDATE redes_grupos SET LOGO'));

	test('PNG em base64 (com o prefixo data:) é gravado com o tipo conferido pelos bytes e devolve só tem_logo/versão', async () => {
		const res = resposta();
		await rede.logoGravar({ params: { id: '7' }, body: { imagem: `data:image/png;base64,${PNG.toString('base64')}` } }, res);
		expect(res.status).not.toHaveBeenCalled();
		expect(gravacoes()).toHaveLength(1);
		const { replacements } = gravacoes()[0][1];
		expect(replacements.tipo).toBe('image/png');
		expect(Buffer.isBuffer(replacements.logo) && replacements.logo.equals(PNG)).toBe(true);
		const corpo = res.json.mock.calls[0][0];
		expect(corpo).toMatchObject({ tem_logo: 'S' });
		expect(JSON.stringify(corpo)).not.toContain(PNG.toString('base64'));
	});

	test('o tipo declarado não vale: JPEG enviado como "image/png" é gravado como image/jpeg', async () => {
		await rede.logoGravar({ params: { id: '7' }, body: { imagem: `data:image/png;base64,${JPEG.toString('base64')}` } }, resposta());
		expect(gravacoes()[0][1].replacements.tipo).toBe('image/jpeg');
	});

	test.each([
		['SVG pelo tipo declarado', `data:image/svg+xml;base64,${SVG.toString('base64')}`, 'SVG não é aceita'],
		['SVG pelos bytes', SVG.toString('base64'), 'SVG não é aceita'],
		['texto que não é imagem', Buffer.from('não sou uma imagem, só texto comum').toString('base64'), 'Formato não aceito'],
		['base64 inválido', '@@@###', 'Imagem inválida'],
		['vazio', '', 'Escolha a imagem'],
	])('%s: 422 com a mensagem e nada gravado', async (_, imagem, mensagem) => {
		const res = resposta();
		await rede.logoGravar({ params: { id: '7' }, body: { imagem } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0].message).toContain(mensagem);
		expect(gravacoes()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('acima de 1 MB: 422 pedindo para reduzir; exatamente 1 MB é aceito', async () => {
		const grande = Buffer.concat([PNG, Buffer.alloc(1024 * 1024 - PNG.length + 1, 3)]);
		const res = resposta();
		await rede.logoGravar({ params: { id: '7' }, body: { imagem: grande.toString('base64') } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0].message).toContain('até 1 MB');
		expect(gravacoes()).toHaveLength(0);

		const limite = Buffer.concat([PNG, Buffer.alloc(1024 * 1024 - PNG.length, 3)]);
		const ok = resposta();
		await rede.logoGravar({ params: { id: '7' }, body: { imagem: limite.toString('base64') } }, ok);
		expect(ok.status).not.toHaveBeenCalled();
		expect(gravacoes()).toHaveLength(1);
	});

	test('sem a permissão Alterar (351.03): 403 com o caminho, para gravar e para remover', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const res = resposta();
		await rede.logoGravar({ params: { id: '7' }, body: { imagem: PNG.toString('base64') } }, res);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.json.mock.calls[0][0].message).toContain('351 - Redes/Grupos');
		expect(res.json.mock.calls[0][0].message).toContain('Alterar (351.03)');

		simularBanco(publico, { rede: { existe: true, tipo: 'image/png', bytes: 2048, data_cadastro: hoje() } });
		const remover = resposta();
		await rede.logoRemover({ params: { id: '7' } }, remover);
		expect(remover.status).toHaveBeenCalledWith(403);
		expect(gravacoes()).toHaveLength(0);
	});

	test('só com Novo (351.02): inclui a logo da rede cadastrada hoje sem logo, mas não troca a de outra rede', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '351.02');
		simularBanco(publico, { rede: { existe: false, tipo: null, bytes: 0, data_cadastro: hoje() } });
		const nova = resposta();
		await rede.logoGravar({ params: { id: '7' }, body: { imagem: PNG.toString('base64') } }, nova);
		expect(nova.status).not.toHaveBeenCalled();

		simularBanco(publico, { rede: { existe: true, tipo: 'image/png', bytes: 2048, data_cadastro: hoje() } });
		const troca = resposta();
		await rede.logoGravar({ params: { id: '7' }, body: { imagem: PNG.toString('base64') } }, troca);
		expect(troca.status).toHaveBeenCalledWith(403);
	});

	test('histórico: "incluída", "trocada" e "removida" com tipo e tamanho, nunca o binário', async () => {
		await rede.logoGravar({ params: { id: '7' }, body: { imagem: PNG.toString('base64') } }, resposta());
		let log = auditoria.registrar.mock.calls[0][1];
		expect(log).toMatchObject({ tabela: 'redes_grupos', acao: 'A', rotulos: { logo: 'Logo / imagem' } });
		expect(log.antes).toEqual({ logo: '' });
		expect(log.depois.logo).toMatch(/^incluída \(PNG, \d+ KB\)$/);

		auditoria.registrar.mockClear();
		simularBanco(publico, { rede: { existe: true, tipo: 'image/jpeg', bytes: 40960, data_cadastro: '2020-01-01' } });
		await rede.logoGravar({ params: { id: '7' }, body: { imagem: PNG.toString('base64') } }, resposta());
		log = auditoria.registrar.mock.calls[0][1];
		expect(log.antes.logo).toBe('imagem anterior (JPG, 40 KB)');
		expect(log.depois.logo).toMatch(/^trocada \(PNG/);

		auditoria.registrar.mockClear();
		await rede.logoRemover({ params: { id: '7' } }, resposta());
		log = auditoria.registrar.mock.calls[0][1];
		expect(log.antes.logo).toBe('imagem (JPG, 40 KB)');
		expect(log.depois.logo).toBe('removida');
		expect(publico.query.mock.calls.some(([sql]) => String(sql).includes('SET LOGO = NULL'))).toBe(true);

		// Nenhum valor do histórico é Buffer nem carrega o conteúdo da imagem
		for (const [, l] of auditoria.registrar.mock.calls) {
			expect(JSON.stringify(l)).not.toContain(PNG.toString('base64'));
			expect(Object.values({ ...l.antes, ...l.depois }).every((v) => typeof v === 'string')).toBe(true);
		}
	});

	test('remover sem logo não grava nem registra histórico', async () => {
		const res = resposta();
		await rede.logoRemover({ params: { id: '7' } }, res);
		expect(res.json.mock.calls[0][0]).toMatchObject({ tem_logo: 'N' });
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(publico.query.mock.calls.some(([sql]) => String(sql).startsWith('UPDATE'))).toBe(false);
	});

	test('GET: 204 sem logo, 404 sem a rede, imagem com Content-Type/ETag/cache e 304 com o mesmo ETag', async () => {
		let res = resposta();
		await rede.logo({ params: { id: '7' }, query: {}, headers: {} }, res);
		expect(res.status).toHaveBeenCalledWith(204);

		simularBanco(publico, { rede: null });
		res = resposta();
		await rede.logo({ params: { id: '7' }, query: {}, headers: {} }, res);
		expect(res.status).toHaveBeenCalledWith(404);

		simularBanco(publico, { imagem: PNG });
		res = resposta();
		await rede.logo({ params: { id: '7' }, query: { v: '20261112100000' }, headers: {} }, res);
		expect(res.type).toHaveBeenCalledWith('image/png');
		expect(res.send).toHaveBeenCalledWith(PNG);
		expect(res.cabecalhos.ETag).toBe('"rg7-20261112100000"');
		expect(res.cabecalhos['Cache-Control']).toContain('private');
		expect(res.cabecalhos['Last-Modified']).toBeTruthy();

		res = resposta();
		await rede.logo({ params: { id: '7' }, query: {}, headers: { 'if-none-match': '"rg7-20261112100000"' } }, res);
		expect(res.status).toHaveBeenCalledWith(304);
		expect(res.send).not.toHaveBeenCalled();
	});

	test('catálogos: coluna "Logo" (miniatura, padrão) e filtro "Tem logo" (sn) sem o binário', async () => {
		expect(filtros.colunas().logo).toMatchObject({ tipo: 'logo', dado: 'tem_logo', padrao: true, logo: true });
		expect(filtros.campos().tem_logo).toMatchObject({ tipo: 'sn', sql: "IF(redes_grupos.LOGO IS NULL, 'N', 'S')" });
		expect(Object.keys(await filtros.colunasDisponiveis())).toContain('logo');
	});
});

describe('Redes/grupos: base sem as colunas da logo', () => {
	let publico; let rede; let filtros; let RedeGrupo;
	beforeEach(() => {
		jest.resetModules();
		publico = require('../../databases/sq_publico');
		RedeGrupo = require('../../models/geral/rede_grupo');
		filtros = require('../../controllers/geral/rede_grupo_filtros');
		rede = require('../../controllers/geral/rede_grupo');
		simularBanco(publico, { colunas: false });
	});

	test('catálogos sem a coluna "Logo" e sem o filtro "Tem logo"', async () => {
		expect(Object.keys(await filtros.colunasDisponiveis())).not.toContain('logo');
		expect(Object.keys(await filtros.camposDisponiveis())).not.toContain('tem_logo');
	});

	test('GET responde 204; PUT e DELETE respondem 422 com a orientação, sem consultar a imagem', async () => {
		const res = resposta();
		await rede.logo({ params: { id: '7' }, query: {}, headers: {} }, res);
		expect(res.status).toHaveBeenCalledWith(204);
		expect(publico.query.mock.calls.some(([sql]) => String(sql).includes('SELECT LOGO'))).toBe(false);

		for (const acao of ['logoGravar', 'logoRemover']) {
			const r = resposta();
			await rede[acao]({ params: { id: '7' }, body: { imagem: PNG.toString('base64') } }, r);
			expect(r.status).toHaveBeenCalledWith(422);
			expect(r.json.mock.calls[0][0].message).toContain('script_redes_logo.sql');
		}
	});

	test('a leitura do cadastro não pede tem_logo/logo_versao', async () => {
		RedeGrupo.findOne.mockResolvedValue({ codigo: 7 });
		await rede.read({ params: { id: '7' } }, resposta());
		const atributos = RedeGrupo.findOne.mock.calls[0][0].attributes.include.map((a) => a[1]);
		expect(atributos).not.toContain('tem_logo');
		expect(atributos).toContain('qtd_clientes');
	});
});
